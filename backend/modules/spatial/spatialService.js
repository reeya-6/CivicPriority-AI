const { query } = require('../../config/db');
const { haversineDistanceKm } = require('../../utils/geo');
const { runDbscanClustering } = require('../ai/mlClient');
const { analyzeSilentZones } = require('../proactive/silentZoneService');

function jsFallbackDbscan(points, epsKm, minSamples) {
  if (points.length < minSamples) {
    return {
      sufficient_data: false,
      fallback_mode: true,
      message: `Insufficient distinct eligible incidents (${points.length}) to form a cluster with min_samples=${minSamples}.`,
      eps_km: epsKm,
      min_samples: minSamples,
      clusters: [],
      noise_incident_codes: points.map((p) => p.incident_code),
    };
  }

  const visited = new Set();
  const clusterOf = new Map();
  let clusterId = 0;

  const regionQuery = (idx) => {
    const p = points[idx];
    const neighbors = [];
    for (let j = 0; j < points.length; j++) {
      const q = points[j];
      const d = haversineDistanceKm(p.latitude, p.longitude, q.latitude, q.longitude);
      if (d !== null && d <= epsKm) neighbors.push(j);
    }
    return neighbors;
  };

  for (let i = 0; i < points.length; i++) {
    if (visited.has(i)) continue;
    visited.add(i);
    const neighbors = regionQuery(i);
    if (neighbors.length < minSamples) continue;

    clusterId += 1;
    clusterOf.set(i, clusterId);
    const queue = [...neighbors];
    while (queue.length > 0) {
      const nIdx = queue.shift();
      if (!visited.has(nIdx)) {
        visited.add(nIdx);
        const nNeighbors = regionQuery(nIdx);
        if (nNeighbors.length >= minSamples) {
          for (const nn of nNeighbors) {
            if (!queue.includes(nn)) queue.push(nn);
          }
        }
      }
      if (!clusterOf.has(nIdx)) {
        clusterOf.set(nIdx, clusterId);
      }
    }
  }

  const groups = new Map();
  const noiseCodes = [];
  points.forEach((p, idx) => {
    const cid = clusterOf.get(idx);
    if (!cid) noiseCodes.push(p.incident_code);
    else {
      if (!groups.has(cid)) groups.set(cid, []);
      groups.get(cid).push(p);
    }
  });

  const clusters = [];
  for (const [cid, members] of groups.entries()) {
    const cLat = members.reduce((s, m) => s + m.latitude, 0) / members.length;
    const cLng = members.reduce((s, m) => s + m.longitude, 0) / members.length;
    let maxDistM = 0;
    const catDist = {};
    const sevDist = {};
    for (const m of members) {
      const dKm = haversineDistanceKm(cLat, cLng, m.latitude, m.longitude) || 0;
      if (dKm * 1000 > maxDistM) maxDistM = dKm * 1000;
      catDist[m.category] = (catDist[m.category] || 0) + 1;
      sevDist[m.priority] = (sevDist[m.priority] || 0) + 1;
    }
    clusters.push({
      cluster_id: cid,
      incident_count: members.length,
      incident_ids: members.map((m) => m.incident_id),
      incident_codes: members.map((m) => m.incident_code),
      centroid: { latitude: Number(cLat.toFixed(7)), longitude: Number(cLng.toFixed(7)) },
      approx_radius_m: Number(Math.max(60, maxDistM + 35).toFixed(1)),
      category_distribution: catDist,
      severity_distribution: sevDist,
      suggested_action: `Schedule grouped field inspection across ${members.length} distinct nearby incidents (spatial concentration does not imply identical defect).`,
    });
  }

  return {
    sufficient_data: clusters.length > 0,
    fallback_mode: true,
    disclaimer:
      'DBSCAN identifies geographical concentration among distinct verified/confirmed incidents; it does not establish causation or identical defect root cause.',
    eps_km: epsKm,
    min_samples: minSamples,
    clusters,
    noise_incident_codes: noiseCodes,
    message:
      clusters.length === 0
        ? `No spatial clusters detected among ${points.length} distinct incidents within ${epsKm} km.`
        : undefined,
  };
}

async function computeDbscanHotspots({ categories = [], daysBack = 90, epsKm = 0.4, minSamples = 3, fetchImpl = fetch } = {}) {
  const params = [];
  let catClause = '';
  if (Array.isArray(categories) && categories.length > 0) {
    const placeholders = categories.map(() => '?').join(',');
    catClause = ` AND i.category IN (${placeholders})`;
    params.push(...categories);
  }
  params.push(Number(daysBack) || 90);

  // Exclude merged duplicates and unresolved location disputes; use distinct incidents only!
  const rows = await query(
    `SELECT i.id AS incident_id, i.incident_code, i.category,
            COALESCE(pd.final_priority, 'Medium') AS priority,
            l.latitude, l.longitude
     FROM incidents i
     JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
     LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
     WHERE i.status NOT IN ('merged_duplicate', 'verified_resolved')
       AND i.location_status IN ('citizen_confirmed_gps', 'field_verified', 'manually_pinned')
       AND l.latitude IS NOT NULL AND l.longitude IS NOT NULL
       ${catClause}
       AND i.reported_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
    params
  );

  const points = rows.map((r) => ({
    incident_id: r.incident_id,
    incident_code: r.incident_code,
    category: r.category,
    priority: r.priority,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
  }));

  try {
    const mlRes = await runDbscanClustering(
      { points, eps_km: Number(epsKm), min_samples: Number(minSamples) },
      { fetchImpl }
    );
    return { ...mlRes, fallback_mode: false, input_incident_count: points.length };
  } catch (_err) {
    return {
      ...jsFallbackDbscan(points, Number(epsKm), Number(minSamples)),
      input_incident_count: points.length,
    };
  }
}

async function getAllMapLayers() {
  const incidents = await query(
    `SELECT i.id, i.incident_code, i.category, i.issue_type, i.title, i.status,
            i.workflow_queue, i.evidence_status, i.location_status, i.report_count,
            i.deferral_count, i.is_outside_ward, i.reported_at, i.resolved_at,
            l.latitude, l.longitude, l.landmark, l.road_name, l.nearby_address, l.method_used,
            pd.initial_ml_priority, pd.final_priority, pd.recommended_action, pd.days_unresolved,
            pd.safety_rules_triggered_json, pp.is_fallback_mode
     FROM incidents i
     LEFT JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
     LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
     LEFT JOIN priority_predictions pp ON pp.id = pd.prediction_id
     WHERE i.status != 'merged_duplicate'
     ORDER BY i.reported_at DESC`
  );

  const assignments = await query(
    `SELECT ta.id, ta.incident_id, ta.recommendation_id, ta.task_type, ta.status,
            ta.scheduled_for, mc.crew_code, mc.name AS crew_name, u.full_name AS worker_name,
            COALESCE(il.latitude, a.latitude) AS latitude,
            COALESCE(il.longitude, a.longitude) AS longitude
     FROM task_assignments ta
     JOIN maintenance_crews mc ON mc.id = ta.crew_id
     LEFT JOIN users u ON u.id = ta.field_worker_user_id
     LEFT JOIN incident_locations il ON il.incident_id = ta.incident_id AND il.is_current_active = 1
     LEFT JOIN inspection_recommendations ir ON ir.id = ta.recommendation_id
     LEFT JOIN infrastructure_assets a ON a.id = ir.asset_id
     WHERE ta.status != 'verified'`
  );

  const silentData = await analyzeSilentZones();
  const hotspots = await computeDbscanHotspots({ epsKm: 0.4, minSamples: 3 });

  return {
    layers: {
      citizenReportedIncidents: incidents.filter((i) => i.status !== 'verified_resolved' && i.evidence_status !== 'verified'),
      verifiedInfrastructureProblems: incidents.filter((i) => i.status !== 'verified_resolved' && i.evidence_status === 'verified'),
      aiPriorityVisualization: incidents.filter((i) => i.status !== 'verified_resolved'),
      geographicalHotspots: hotspots,
      registeredInfrastructureAssets: silentData.allAssets,
      proactiveInspectionRecommendations: silentData.overdueAssets,
      assignedMaintenanceTasks: assignments,
      previouslyRepairedInfrastructure: incidents.filter((i) => i.status === 'verified_resolved'),
      limitedInspectionCoverageAreas: silentData.zones,
    },
  };
}

module.exports = {
  computeDbscanHotspots,
  getAllMapLayers,
};
