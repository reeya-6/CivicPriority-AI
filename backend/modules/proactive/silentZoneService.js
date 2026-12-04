const { query, withTransaction } = require('../../config/db');
const { logAudit } = require('../audit/auditService');

function daysBetween(dateStr, refDate = new Date()) {
  if (!dateStr) return null;
  const t = new Date(dateStr).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.floor((refDate.getTime() - t) / (1000 * 60 * 60 * 24));
}

function computeAssetInspectionUrgency(asset, activeIncidents) {
  const now = new Date();
  const daysSinceLastInsp = daysBetween(asset.last_inspection_date, now);
  const daysOverdue = asset.next_recommended_inspection_date
    ? daysBetween(asset.next_recommended_inspection_date, now)
    : 180;

  let score = 0;
  const triggers = [];

  if (daysOverdue !== null && daysOverdue > 0) {
    const pts = Math.min(40, 15 + Math.round(daysOverdue / 10));
    score += pts;
    triggers.push(`Inspection overdue by ${daysOverdue} days (+${pts})`);
  }

  if (daysSinceLastInsp === null || daysSinceLastInsp > 365) {
    score += 22;
    triggers.push(
      daysSinceLastInsp === null
        ? 'No recorded inspection history (+22)'
        : `Last inspected ${daysSinceLastInsp} days ago (+22)`
    );
  }

  if (asset.previous_condition === 'unknown') {
    score += 14;
    triggers.push('Infrastructure condition unknown (+14)');
  } else if (asset.previous_condition === 'poor' || asset.previous_condition === 'critical') {
    score += 12;
    triggers.push(`Previous condition recorded as ${asset.previous_condition} (+12)`);
  }

  if (Number(asset.data_completeness_pct) < 60) {
    score += 10;
    triggers.push(`Incomplete maintenance/asset record (${asset.data_completeness_pct}% complete) (+10)`);
  }

  const essPts = { critical: 20, high: 14, moderate: 8, low: 3, none: 0 };
  const ep = essPts[asset.essential_service_dependency] || 0;
  if (ep > 0) {
    score += ep;
    triggers.push(`Essential service dependency: ${asset.essential_service_dependency} (+${ep})`);
  }

  if (Number(asset.known_unresolved_defects) > 0) {
    score += 8;
    triggers.push(`${asset.known_unresolved_defects} known unresolved defect(s) (+8)`);
  }

  const complaintCount = activeIncidents.reduce((sum, i) => sum + Number(i.report_count || 1), 0);
  const hasConfirmedDamage = activeIncidents.some(
    (i) => i.evidence_status === 'verified' && i.status !== 'verified_resolved'
  );
  const hasUnverifiedComplaint = activeIncidents.some(
    (i) => i.evidence_status !== 'verified' && i.status !== 'verified_resolved'
  );

  // Distinct 5-category classification per Section 8
  let silentStatusCategory = 'routine_monitoring';
  let recommendationOrigin = 'inspection_history';
  if (hasConfirmedDamage) {
    silentStatusCategory = 'verified_maintenance_risk';
    recommendationOrigin = 'citizen_evidence_and_rules';
  } else if (hasUnverifiedComplaint) {
    silentStatusCategory = 'potential_risk_investigation';
    recommendationOrigin = 'citizen_evidence';
  } else if (daysOverdue !== null && daysOverdue > 0) {
    silentStatusCategory = 'inspection_coverage_gap';
    recommendationOrigin = 'documented_rules_and_history';
  } else if (asset.previous_condition === 'unknown' || Number(asset.data_completeness_pct) < 60) {
    silentStatusCategory = 'insufficient_information';
    recommendationOrigin = 'documented_rules';
  }

  let advisoryMessage = null;
  if (complaintCount === 0 && daysOverdue !== null && daysOverdue > 0) {
    advisoryMessage =
      'Zero complaints does not establish good infrastructure condition. A condition assessment is recommended because the scheduled inspection is overdue.';
  } else if (asset.previous_condition === 'unknown' || Number(asset.data_completeness_pct) < 60) {
    advisoryMessage =
      'Insufficient data — physical inspection required. Absence of citizen complaints does not confirm safety or danger.';
  }

  return {
    urgencyScore: Number(Math.min(100, score).toFixed(2)),
    daysSinceLastInspection: daysSinceLastInsp,
    daysOverdue: daysOverdue !== null && daysOverdue > 0 ? daysOverdue : 0,
    complaintCount,
    activeIncidentCount: activeIncidents.length,
    silentStatusCategory,
    recommendationOrigin,
    advisoryMessage,
    triggers,
    isProactiveRecommended:
      (daysOverdue !== null && daysOverdue > 0) ||
      asset.previous_condition === 'unknown' ||
      Number(asset.data_completeness_pct) < 60,
  };
}

async function analyzeSilentZones() {
  const assets = await query(
    `SELECT a.*, w.name AS ward_name, w.code AS ward_code
     FROM infrastructure_assets a
     JOIN wards w ON w.id = a.ward_id
     ORDER BY a.zone_name, a.asset_code`
  );
  const activeIncidents = await query(
    `SELECT id, asset_id, incident_code, status, evidence_status, report_count
     FROM incidents
     WHERE status NOT IN ('merged_duplicate', 'verified_resolved')`
  );
  const existingRecs = await query(
    `SELECT * FROM inspection_recommendations WHERE status IN ('recommended', 'scheduled')`
  );

  const incByAsset = new Map();
  for (const inc of activeIncidents) {
    if (!inc.asset_id) continue;
    if (!incByAsset.has(inc.asset_id)) incByAsset.set(inc.asset_id, []);
    incByAsset.get(inc.asset_id).push(inc);
  }
  const recByAsset = new Map();
  for (const rec of existingRecs) {
    recByAsset.set(rec.asset_id, rec);
  }

  const enrichedAssets = assets.map((asset) => {
    const linked = incByAsset.get(asset.id) || [];
    const evalRes = computeAssetInspectionUrgency(asset, linked);
    const rec = recByAsset.get(asset.id) || null;
    return {
      ...asset,
      ...evalRes,
      recommendation: rec,
    };
  });

  // Zone-level inspection coverage summary
  const zoneMap = new Map();
  for (const a of enrichedAssets) {
    if (!zoneMap.has(a.zone_name)) {
      zoneMap.set(a.zone_name, {
        zoneName: a.zone_name,
        totalAssets: 0,
        overdueCount: 0,
        unknownConditionCount: 0,
        zeroComplaintOverdueCount: 0,
        avgDataCompletenessPct: 0,
        totalComplaints: 0,
        latSum: 0,
        lngSum: 0,
      });
    }
    const z = zoneMap.get(a.zone_name);
    z.totalAssets += 1;
    if (a.daysOverdue > 0) z.overdueCount += 1;
    if (a.previous_condition === 'unknown') z.unknownConditionCount += 1;
    if (a.complaintCount === 0 && a.daysOverdue > 0) z.zeroComplaintOverdueCount += 1;
    z.avgDataCompletenessPct += Number(a.data_completeness_pct || 0);
    z.totalComplaints += a.complaintCount;
    z.latSum += Number(a.latitude);
    z.lngSum += Number(a.longitude);
  }

  const zones = Array.from(zoneMap.values()).map((z) => ({
    zoneName: z.zoneName,
    totalAssets: z.totalAssets,
    overdueCount: z.overdueCount,
    unknownConditionCount: z.unknownConditionCount,
    zeroComplaintOverdueCount: z.zeroComplaintOverdueCount,
    avgDataCompletenessPct: Math.round(z.avgDataCompletenessPct / Math.max(1, z.totalAssets)),
    totalComplaints: z.totalComplaints,
    center: {
      lat: Number((z.latSum / Math.max(1, z.totalAssets)).toFixed(6)),
      lng: Number((z.lngSum / Math.max(1, z.totalAssets)).toFixed(6)),
    },
    isSilentZone: z.overdueCount >= Math.ceil(z.totalAssets * 0.4) || z.unknownConditionCount >= 2,
  }));

  const overdueAssets = enrichedAssets
    .filter((a) => a.isProactiveRecommended)
    .sort((a, b) => b.urgencyScore - a.urgencyScore);

  const mandatoryDemoBuilding =
    enrichedAssets.find((a) => a.asset_code === 'AST-PB-001') || null;

  return {
    disclaimer:
      'Silent Zone Intelligence identifies inspection gaps, overdue records, and incomplete coverage using deterministic engineering assumptions. It does NOT certify structural safety or predict structural collapse.',
    totalAssets: enrichedAssets.length,
    overdueCount: overdueAssets.filter((a) => a.daysOverdue > 0).length,
    unknownConditionCount: enrichedAssets.filter((a) => a.previous_condition === 'unknown').length,
    zeroComplaintOverdueCount: enrichedAssets.filter(
      (a) => a.complaintCount === 0 && a.daysOverdue > 0
    ).length,
    mandatoryDemoBuilding,
    zones,
    overdueAssets,
    allAssets: enrichedAssets,
  };
}

async function syncAndScheduleProactiveInspection({
  assetId,
  scheduledDate,
  crewId = null,
  fieldWorkerUserId = null,
  instructions = '',
  officerUser,
  ipAddress = null,
}) {
  const analysis = await analyzeSilentZones();
  const target = analysis.allAssets.find((a) => a.id === Number(assetId));
  if (!target) {
    throw Object.assign(new Error('Infrastructure asset not found.'), { status: 404 });
  }

  return withTransaction(async (conn) => {
    const [existingRecs] = await conn.execute(
      `SELECT id FROM inspection_recommendations WHERE asset_id = ? AND status IN ('recommended', 'scheduled') LIMIT 1`,
      [target.id]
    );
    let recId;
    if (existingRecs.length > 0) {
      recId = existingRecs[0].id;
      // Prevent duplicate unresolved inspection tasks for the same asset recommendation
      const [activeAssigns] = await conn.execute(
        `SELECT id FROM task_assignments
         WHERE recommendation_id = ? AND status IN ('assigned', 'en_route', 'in_progress', 'submitted_for_verification')
         LIMIT 1`,
        [recId]
      );
      if (activeAssigns.length > 0) {
        throw Object.assign(
          new Error(`An active unresolved proactive inspection task already exists for ${target.asset_code}.`),
          { status: 409 }
        );
      }
      await conn.execute(
        `UPDATE inspection_recommendations
         SET urgency_score = ?, reason_summary = ?, rule_triggers_json = ?,
             status = 'scheduled', scheduled_date = ?, assigned_crew_id = ?
         WHERE id = ?`,
        [
          target.urgencyScore,
          target.advisoryMessage || target.triggers.join('; '),
          JSON.stringify(target.triggers),
          scheduledDate,
          crewId,
          recId,
        ]
      );
    } else {
      const [recRes] = await conn.execute(
        `INSERT INTO inspection_recommendations (
          asset_id, ward_id, urgency_score, reason_summary, rule_triggers_json,
          status, scheduled_date, assigned_crew_id
        ) VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?)`,
        [
          target.id,
          target.ward_id,
          target.urgencyScore,
          target.advisoryMessage || target.triggers.join('; ') || 'Proactive scheduled condition assessment',
          JSON.stringify(target.triggers),
          scheduledDate,
          crewId,
        ]
      );
      recId = recRes.insertId;
    }

    let assignmentId = null;
    if (crewId) {
      const [crewRows] = await conn.execute('SELECT lead_worker_user_id FROM maintenance_crews WHERE id = ?', [crewId]);
      const workerId = fieldWorkerUserId || (crewRows[0] && crewRows[0].lead_worker_user_id) || null;
      const [assignRes] = await conn.execute(
        `INSERT INTO task_assignments (
          incident_id, recommendation_id, crew_id, assigned_by_user_id, field_worker_user_id,
          task_type, status, inspection_instructions, estimated_duration_hours, estimated_cost_inr, scheduled_for
        ) VALUES (NULL, ?, ?, ?, ?, 'proactive_inspection', 'assigned', ?, 2.0, 2500.00, ?)`,
        [
          recId,
          crewId,
          officerUser.id,
          workerId,
          instructions ||
            `Proactive inspection for ${target.name} (${target.asset_code}). Record observed condition and update completeness; note any defects without assuming prior safety.`,
          `${scheduledDate} 09:30:00`,
        ]
      );
      assignmentId = assignRes.insertId;
    }

    await logAudit({
      actorUserId: officerUser.id,
      actorRole: officerUser.role,
      actionType: 'PROACTIVE_INSPECTION_SCHEDULED',
      entityType: 'infrastructure_asset',
      entityId: target.id,
      details: {
        assetCode: target.asset_code,
        urgencyScore: target.urgencyScore,
        complaintCount: target.complaintCount,
        scheduledDate,
        crewId,
        assignmentId,
      },
      ipAddress,
      conn,
    });

    return {
      recommendationId: recId,
      assignmentId,
      assetId: target.id,
      assetCode: target.asset_code,
      status: 'scheduled',
      scheduledDate,
    };
  });
}

module.exports = {
  analyzeSilentZones,
  computeAssetInspectionUrgency,
  syncAndScheduleProactiveInspection,
};
