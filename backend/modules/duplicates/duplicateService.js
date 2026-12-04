const { query, withTransaction } = require('../../config/db');
const { haversineDistanceKm } = require('../../utils/geo');
const { logAudit } = require('../audit/auditService');

async function findDuplicateCandidates(incidentId) {
  const targetRows = await query(
    `SELECT i.*, l.latitude, l.longitude
     FROM incidents i
     LEFT JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
     WHERE i.id = ?`,
    [incidentId]
  );
  if (targetRows.length === 0) {
    throw Object.assign(new Error('Incident not found.'), { status: 404 });
  }
  const target = targetRows[0];

  const targetHashesRows = await query(
    'SELECT sha256_hash FROM evidence WHERE incident_id = ?',
    [incidentId]
  );
  const targetHashes = new Set(targetHashesRows.map((r) => r.sha256_hash));

  const candidates = await query(
    `SELECT i.id, i.incident_code, i.asset_id, i.category, i.issue_type, i.title,
            i.status, i.report_count, i.reported_at, l.latitude, l.longitude
     FROM incidents i
     LEFT JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
     WHERE i.id != ?
       AND i.status NOT IN ('merged_duplicate', 'verified_resolved')`,
    [incidentId]
  );

  const suggestions = [];
  for (const cand of candidates) {
    const reasons = [];
    let score = 0;

    if (target.asset_id && cand.asset_id && target.asset_id === cand.asset_id) {
      score += 40;
      reasons.push('Same registered infrastructure asset');
    }
    if (target.category === cand.category) {
      score += 15;
      reasons.push('Same infrastructure category');
    }
    if (target.issue_type === cand.issue_type) {
      score += 15;
      reasons.push('Matching issue type');
    }

    let distanceMeters = null;
    if (
      target.latitude !== null &&
      target.longitude !== null &&
      cand.latitude !== null &&
      cand.longitude !== null
    ) {
      const distKm = haversineDistanceKm(
        Number(target.latitude),
        Number(target.longitude),
        Number(cand.latitude),
        Number(cand.longitude)
      );
      if (distKm !== null) {
        distanceMeters = Math.round(distKm * 1000);
        if (distanceMeters <= 80) {
          score += 35;
          reasons.push(`Within ${distanceMeters}m geographically`);
        } else if (distanceMeters <= 200) {
          score += 20;
          reasons.push(`Within ${distanceMeters}m geographically`);
        }
      }
    }

    const daysDiff =
      Math.abs(new Date(target.reported_at) - new Date(cand.reported_at)) /
      (1000 * 60 * 60 * 24);
    if (daysDiff <= 14) {
      score += 10;
      reasons.push(`Reported within ${Math.round(daysDiff)} days`);
    }

    if (targetHashes.size > 0) {
      const candHashes = await query(
        'SELECT sha256_hash FROM evidence WHERE incident_id = ?',
        [cand.id]
      );
      const sharedHash = candHashes.some((h) => targetHashes.has(h.sha256_hash));
      if (sharedHash) {
        score += 30;
        reasons.push('Matching SHA-256 photo evidence hash (requires review, not assumed fake)');
      }
    }

    if (score >= 45) {
      suggestions.push({
        candidateId: cand.id,
        incidentCode: cand.incident_code,
        title: cand.title,
        category: cand.category,
        issueType: cand.issue_type,
        status: cand.status,
        reportCount: cand.report_count,
        distanceMeters,
        matchScore: Math.min(100, score),
        reasons,
      });
    }
  }

  suggestions.sort((a, b) => b.matchScore - a.matchScore);
  return suggestions;
}

async function mergeDuplicateIncidents({
  primaryIncidentId,
  duplicateIncidentId,
  justification,
  officerUser,
  ipAddress = null,
}) {
  if (Number(primaryIncidentId) === Number(duplicateIncidentId)) {
    throw Object.assign(new Error('Cannot merge an incident into itself.'), { status: 400 });
  }
  if (!justification || String(justification).trim().length < 5) {
    throw Object.assign(new Error('Merge justification is required.'), { status: 400 });
  }

  return withTransaction(async (conn) => {
    const [rows] = await conn.execute(
      'SELECT id, incident_code, status, report_count FROM incidents WHERE id IN (?, ?)',
      [primaryIncidentId, duplicateIncidentId]
    );
    const primary = rows.find((r) => r.id === Number(primaryIncidentId));
    const dup = rows.find((r) => r.id === Number(duplicateIncidentId));
    if (!primary || !dup) {
      throw Object.assign(new Error('Primary or duplicate incident not found.'), { status: 404 });
    }
    if (dup.status === 'merged_duplicate') {
      throw Object.assign(new Error('Incident is already merged.'), { status: 400 });
    }

    // Preserve every underlying citizen report by repointing them to primary incident
    await conn.execute(
      `UPDATE citizen_reports
       SET incident_id = ?, is_primary_report = 0, merged_from_incident_id = COALESCE(merged_from_incident_id, ?)
       WHERE incident_id = ?`,
      [primary.id, dup.id, dup.id]
    );

    // Preserve evidence links on primary incident
    await conn.execute('UPDATE evidence SET incident_id = ? WHERE incident_id = ?', [
      primary.id,
      dup.id,
    ]);

    const newReportCount = Number(primary.report_count) + Number(dup.report_count);
    await conn.execute('UPDATE incidents SET report_count = ? WHERE id = ?', [
      newReportCount,
      primary.id,
    ]);

    await conn.execute(
      `UPDATE incidents
       SET status = 'merged_duplicate', workflow_queue = 'resolved', merged_into_incident_id = ?
       WHERE id = ?`,
      [primary.id, dup.id]
    );

    await conn.execute(
      `INSERT INTO officer_overrides (incident_id, officer_user_id, action_type, previous_priority, new_priority, justification)
       VALUES (?, ?, 'duplicate_merge', NULL, NULL, ?)`,
      [
        primary.id,
        officerUser.id,
        `Merged ${dup.incident_code} into ${primary.incident_code}: ${String(justification).trim()}`,
      ]
    );

    await logAudit({
      actorUserId: officerUser.id,
      actorRole: officerUser.role,
      actionType: 'DUPLICATE_INCIDENT_MERGED',
      entityType: 'incident',
      entityId: primary.id,
      details: {
        primaryIncidentCode: primary.incident_code,
        mergedIncidentId: dup.id,
        mergedIncidentCode: dup.incident_code,
        preservedReportCount: newReportCount,
        justification: String(justification).trim(),
      },
      ipAddress,
      conn,
    });

    return {
      primaryIncidentId: primary.id,
      primaryIncidentCode: primary.incident_code,
      mergedIncidentId: dup.id,
      mergedIncidentCode: dup.incident_code,
      totalPreservedReports: newReportCount,
    };
  });
}

module.exports = {
  findDuplicateCandidates,
  mergeDuplicateIncidents,
};
