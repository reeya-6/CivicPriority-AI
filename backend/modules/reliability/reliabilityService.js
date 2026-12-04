/**
 * Data Reliability & Freshness Engine (CivicPriority AI)
 * Kept strictly separate from infrastructure safety risk.
 */

function computeAgeDays(dateVal) {
  if (!dateVal) return null;
  const t = new Date(dateVal).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}

function assessIncidentReliability(incident, evidenceList = []) {
  let obs = incident.observations_json || {};
  if (typeof obs === 'string') {
    try { obs = JSON.parse(obs); } catch (_e) { obs = {}; }
  }

  const coreKeys = [
    'damage_severity',
    'observed_functional_condition',
    'safety_risk',
    'pedestrian_exposure',
    'vehicle_exposure',
    'essential_service_dependency',
    'accessibility_obstruction',
    'usable_alternative_access',
  ];
  const knownCount = coreKeys.filter((k) => {
    const v = obs[k];
    return v !== undefined && v !== null && v !== '' && String(v).toLowerCase() !== 'unknown';
  }).length;
  const completenessPct = Math.round((knownCount / coreKeys.length) * 100);
  const ageDays = computeAgeDays(incident.reported_at);
  const hasPhoto = evidenceList.length > 0;
  const isFieldVerifiedLoc = incident.location_status === 'field_verified';

  let category = 'Unverified';
  if (incident.evidence_status === 'conflicting') {
    category = 'Conflicting evidence';
  } else if (isFieldVerifiedLoc && incident.evidence_status === 'verified') {
    category = 'Field verified';
  } else if (hasPhoto && incident.evidence_status !== 'unverified') {
    category = 'Supported by evidence';
  } else if (ageDays !== null && ageDays > 30 && incident.evidence_status === 'unverified') {
    category = 'Outdated';
  } else if (completenessPct < 38 && !hasPhoto) {
    category = 'Insufficient information';
  } else if (incident.report_count >= 1) {
    category = 'Citizen reported';
  }

  const requiresPhysicalInspection =
    category === 'Insufficient information' ||
    category === 'Conflicting evidence' ||
    completenessPct < 50;

  return {
    reliabilityCategory: category,
    completenessPct,
    knownObservationCount: knownCount,
    totalCoreObservations: coreKeys.length,
    evidencePhotoCount: evidenceList.length,
    locationVerifiedPhysically: isFieldVerifiedLoc,
    dataAgeDays: ageDays,
    requiresPhysicalInspection,
    advisoryText: requiresPhysicalInspection
      ? 'Insufficient data — physical inspection required. Low evidence quality does not cancel credible safety warnings.'
      : null,
  };
}

function assessAssetReliability(asset) {
  const inspAgeDays = computeAgeDays(asset.last_inspection_date);
  const completeness = Number(asset.data_completeness_pct || 0);
  let category = 'Unverified';
  if (inspAgeDays === null || completeness < 40) {
    category = 'Insufficient information';
  } else if (inspAgeDays > Number(asset.inspection_interval_days || 180)) {
    category = 'Outdated';
  } else if (asset.previous_condition !== 'unknown' && completeness >= 75) {
    category = 'Field verified';
  } else {
    category = 'Supported by evidence';
  }

  return {
    reliabilityCategory: category,
    completenessPct: completeness,
    lastInspectionAgeDays: inspAgeDays,
    advisoryText:
      category === 'Insufficient information' || category === 'Outdated'
        ? 'Insufficient data — physical inspection required'
        : null,
  };
}

module.exports = {
  assessIncidentReliability,
  assessAssetReliability,
};
