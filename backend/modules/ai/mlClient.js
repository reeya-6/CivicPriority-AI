const config = require('../../config/env');

function ruleBasedFallbackPredict(observations = {}, daysUnresolved = 0) {
  const obs = observations || {};
  let score = 0;

  const safetyMap = { critical: 4.5, high: 3.0, moderate: 1.6, low: 0.4, unknown: 2.0 };
  const sevMap = { severe: 3.2, high: 2.4, moderate: 1.3, low: 0.3, unknown: 1.5 };
  const condMap = {
    hazardous: 3.0,
    non_functional: 2.2,
    severely_impaired: 2.1,
    partially_impaired: 1.1,
    functional: 0.1,
    unknown: 1.3,
  };
  const essMap = { critical: 2.5, high: 1.7, moderate: 0.9, low: 0.3, none: 0.0, unknown: 0.8 };
  const accMap = { severe: 2.4, moderate: 1.4, minor: 0.6, none: 0.0, unknown: 0.9 };

  score += safetyMap[String(obs.safety_risk || 'unknown').toLowerCase()] ?? 1.6;
  score += sevMap[String(obs.damage_severity || 'unknown').toLowerCase()] ?? 1.4;
  score += condMap[String(obs.observed_functional_condition || 'unknown').toLowerCase()] ?? 1.2;
  score += essMap[String(obs.essential_service_dependency || 'unknown').toLowerCase()] ?? 0.6;

  let accPts = accMap[String(obs.accessibility_obstruction || 'unknown').toLowerCase()] ?? 0.6;
  const alt = String(obs.alternative_accessible_entrance || obs.usable_alternative_access || 'unknown').toLowerCase();
  if (['severe', 'moderate'].includes(String(obs.accessibility_obstruction || '').toLowerCase())) {
    if (['none', 'no_safe_detour', 'stair_only', 'stairs_only'].includes(alt)) {
      accPts += 1.6;
    } else if (alt === 'unknown') {
      accPts += 1.0;
    } else if (['yes_accessible', 'yes_confirmed'].includes(alt) && !['critical', 'high'].includes(String(obs.safety_risk || '').toLowerCase())) {
      accPts *= 0.45;
    }
  }
  score += accPts;

  const days = Number(daysUnresolved || obs.days_unresolved || 0);
  if (days >= 30) score += 1.4;
  else if (days >= 14) score += 0.8;

  let predictedClass = 'Low';
  if (score >= 11.5) predictedClass = 'Critical';
  else if (score >= 8.4) predictedClass = 'High';
  else if (score >= 5.2) predictedClass = 'Medium';

  return {
    predicted_class: predictedClass,
    class_probabilities: null,
    probability_note: 'ML service unavailable; deterministic rule-based fallback active (no fabricated ML probabilities).',
    model_version: 'rule-fallback-v1.0',
    missing_data_warnings: [],
    shap: null,
    is_fallback_mode: true,
  };
}

async function callMlEndpoint(path, body, { fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ml.timeoutMs);
  try {
    const resp = await fetchImpl(`${config.ml.url}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-ML-Key': config.internalMlApiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`ML service returned HTTP ${resp.status}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

async function predictAndExplain({ observations, daysUnresolved = 0, includeShap = true, fetchImpl = fetch, forceOffline = false } = {}) {
  if (forceOffline) {
    return {
      ...ruleBasedFallbackPredict(observations, daysUnresolved),
      fallback_reason: 'ML service offline (forced fallback check)',
    };
  }
  try {
    const endpoint = includeShap ? '/explain' : '/predict';
    const data = await callMlEndpoint(
      endpoint,
      { observations, days_unresolved: daysUnresolved },
      { fetchImpl }
    );
    return {
      ...data,
      is_fallback_mode: false,
      fallback_reason: null,
    };
  } catch (err) {
    return {
      ...ruleBasedFallbackPredict(observations, daysUnresolved),
      fallback_reason: `ML service unavailable (${err.message}). Deterministic safety & scoring rules active.`,
    };
  }
}

async function getMlHealth({ fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const healthTimeoutMs = Math.min(config.isProduction ? 10000 : 2000, config.ml.timeoutMs);
  const timer = setTimeout(() => controller.abort(), healthTimeoutMs);
  try {
    const resp = await fetchImpl(`${config.ml.url}/health`, { signal: controller.signal });
    if (!resp.ok) return { online: false, status: 'error' };
    const data = await resp.json();
    return { online: Boolean(data.loaded), ...data };
  } catch (_err) {
    return { online: false, status: 'offline' };
  } finally {
    clearTimeout(timer);
  }
}

async function getModelComparison({ fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ml.timeoutMs);
  try {
    const resp = await fetchImpl(`${config.ml.url}/models/comparison`, {
      headers: { 'X-Internal-ML-Key': config.internalMlApiKey },
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return { online: true, data: await resp.json() };
  } catch (err) {
    return { online: false, error: err.message, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function runDbscanClustering(payload, { fetchImpl = fetch } = {}) {
  return callMlEndpoint('/spatial/dbscan', payload, { fetchImpl });
}

module.exports = {
  ruleBasedFallbackPredict,
  predictAndExplain,
  getMlHealth,
  getModelComparison,
  runDbscanClustering,
};
