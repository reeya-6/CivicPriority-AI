const { query } = require('../../config/db');
const config = require('../../config/env');
const { analyzeSilentZones } = require('../proactive/silentZoneService');

async function upsertReminder({ key, type, severity, title, detail, entityType, entityId = null }) {
  await query(
    `INSERT INTO reminders (reminder_key, reminder_type, severity, title, detail, entity_type, entity_id, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
     ON DUPLICATE KEY UPDATE
       severity = VALUES(severity),
       title = VALUES(title),
       detail = VALUES(detail),
       status = IF(status = 'resolved', 'active', status),
       updated_at = CURRENT_TIMESTAMP`,
    [key, type, severity, title, detail, entityType, entityId]
  );
}

async function evaluateAndPersistReminders() {
  const silent = await analyzeSilentZones();
  const activeKeys = new Set();

  // 1. Overdue inspections & Outdated asset records
  for (const a of silent.overdueAssets) {
    if (a.daysOverdue >= config.reminders.overdueDaysThreshold) {
      const key = `OVERDUE:${a.asset_code}`;
      activeKeys.add(key);
      await upsertReminder({
        key,
        type: 'OVERDUE_INSPECTION',
        severity: a.essential_service_dependency === 'critical' || a.essential_service_dependency === 'high' ? 'high' : 'medium',
        title: `Action Overdue: Scheduled inspection for ${a.asset_code}`,
        detail: `${a.name} is ${a.daysOverdue} day(s) past scheduled inspection (${a.complaintCount} citizen complaints).`,
        entityType: 'infrastructure_asset',
        entityId: a.id,
      });
    }
    if (a.previous_condition === 'unknown' || Number(a.data_completeness_pct) < 40) {
      const key = `OUTDATED:${a.asset_code}`;
      activeKeys.add(key);
      await upsertReminder({
        key,
        type: 'OUTDATED_ASSET_DATA',
        severity: 'low',
        title: `Outdated / incomplete record: ${a.asset_code}`,
        detail: `${a.name} has ${a.data_completeness_pct}% completeness and condition='${a.previous_condition}'.`,
        entityType: 'infrastructure_asset',
        entityId: a.id,
      });
    }
  }

  // 2. Unresolved high/critical incidents past threshold
  const urgentIncidents = await query(
    `SELECT i.id, i.incident_code, i.title, pd.final_priority, pd.days_unresolved
     FROM incidents i
     JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
     WHERE i.status NOT IN ('verified_resolved', 'merged_duplicate')
       AND pd.final_priority IN ('Critical', 'High')
       AND pd.days_unresolved >= ?`,
    [config.reminders.unresolvedHighDaysThreshold]
  );
  for (const inc of urgentIncidents) {
    const key = `UNRESOLVED:${inc.incident_code}`;
    activeKeys.add(key);
    await upsertReminder({
      key,
      type: 'UNRESOLVED_HIGH_PRIORITY',
      severity: inc.final_priority === 'Critical' ? 'critical' : 'high',
      title: `Action Overdue (${inc.final_priority}): ${inc.incident_code}`,
      detail: `${inc.title} remains unresolved after ${inc.days_unresolved} days.`,
      entityType: 'incident',
      entityId: inc.id,
    });
  }

  // 3. Pending officer verification
  const pendingRepairs = await query(
    `SELECT rr.id, rr.incident_id, i.incident_code, i.title
     FROM repair_records rr
     JOIN incidents i ON i.id = rr.incident_id
     WHERE rr.verification_status = 'pending'`
  );
  for (const rep of pendingRepairs) {
    const key = `VERIFY:${rep.incident_code}`;
    activeKeys.add(key);
    await upsertReminder({
      key,
      type: 'PENDING_VERIFICATION',
      severity: 'medium',
      title: `Repair verification pending: ${rep.incident_code}`,
      detail: `${rep.title} submitted by field worker; awaiting Ward Officer verification.`,
      entityType: 'incident',
      entityId: rep.incident_id,
    });
  }

  // 4. Expired task deadlines
  const expiredTasks = await query(
    `SELECT ta.id, ta.incident_id, i.incident_code, mc.crew_code, ta.scheduled_for
     FROM task_assignments ta
     JOIN maintenance_crews mc ON mc.id = ta.crew_id
     LEFT JOIN incidents i ON i.id = ta.incident_id
     WHERE ta.status IN ('assigned', 'en_route', 'in_progress')
       AND ta.scheduled_for IS NOT NULL
       AND TIMESTAMPDIFF(HOUR, ta.scheduled_for, NOW()) > ?`,
    [config.reminders.taskDeadlineGraceHours]
  );
  for (const t of expiredTasks) {
    const key = `EXPIRED_TASK:${t.id}`;
    activeKeys.add(key);
    await upsertReminder({
      key,
      type: 'EXPIRED_TASK_DEADLINE',
      severity: 'high',
      title: `Task deadline exceeded: Assignment #${t.id} (${t.crew_code})`,
      detail: `Task for ${t.incident_code || 'Proactive Inspection'} scheduled at ${t.scheduled_for} has exceeded grace window.`,
      entityType: 'task_assignment',
      entityId: t.id,
    });
  }

  // 5. Repeated unresolved defects (deferral_count >= 2 or reopened)
  const repeated = await query(
    `SELECT id, incident_code, title, deferral_count, status
     FROM incidents
     WHERE status NOT IN ('verified_resolved', 'merged_duplicate')
       AND (deferral_count >= 2 OR status = 'reopened')`
  );
  for (const r of repeated) {
    const key = `REPEATED:${r.incident_code}`;
    activeKeys.add(key);
    await upsertReminder({
      key,
      type: 'REPEATED_DEFECT',
      severity: 'high',
      title: `Repeated unresolved / deferred defect: ${r.incident_code}`,
      detail: `${r.title} (Deferrals: ${r.deferral_count}, Status: ${r.status}).`,
      entityType: 'incident',
      entityId: r.id,
    });
  }

  // Resolve active reminders whose condition no longer holds
  const currentActive = await query(`SELECT id, reminder_key FROM reminders WHERE status = 'active'`);
  for (const row of currentActive) {
    if (!activeKeys.has(row.reminder_key)) {
      await query(`UPDATE reminders SET status = 'resolved' WHERE id = ?`, [row.id]);
    }
  }

  return query(
    `SELECT * FROM reminders WHERE status IN ('active', 'acknowledged')
     ORDER BY FIELD(severity, 'critical', 'high', 'medium', 'low'), updated_at DESC`
  );
}

module.exports = {
  evaluateAndPersistReminders,
};
