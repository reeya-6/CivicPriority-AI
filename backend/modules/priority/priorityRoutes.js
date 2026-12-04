const express = require('express');
const { query, withTransaction } = require('../../config/db');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { getMlHealth, getModelComparison, predictAndExplain } = require('../ai/mlClient');
const { evaluateIncidentPriority, recomputeAllActiveIncidents, parseJsonSafe } = require('./priorityEngine');
const { computeGreedyCrewSchedule } = require('../crews/crewService');
const { logAudit } = require('../audit/auditService');

const router = express.Router();

let lastInferenceStats = {
  lastSuccessTimestamp: null,
  lastLatencyMs: null,
  lastError: null,
  lastTestResult: null,
};

const WHAT_IF_SCENARIOS = {
  alternative_entrance_unknown: {
    label: 'Alternative entrance unknown',
    patch: {
      usable_alternative_access: 'unknown',
      alternative_accessible_entrance: 'unknown',
      accessibility_obstruction: 'severe',
      safety_risk: 'high',
    },
  },
  accessible_alternative_confirmed_open: {
    label: 'Accessible alternative entrance confirmed open',
    patch: {
      usable_alternative_access: 'yes_accessible',
      alternative_accessible_entrance: 'yes_confirmed',
      accessibility_obstruction: 'minor',
      safety_risk: 'moderate',
      observed_functional_condition: 'partially_impaired',
    },
  },
  alternative_entrance_stairs: {
    label: 'Alternative entrance contains stairs',
    patch: {
      usable_alternative_access: 'stair_only',
      alternative_accessible_entrance: 'stairs_only',
      accessibility_obstruction: 'severe',
      safety_risk: 'high',
    },
  },
  no_accessible_alternative: {
    label: 'No accessible alternative',
    patch: {
      usable_alternative_access: 'none',
      alternative_accessible_entrance: 'no_accessible_alternative',
      accessibility_obstruction: 'severe',
      safety_risk: 'critical',
    },
  },
  flooding_cleared_verified: {
    label: 'Flooding cleared and verified',
    patch: {
      damage_severity: 'low',
      observed_functional_condition: 'functional',
      safety_risk: 'low',
      accessibility_obstruction: 'none',
      usable_alternative_access: 'yes_accessible',
      alternative_accessible_entrance: 'yes_confirmed',
    },
  },
};

router.get('/ml-health', requireAuth, async (_req, res) => {
  const health = await getMlHealth();
  res.json(health);
});

router.get('/models/comparison', requireAuth, requireRole('ward_officer', 'field_worker'), async (_req, res) => {
  const comparison = await getModelComparison();
  res.json(comparison);
});

router.get('/model-health', requireAuth, requireRole('ward_officer', 'field_worker'), async (_req, res) => {
  const [health, comp] = await Promise.all([getMlHealth(), getModelComparison()]);
  res.json({
    mlOnline: Boolean(health.online),
    health,
    algorithm: 'Random Forest Classifier (with Decision Tree Baseline & Rule-Based Fallback)',
    version: health.rf_version || 'rf-civicpriority-v1.0',
    datasetSource: 'Synthetic Engineering Scenarios (ml_service/data/synthetic_incidents.csv, seed=42)',
    isSyntheticData: true,
    realWorldValidationStatus: 'Real-world validation pending',
    stages: {
      implementationExists: true,
      modelTrained: Boolean(comp.data),
      modelLoads: Boolean(health.online),
      inferenceWorks: Boolean(lastInferenceStats.lastSuccessTimestamp || health.online),
      integratedWithApp: true,
      evaluatedOnSyntheticSplit: Boolean(comp.data),
      validatedOnRealWorldData: false,
    },
    comparison: comp.data || null,
    lastInferenceStats,
    limitations:
      'Trained on 7,500 synthetic scenarios (group-isolated split). Synthetic metrics do not prove real-world municipal accuracy; rule-based safety engine remains active.',
  });
});

router.post('/model-test', requireAuth, requireRole('ward_officer'), async (_req, res) => {
  const testInput = {
    category: 'drainage',
    damage_severity: 'high',
    observed_functional_condition: 'hazardous',
    safety_risk: 'critical',
    pedestrian_exposure: 'high',
    vehicle_exposure: 'moderate',
    essential_service_dependency: 'high',
    accessibility_obstruction: 'severe',
    usable_alternative_access: 'none',
    seasonal_exposure: 'heavy_rainfall',
    days_unresolved: 4,
    previous_maintenance_attempts: 0,
  };
  const t0 = Date.now();
  try {
    const out = await predictAndExplain({ observations: testInput, daysUnresolved: 4, includeShap: true });
    const latencyMs = Date.now() - t0;
    lastInferenceStats = {
      lastSuccessTimestamp: new Date().toISOString(),
      lastLatencyMs: latencyMs,
      lastError: out.is_fallback_mode ? out.fallback_reason : null,
      lastTestResult: {
        input: testInput,
        predictedClass: out.predicted_class,
        classProbabilities: out.class_probabilities,
        modelVersion: out.model_version,
        isFallbackMode: Boolean(out.is_fallback_mode),
        topShap: out.shap && out.shap.contributions ? out.shap.contributions.slice(0, 4) : null,
        latencyMs,
      },
    };
    res.json({ ok: true, ...lastInferenceStats.lastTestResult });
  } catch (err) {
    lastInferenceStats.lastError = err.message;
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Hypothetical Ward-Level What-If Scenario Explorer (never mutates DB)
router.post('/what-if/scenario', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const scenarioType = String(req.body.scenarioType || 'heavy_rainfall');
    const budgetLimitInr = req.body.budgetLimitInr ? Number(req.body.budgetLimitInr) : null;

    const activeIncidents = await query(
      `SELECT i.*, pd.final_priority AS current_final_priority, pd.rank_score AS current_rank_score
       FROM incidents i
       LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       WHERE i.status NOT IN ('verified_resolved', 'merged_duplicate')
       ORDER BY COALESCE(pd.rank_score, 0) DESC`
    );

    const scenarioPatches = {
      heavy_rainfall: {
        label: 'Hypothetical Heavy Rainfall Event',
        patchFn: (inc) =>
          inc.category === 'drainage' || inc.category === 'roads' || inc.category === 'public_buildings'
            ? { seasonal_exposure: 'heavy_rainfall', safety_risk: 'high' }
            : { seasonal_exposure: 'wet_conditions' },
        scheduleOpts: { budgetLimitInr },
      },
      reduced_workforce: {
        label: 'Hypothetical 50% Reduced Workforce Capacity',
        patchFn: () => ({}),
        scheduleOpts: { hoursMultiplier: 0.5, budgetLimitInr },
      },
      reduced_budget: {
        label: 'Hypothetical Constrained Maintenance Budget (INR 20,000)',
        patchFn: () => ({}),
        scheduleOpts: { budgetLimitInr: budgetLimitInr || 20000 },
      },
      new_deterioration: {
        label: 'Hypothetical Accelerated Deterioration on Open Issues',
        patchFn: () => ({ damage_severity: 'severe', observed_functional_condition: 'severely_impaired' }),
        scheduleOpts: { budgetLimitInr },
      },
      increased_usage: {
        label: 'Hypothetical Increased Public Exposure (Festival / School Opening)',
        patchFn: () => ({ pedestrian_exposure: 'high', vehicle_exposure: 'high' }),
        scheduleOpts: { budgetLimitInr },
      },
      overdue_inspections: {
        label: 'Hypothetical Overdue Unresolved Backlog (+21 Days)',
        patchFn: (inc, obs) => ({ days_unresolved: Number(obs.days_unresolved || 0) + 21 }),
        scheduleOpts: { budgetLimitInr },
      },
      equipment_unavailable: {
        label: 'Hypothetical Electrical & Water Crew Equipment Unavailable',
        patchFn: () => ({}),
        scheduleOpts: { unavailableCrewCodes: ['CREW-ELEC-04', 'CREW-WATER-03'], budgetLimitInr },
      },
    };

    const chosen = scenarioPatches[scenarioType];
    if (!chosen) {
      return res.status(400).json({ error: 'Unknown hypothetical scenarioType.' });
    }

    const baselineSchedule = await computeGreedyCrewSchedule({});
    const simulatedSchedule = await computeGreedyCrewSchedule(chosen.scheduleOpts);

    const priorityChanges = [];
    for (const inc of activeIncidents.slice(0, 12)) {
      const obs = parseJsonSafe(inc.observations_json, {});
      const patch = chosen.patchFn(inc, obs);
      const simEval = await evaluateIncidentPriority(inc, {
        observationsOverride: patch,
        persist: false,
        includeShap: false,
      });
      const origPrio = inc.current_final_priority || 'Medium';
      if (simEval.finalPriority !== origPrio || Object.keys(patch).length > 0) {
        priorityChanges.push({
          incidentCode: inc.incident_code,
          title: inc.title,
          originalPriority: origPrio,
          simulatedPriority: simEval.finalPriority,
          changed: simEval.finalPriority !== origPrio,
          reason: simEval.safetyRulesTriggered.length > 0
            ? simEval.safetyRulesTriggered.map((r) => r.title).join('; ')
            : `Hypothetical inputs: ${Object.keys(patch).join(', ') || 'resource constraint'}`,
        });
      }
    }

    res.json({
      hypotheticalWarning: 'HYPOTHETICAL SIMULATION ONLY — These inputs are not live measurements and do not modify database records.',
      scenarioType,
      scenarioLabel: chosen.label,
      priorityChanges,
      baselineResources: {
        selectedCount: baselineSchedule.selectedTasks.length,
        deferredCount: baselineSchedule.deferredTasks.length,
        remainingBudgetInr: baselineSchedule.remainingBudgetInr,
      },
      simulatedResources: {
        selectedTasks: simulatedSchedule.selectedTasks,
        deferredTasks: simulatedSchedule.deferredTasks,
        totalEstimatedCostInr: simulatedSchedule.totalEstimatedCostInr,
        remainingBudgetInr: simulatedSchedule.remainingBudgetInr,
        remainingHours: simulatedSchedule.remainingHours,
        unaddressedCriticalCount: simulatedSchedule.unaddressedCriticalCount,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Scenario simulation failed.' });
  }
});

router.post('/recompute-all', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const forceOfflineMl = Boolean(req.body && req.body.forceOfflineMl);
    const results = await recomputeAllActiveIncidents({ forceOfflineMl });
    await logAudit({
      actorUserId: req.user.id,
      actorRole: req.user.role,
      actionType: 'PRIORITY_RECOMPUTE_ALL',
      entityType: 'ward',
      entityId: req.user.wardId || 1,
      details: { count: results.length, forceOfflineMl },
      ipAddress: req.ip,
    });
    res.json({ count: results.length, results });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to recompute priorities.' });
  }
});

router.post('/incidents/:id/evaluate', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const rows = await query('SELECT * FROM incidents WHERE id = ?', [Number(req.params.id)]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Incident not found.' });
    }
    const result = await evaluateIncidentPriority(rows[0], {
      persist: true,
      includeShap: true,
      forceOfflineMl: Boolean(req.body && req.body.forceOfflineMl),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Evaluation failed.' });
  }
});

router.get('/queue', requireAuth, requireRole('ward_officer', 'field_worker'), async (_req, res) => {
  try {
    const rows = await query(
      `SELECT i.id, i.incident_code, i.category, i.issue_type, i.title, i.status,
              i.workflow_queue, i.evidence_status, i.location_status, i.report_count,
              i.deferral_count, i.is_outside_ward, i.reported_at, i.resolved_at,
              l.latitude, l.longitude, l.landmark, l.road_name, l.nearby_address,
              a.asset_code, a.name AS asset_name, a.zone_name,
              pd.initial_ml_priority, pd.safety_adjusted_priority, pd.final_priority,
              pd.safety_rules_triggered_json, pd.decision_trace_json, pd.recommended_action,
              pd.rank_score, pd.days_unresolved,
              pp.predicted_class, pp.class_probabilities_json, pp.shap_values_json,
              pp.top_contributors_json, pp.missing_data_warnings_json, pp.is_fallback_mode
       FROM incidents i
       LEFT JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
       LEFT JOIN infrastructure_assets a ON a.id = i.asset_id
       LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       LEFT JOIN priority_predictions pp ON pp.id = pd.prediction_id
       WHERE i.status != 'merged_duplicate'
       ORDER BY COALESCE(pd.rank_score, 0) DESC, i.reported_at ASC`
    );

    const emergencyReview = [];
    const incidentRepair = [];
    const manualReview = [];
    const resolved = [];

    for (const r of rows) {
      if (r.status === 'verified_resolved' || r.workflow_queue === 'resolved') {
        resolved.push(r);
      } else if (r.workflow_queue === 'emergency_review') {
        emergencyReview.push(r);
      } else if (r.workflow_queue === 'manual_review') {
        manualReview.push(r);
      } else {
        incidentRepair.push(r);
      }
    }

    res.json({
      emergencyReview,
      incidentRepair,
      manualReview,
      resolved,
      totalActive: emergencyReview.length + incidentRepair.length + manualReview.length,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load priority queues.' });
  }
});

// What-If Simulator ("Why This Site Before That One?") — NEVER mutates DB
router.post('/what-if', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const incidentACode = req.body.incidentACode || 'INC-2026-001';
    const incidentBCode = req.body.incidentBCode || 'INC-2026-002';
    const conditionKey = req.body.conditionKey || 'alternative_entrance_unknown';
    const customPatch = req.body.customPatch || null;
    const forceOfflineMl = Boolean(req.body.forceOfflineMl);

    const rows = await query(
      'SELECT * FROM incidents WHERE incident_code IN (?, ?)',
      [incidentACode, incidentBCode]
    );
    const incA = rows.find((r) => r.incident_code === incidentACode);
    const incB = rows.find((r) => r.incident_code === incidentBCode);

    if (!incA || !incB) {
      return res.status(404).json({ error: 'Comparison incidents not found.' });
    }

    const scenario = WHAT_IF_SCENARIOS[conditionKey];
    if (!scenario && !customPatch) {
      return res.status(400).json({ error: 'Invalid simulation conditionKey.' });
    }
    const patch = customPatch || scenario.patch;

    // Baseline calculations (read-only)
    const evalA = await evaluateIncidentPriority(incA, { persist: false, includeShap: true, forceOfflineMl });
    const evalBPrev = await evaluateIncidentPriority(incB, { persist: false, includeShap: true, forceOfflineMl });

    // Simulated calculation on Incident B (read-only)
    const evalBSim = await evaluateIncidentPriority(incB, {
      observationsOverride: patch,
      persist: false,
      includeShap: true,
      forceOfflineMl,
    });

    const sortPair = (a, b) =>
      [a, b].sort((x, y) => y.rankScore - x.rankScore).map((item) => ({
        incidentCode: item.incidentCode,
        finalPriority: item.finalPriority,
        rankScore: item.rankScore,
      }));

    const queueOrderBefore = sortPair(evalA, evalBPrev);
    const queueOrderAfter = sortPair(evalA, evalBSim);

    res.json({
      decidingQuestion: 'Does the clinic have another usable step-free entrance?',
      mutatedDatabase: false,
      conditionKey,
      conditionLabel: scenario ? scenario.label : 'Custom Simulation',
      appliedPatch: patch,
      incidentA: {
        ...evalA,
        title: incA.title,
        reportCount: incA.report_count,
      },
      incidentBPrevious: {
        ...evalBPrev,
        title: incB.title,
        reportCount: incB.report_count,
      },
      incidentBSimulated: {
        ...evalBSim,
        title: incB.title,
        reportCount: incB.report_count,
      },
      queueOrderBefore,
      queueOrderAfter,
      rankingShifted: queueOrderBefore[0].incidentCode !== queueOrderAfter[0].incidentCode,
      availableScenarios: Object.entries(WHAT_IF_SCENARIOS).map(([key, val]) => ({
        key,
        label: val.label,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'What-If simulation failed.' });
  }
});

// Explicit officer confirmation to save a verified observation from What-If Simulator
router.post('/what-if/apply', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const incidentCode = req.body.incidentCode || 'INC-2026-002';
    const conditionKey = req.body.conditionKey;
    const confirmationNote = String(req.body.confirmationNote || '').trim();
    const scenario = WHAT_IF_SCENARIOS[conditionKey];
    if (!scenario) {
      return res.status(400).json({ error: 'Valid conditionKey is required.' });
    }
    if (confirmationNote.length < 5) {
      return res.status(400).json({ error: 'Officer verification confirmation note is required (min 5 chars).' });
    }

    const rows = await query('SELECT * FROM incidents WHERE incident_code = ?', [incidentCode]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Incident not found.' });
    }
    const inc = rows[0];
    const currentObs = parseJsonSafe(inc.observations_json, {});
    const updatedObs = { ...currentObs, ...scenario.patch };

    await withTransaction(async (conn) => {
      await conn.execute(
        `UPDATE incidents
         SET observations_json = ?, evidence_status = 'verified'
         WHERE id = ?`,
        [JSON.stringify(updatedObs), inc.id]
      );
      await logAudit({
        actorUserId: req.user.id,
        actorRole: req.user.role,
        actionType: 'WHAT_IF_OBSERVATION_CONFIRMED',
        entityType: 'incident',
        entityId: inc.id,
        details: { incidentCode, conditionKey, confirmationNote, patch: scenario.patch },
        ipAddress: req.ip,
        conn,
      });
    });

    const refreshedRows = await query('SELECT * FROM incidents WHERE id = ?', [inc.id]);
    const decision = await evaluateIncidentPriority(refreshedRows[0], { persist: true, includeShap: true });
    res.json({ ok: true, incidentCode, decision });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to apply verified observation.' });
  }
});

module.exports = router;
