const { query, withTransaction } = require('../../config/db');
const { evaluateSafetyRules, PRIORITY_RANK, maxPriority } = require('../safety/safetyEngine');
const { predictAndExplain } = require('../ai/mlClient');

function parseJsonSafe(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch (_err) {
    return fallback;
  }
}

function computeDaysUnresolved(reportedAt, resolvedAt) {
  const start = new Date(reportedAt).getTime();
  const end = resolvedAt ? new Date(resolvedAt).getTime() : Date.now();
  return Math.max(0, Math.floor((end - start) / (1000 * 60 * 60 * 24)));
}

function deriveRecommendedAction({ finalPriority, safetyEval, evidenceStatus, locationStatus }) {
  if (finalPriority === 'Manual Review' || safetyEval.forceManualReview) {
    return 'Route to Ward Officer manual review & field verification before repair dispatch.';
  }
  if (safetyEval.forceEmergencyQueue) {
    return 'Dispatch immediate emergency safety inspection & isolation crew.';
  }
  if (locationStatus === 'approximate_location' || locationStatus === 'location_disputed') {
    return `Schedule ${finalPriority} field verification to confirm exact coordinates prior to repair.`;
  }
  if (evidenceStatus === 'unverified' && finalPriority !== 'Low') {
    return `Verify site condition and assign ${finalPriority}-priority maintenance crew.`;
  }
  if (finalPriority === 'Critical' || finalPriority === 'High') {
    return `Assign priority repair crew within ${finalPriority === 'Critical' ? '24 hours' : '72 hours'}.`;
  }
  if (finalPriority === 'Medium') {
    return 'Schedule in weekly ward maintenance batch (group nearby tasks where practical).';
  }
  return 'Add to routine preventive maintenance cycle.';
}

/**
 * 9-step Hybrid Decision Engine:
 * 1. Validate observations
 * 2. Evaluate mandatory safety rules
 * 3. Obtain ML classification (or visible fallback)
 * 4. Assess missing or conflicting evidence
 * 5. Apply essential-access and emergency rules
 * 6. Determine final priority
 * 7. Recommend next action
 * 8. Rank comparable incidents (using days unresolved tie-breaker, NEVER report_count)
 * 9. Record complete decision trace (if persist === true)
 */
async function evaluateIncidentPriority(
  incidentRow,
  {
    observationsOverride = null,
    persist = true,
    includeShap = true,
    forceOfflineMl = false,
    fetchImpl = fetch,
  } = {}
) {
  const trace = [];

  // Step 1: Validate observations
  const baseObs = parseJsonSafe(incidentRow.observations_json, {});
  const observations = observationsOverride ? { ...baseObs, ...observationsOverride } : { ...baseObs };
  observations.category = incidentRow.category;
  const daysUnresolved = computeDaysUnresolved(incidentRow.reported_at, incidentRow.resolved_at);
  observations.days_unresolved = daysUnresolved;

  const missingFields = Object.entries(observations)
    .filter(([, v]) => v === null || v === undefined || v === '' || String(v).toLowerCase() === 'unknown')
    .map(([k]) => k);

  trace.push({
    step: 1,
    name: 'Validate Observations',
    summary: `Category=${incidentRow.category}, DaysUnresolved=${daysUnresolved}, MissingFields=${missingFields.length}`,
  });

  // Step 2: Evaluate mandatory deterministic safety rules
  const safetyEval = evaluateSafetyRules({
    category: incidentRow.category,
    issueType: incidentRow.issue_type,
    observations,
    evidenceStatus: incidentRow.evidence_status,
    missingFields,
  });
  trace.push({
    step: 2,
    name: 'Evaluate Mandatory Safety Rules',
    summary:
      safetyEval.rulesTriggered.length > 0
        ? `Triggered: ${safetyEval.rulesTriggered.map((r) => r.code).join(', ')}`
        : 'No emergency safety overrides triggered.',
  });

  // Step 3: Obtain ML classification (or visible fallback)
  let mlResult;
  if (incidentRow.category === 'other_unknown') {
    mlResult = {
      predicted_class: 'Medium',
      class_probabilities: null,
      model_version: 'manual-review-bypass',
      missing_data_warnings: ['Unusual/Unknown category routed to human review rather than ML classification.'],
      shap: null,
      is_fallback_mode: true,
      fallback_reason: 'Other/Unknown category enters manual review workflow.',
    };
  } else {
    mlResult = await predictAndExplain({
      observations,
      daysUnresolved,
      includeShap,
      fetchImpl,
      forceOffline: forceOfflineMl,
    });
  }
  const initialMlPriority = mlResult.predicted_class || 'Medium';
  trace.push({
    step: 3,
    name: 'ML Priority Classification',
    summary: mlResult.is_fallback_mode
      ? `Fallback Mode (${mlResult.fallback_reason}) -> ${initialMlPriority}`
      : `Random Forest (${mlResult.model_version}) -> ${initialMlPriority}`,
  });

  // Step 4: Assess missing or conflicting evidence
  const missingWarnings = Array.isArray(mlResult.missing_data_warnings) && mlResult.missing_data_warnings.length > 0
    ? mlResult.missing_data_warnings
    : missingFields.map((f) => `Missing or unknown observation: ${f}`);
  trace.push({
    step: 4,
    name: 'Assess Missing or Conflicting Evidence',
    summary: `EvidenceStatus=${incidentRow.evidence_status}; MissingWarnings=${missingWarnings.length}`,
  });

  // Step 5 & 6: Apply essential-access / emergency rules & determine final priority
  let safetyAdjustedPriority = initialMlPriority;
  if (safetyEval.forcedMinPriority) {
    safetyAdjustedPriority = maxPriority(initialMlPriority, safetyEval.forcedMinPriority);
  }
  if (
    safetyEval.hasVerifiedStepFreeAlt &&
    !safetyEval.forceEmergencyQueue &&
    safetyAdjustedPriority === 'Critical' &&
    String(observations.safety_risk || '').toLowerCase() !== 'critical'
  ) {
    // Verified step-free alternative reduces access-related urgency when no other critical hazard exists
    safetyAdjustedPriority = 'Medium';
  }
  if (safetyEval.forceManualReview && !safetyEval.forceEmergencyQueue) {
    safetyAdjustedPriority = 'Manual Review';
  }
  // Missing data must NOT yield Low without verification
  if (safetyAdjustedPriority === 'Low' && missingFields.length >= 3) {
    safetyAdjustedPriority = 'Medium';
  }

  const finalPriority = safetyAdjustedPriority;
  trace.push({
    step: 5,
    name: 'Apply Essential-Access & Emergency Rules',
    summary: `SafetyAdjusted=${safetyAdjustedPriority} (EmergencyQueue=${safetyEval.forceEmergencyQueue})`,
  });
  trace.push({
    step: 6,
    name: 'Determine Final Priority',
    summary: `FinalPriority=${finalPriority} (Note: citizen report_count=${incidentRow.report_count} excluded from priority calculation)`,
  });

  // Step 7: Recommend next action
  const recommendedAction = deriveRecommendedAction({
    finalPriority,
    safetyEval,
    evidenceStatus: incidentRow.evidence_status,
    locationStatus: incidentRow.location_status,
  });
  trace.push({
    step: 7,
    name: 'Recommend Next Action',
    summary: recommendedAction,
  });

  // Step 8: Rank comparable incidents (priority tier + days unresolved tie-breaker; never report_count)
  const tierWeight = (PRIORITY_RANK[finalPriority] || 1) * 1000;
  const emergencyBonus = safetyEval.forceEmergencyQueue ? 250 : 0;
  const essentialBonus =
    String(observations.essential_service_dependency || '').toLowerCase() === 'critical' ? 120 : 0;
  const rankScore = Number((tierWeight + emergencyBonus + essentialBonus + Math.min(daysUnresolved, 365)).toFixed(4));
  trace.push({
    step: 8,
    name: 'Rank Comparable Incidents',
    summary: `RankScore=${rankScore} (PriorityWeight=${tierWeight}, EmergencyBonus=${emergencyBonus}, DaysUnresolvedTieBreaker=${daysUnresolved})`,
  });

  const decisionSummary = {
    incidentId: incidentRow.id,
    incidentCode: incidentRow.incident_code,
    initialMlPriority,
    safetyAdjustedPriority,
    finalPriority,
    forceEmergencyQueue: safetyEval.forceEmergencyQueue,
    forceManualReview: safetyEval.forceManualReview,
    safetyRulesTriggered: safetyEval.rulesTriggered,
    classProbabilities: mlResult.class_probabilities || null,
    probabilityNote: mlResult.probability_note || null,
    shap: mlResult.shap || null,
    missingDataWarnings: missingWarnings,
    isFallbackMode: Boolean(mlResult.is_fallback_mode),
    fallbackReason: mlResult.fallback_reason || null,
    modelVersion: mlResult.model_version || 'rule-fallback-v1.0',
    recommendedAction,
    rankScore,
    daysUnresolved,
    decisionTrace: trace,
  };

  // Step 9: Record complete decision trace in DB if persist === true
  if (persist) {
    await withTransaction(async (conn) => {
      // Ensure model_version row exists
      const versionTag = decisionSummary.modelVersion;
      const modelType = versionTag.includes('fallback') || versionTag.includes('bypass') ? 'rule_fallback' : 'random_forest';
      await conn.execute(
        `INSERT IGNORE INTO model_versions (model_name, model_type, version_tag, is_active)
         VALUES (?, ?, ?, 1)`,
        [modelType === 'random_forest' ? 'CivicPriority Random Forest' : 'Rule Fallback / Manual Review', modelType, versionTag]
      );
      const [mvRows] = await conn.execute('SELECT id FROM model_versions WHERE version_tag = ?', [versionTag]);
      const modelVersionId = mvRows.length > 0 ? mvRows[0].id : null;

      const [predRes] = await conn.execute(
        `INSERT INTO priority_predictions (
          incident_id, model_version_id, predicted_class, class_probabilities_json,
          shap_values_json, top_contributors_json, missing_data_warnings_json, is_fallback_mode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          incidentRow.id,
          modelVersionId,
          initialMlPriority,
          JSON.stringify(decisionSummary.classProbabilities || {}),
          JSON.stringify(decisionSummary.shap || null),
          JSON.stringify(decisionSummary.shap ? decisionSummary.shap.contributions.slice(0, 5) : []),
          JSON.stringify(missingWarnings),
          decisionSummary.isFallbackMode ? 1 : 0,
        ]
      );

      await conn.execute('UPDATE priority_decisions SET is_current = 0 WHERE incident_id = ? AND is_current = 1', [
        incidentRow.id,
      ]);

      await conn.execute(
        `INSERT INTO priority_decisions (
          incident_id, prediction_id, initial_ml_priority, safety_adjusted_priority,
          final_priority, safety_rules_triggered_json, decision_trace_json,
          recommended_action, rank_score, days_unresolved, is_current
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          incidentRow.id,
          predRes.insertId,
          initialMlPriority,
          safetyAdjustedPriority,
          finalPriority,
          JSON.stringify(safetyEval.rulesTriggered),
          JSON.stringify([...trace, { step: 9, name: 'Persist Decision Trace', summary: 'Recorded in priority_decisions' }]),
          recommendedAction,
          rankScore,
          daysUnresolved,
        ]
      );

      // Update incident workflow queue if not already resolved/assigned/awaiting_verification
      if (!['verified_resolved', 'merged_duplicate', 'awaiting_verification', 'assigned', 'in_progress'].includes(incidentRow.status)) {
        const nextQueue = safetyEval.forceManualReview
          ? 'manual_review'
          : safetyEval.forceEmergencyQueue
            ? 'emergency_review'
            : 'incident_repair';
        const nextStatus = safetyEval.forceEmergencyQueue ? 'emergency_review' : incidentRow.status;
        await conn.execute(
          'UPDATE incidents SET workflow_queue = ?, status = ? WHERE id = ?',
          [nextQueue, nextStatus, incidentRow.id]
        );
      }
    });
  }

  return decisionSummary;
}

async function recomputeAllActiveIncidents(options = {}) {
  const incidents = await query(
    `SELECT * FROM incidents WHERE status NOT IN ('merged_duplicate', 'verified_resolved') ORDER BY id ASC`
  );
  const results = [];
  for (const inc of incidents) {
    const res = await evaluateIncidentPriority(inc, { ...options, persist: true });
    results.push(res);
  }
  return results;
}

module.exports = {
  evaluateIncidentPriority,
  recomputeAllActiveIncidents,
  computeDaysUnresolved,
  parseJsonSafe,
};
