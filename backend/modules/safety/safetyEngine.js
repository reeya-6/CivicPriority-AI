/**
 * Deterministic Safety & Essential-Access Rule Engine (CivicPriority AI)
 * Mandatory safety rules ALWAYS take precedence over ML classifier outputs.
 */

const PRIORITY_RANK = {
  Critical: 4,
  High: 3,
  Medium: 2,
  Low: 1,
  'Manual Review': 3,
};

function maxPriority(a, b) {
  return (PRIORITY_RANK[a] || 0) >= (PRIORITY_RANK[b] || 0) ? a : b;
}

function evaluateSafetyRules({ category, issueType, observations = {}, evidenceStatus = 'unverified', missingFields = [] }) {
  const obs = observations || {};
  const rulesTriggered = [];
  let forcedMinPriority = null;
  let forceEmergencyQueue = false;
  let forceManualReview = false;

  const issueLower = String(issueType || '').toLowerCase();

  // 1. Unknown / unusual infrastructure category -> manual review workflow
  if (category === 'other_unknown') {
    forceManualReview = true;
    rulesTriggered.push({
      code: 'UNKNOWN_CATEGORY_MANUAL_REVIEW',
      title: 'Unclassified Infrastructure Issue',
      effect: 'Routed to officer manual review workflow rather than automated classification.',
    });
  }

  // 2. Suspected exposed live electrical wires (immediate attention even with incomplete evidence)
  const elecHazard = String(obs.electrical_hazards || '').toLowerCase();
  if (
    category === 'streetlights' &&
    (elecHazard.includes('exposed') ||
      elecHazard.includes('live') ||
      elecHazard.includes('spark') ||
      issueLower.includes('electrical_hazard'))
  ) {
    forcedMinPriority = maxPriority(forcedMinPriority, 'Critical');
    forceEmergencyQueue = true;
    rulesTriggered.push({
      code: 'EXPOSED_LIVE_WIRES',
      title: 'Suspected Exposed Live Electrical Hazard',
      effect: 'Elevated to Critical & Emergency Review even if photographic verification is pending.',
    });
  }

  // 3. Uncovered drains in pedestrian crossings
  if (
    category === 'drainage' &&
    (obs.uncovered_in_pedestrian_crossing === true ||
      (obs.missing_covers === true && String(obs.pedestrian_exposure || '').toLowerCase() === 'high') ||
      issueLower.includes('missing_drain_cover'))
  ) {
    forcedMinPriority = maxPriority(forcedMinPriority, 'Critical');
    forceEmergencyQueue = true;
    rulesTriggered.push({
      code: 'UNCOVERED_PEDESTRIAN_DRAIN',
      title: 'Uncovered Drain in Pedestrian Route',
      effect: 'Elevated to Critical & Emergency Review due to immediate pedestrian fall hazard.',
    });
  }

  // 4. Possible structural instability (disclaimer: does not certify structural safety)
  const det = String(obs.observable_deterioration || '').toLowerCase();
  if (
    obs.possible_structural_instability === true ||
    det.includes('structural') ||
    det.includes('collapse') ||
    issueLower.includes('structural_instability')
  ) {
    forcedMinPriority = maxPriority(forcedMinPriority, 'Critical');
    forceEmergencyQueue = true;
    rulesTriggered.push({
      code: 'POSSIBLE_STRUCTURAL_INSTABILITY',
      title: 'Possible Structural Instability Reported',
      effect: 'Flagged for immediate qualified engineer inspection (app does not certify structural safety).',
    });
  }

  // 5. Potentially serious water contamination or critical essential-service leak
  const contam = String(obs.contamination_concerns || '').toLowerCase();
  const essDep = String(obs.essential_service_dependency || '').toLowerCase();
  if (
    category === 'water_networks' &&
    ((contam && contam !== 'none' && contam !== 'unknown') ||
      (essDep === 'critical' && String(obs.leakage || '').toLowerCase().includes('active')))
  ) {
    forcedMinPriority = maxPriority(forcedMinPriority, 'Critical');
    forceEmergencyQueue = true;
    rulesTriggered.push({
      code: 'WATER_CONTAMINATION_OR_ESSENTIAL_LEAK',
      title: 'Water Contamination Risk / Essential Service Supply Disruption',
      effect: 'Elevated to Critical & Emergency Review for public health and essential service continuity.',
    });
  }

  // 6. Critical obstruction of emergency or step-free essential access
  const accObs = String(obs.accessibility_obstruction || '').toLowerCase();
  const altAccessRaw = obs.alternative_accessible_entrance || obs.usable_alternative_access || 'unknown';
  const altAccess = String(altAccessRaw).toLowerCase();

  const hasVerifiedStepFreeAlt =
    altAccess === 'yes_accessible' || altAccess === 'yes_confirmed';
  const isStairOnly = altAccess === 'stair_only' || altAccess === 'stairs_only';

  if (isStairOnly && (accObs === 'severe' || accObs === 'moderate')) {
    forcedMinPriority = maxPriority(forcedMinPriority, 'High');
    if (essDep === 'critical' || essDep === 'high') {
      forcedMinPriority = 'Critical';
      forceEmergencyQueue = true;
    }
    rulesTriggered.push({
      code: 'STAIR_ONLY_NOT_ACCESSIBLE',
      title: 'Stair-Only Alternative Does Not Satisfy Step-Free Access',
      effect: 'Stair-only entrance rejected as accessible alternative; high/critical access priority preserved.',
    });
  } else if (
    (accObs === 'severe' || String(obs.safety_risk || '').toLowerCase() === 'critical') &&
    (essDep === 'critical' || essDep === 'high') &&
    !hasVerifiedStepFreeAlt
  ) {
    forcedMinPriority = maxPriority(forcedMinPriority, 'Critical');
    forceEmergencyQueue = true;
    rulesTriggered.push({
      code: 'ESSENTIAL_ACCESS_OBSTRUCTED',
      title: 'Severe Obstruction of Essential Facility Access',
      effect:
        altAccess === 'unknown'
          ? 'Elevated to Critical & Emergency Review because usable step-free alternative entrance is unknown.'
          : 'Elevated to Critical & Emergency Review because no usable step-free alternative exists.',
    });
  } else if (
    hasVerifiedStepFreeAlt &&
    String(obs.safety_risk || '').toLowerCase() !== 'critical' &&
    String(obs.damage_severity || '').toLowerCase() !== 'severe' &&
    accObs !== 'none'
  ) {
    rulesTriggered.push({
      code: 'VERIFIED_STEP_FREE_ALTERNATIVE_PRESENT',
      title: 'Verified Step-Free Alternative Available',
      effect: 'Access-related urgency reduced because a usable step-free entrance is confirmed open.',
    });
  }

  // 7. Missing or conflicting evidence guardrails (missing data != low risk)
  if (evidenceStatus === 'conflicting') {
    forcedMinPriority = maxPriority(forcedMinPriority, 'Medium');
    forceManualReview = true;
    rulesTriggered.push({
      code: 'CONFLICTING_EVIDENCE_REVIEW',
      title: 'Conflicting Evidence Requires Officer/Field Verification',
      effect: 'Prevented automatic downgrade; routed for verification while preserving citizen reports.',
    });
  } else if (Array.isArray(missingFields) && missingFields.length >= 3) {
    rulesTriggered.push({
      code: 'INCOMPLETE_EVIDENCE_PRECAUTION',
      title: 'Incomplete Observations Warning',
      effect: 'Missing observations do not imply low safety risk; verification recommended.',
    });
  }

  return {
    forcedMinPriority,
    forceEmergencyQueue,
    forceManualReview,
    hasVerifiedStepFreeAlt,
    rulesTriggered,
  };
}

module.exports = {
  evaluateSafetyRules,
  PRIORITY_RANK,
  maxPriority,
};
