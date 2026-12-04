const express = require('express');
const { query, withTransaction } = require('../../config/db');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { analyzeSilentZones } = require('../proactive/silentZoneService');
const { computeGreedyCrewSchedule } = require('../crews/crewService');
const { logAudit } = require('./auditService');

const router = express.Router();

// Top KPI Bar (all real database counts)
router.get('/dashboard/summary', requireAuth, async (_req, res) => {
  try {
    const [{ totalActive }] = await query(
      `SELECT COUNT(*) AS totalActive FROM incidents WHERE status NOT IN ('verified_resolved', 'merged_duplicate')`
    );
    const [{ criticalCount }] = await query(
      `SELECT COUNT(*) AS criticalCount
       FROM incidents i
       JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       WHERE i.status NOT IN ('verified_resolved', 'merged_duplicate')
         AND pd.final_priority = 'Critical'`
    );
    const [{ availableCrews }] = await query(
      `SELECT COUNT(*) AS availableCrews FROM maintenance_crews WHERE status = 'available'`
    );
    const [{ pendingVerification }] = await query(
      `SELECT COUNT(*) AS pendingVerification FROM incidents WHERE status = 'awaiting_verification'`
    );
    const silent = await analyzeSilentZones();

    res.json({
      totalActiveIncidents: Number(totalActive),
      criticalIncidents: Number(criticalCount),
      overdueInspections: silent.overdueCount,
      availableCrews: Number(availableCrews),
      pendingRepairVerification: Number(pendingVerification),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load dashboard summary.' });
  }
});

// Ward Officer: override priority or defer recommendation (requires justification!)
router.post('/audit/incidents/:id/override', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const incidentId = Number(req.params.id);
    const actionType = String(req.body.actionType || 'priority_override');
    const newPriority = req.body.newPriority ? String(req.body.newPriority) : null;
    const justification = String(req.body.justification || '').trim();
    const deferralReason = req.body.deferralReason ? String(req.body.deferralReason).trim() : null;

    if (!['priority_override', 'deferral'].includes(actionType)) {
      return res.status(400).json({ error: 'Invalid actionType. Use priority_override or deferral.' });
    }
    if (justification.length < 8) {
      return res.status(400).json({ error: 'Justification (min 8 characters) is required for overrides and deferrals.' });
    }
    if (actionType === 'priority_override' && !['Critical', 'High', 'Medium', 'Low'].includes(newPriority)) {
      return res.status(400).json({ error: 'Valid newPriority (Critical/High/Medium/Low) is required.' });
    }
    if (actionType === 'deferral' && (!deferralReason || deferralReason.length < 5)) {
      return res.status(400).json({ error: 'Deferral reason is required when postponing an incident.' });
    }

    const result = await withTransaction(async (conn) => {
      const [incRows] = await conn.execute('SELECT * FROM incidents WHERE id = ?', [incidentId]);
      if (incRows.length === 0) {
        throw Object.assign(new Error('Incident not found.'), { status: 404 });
      }
      const [decRows] = await conn.execute(
        'SELECT * FROM priority_decisions WHERE incident_id = ? AND is_current = 1 LIMIT 1',
        [incidentId]
      );
      const prevPriority = decRows.length > 0 ? decRows[0].final_priority : 'Medium';

      await conn.execute(
        `INSERT INTO officer_overrides (
          incident_id, officer_user_id, action_type, previous_priority, new_priority, justification, deferral_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          incidentId,
          req.user.id,
          actionType,
          prevPriority,
          newPriority || prevPriority,
          justification,
          deferralReason,
        ]
      );

      if (actionType === 'priority_override' && decRows.length > 0) {
        await conn.execute('UPDATE priority_decisions SET final_priority = ? WHERE id = ?', [
          newPriority,
          decRows[0].id,
        ]);
      } else if (actionType === 'deferral') {
        await conn.execute('UPDATE incidents SET deferral_count = deferral_count + 1 WHERE id = ?', [
          incidentId,
        ]);
      }

      await logAudit({
        actorUserId: req.user.id,
        actorRole: req.user.role,
        actionType: actionType === 'priority_override' ? 'OFFICER_PRIORITY_OVERRIDE' : 'OFFICER_INCIDENT_DEFERRED',
        entityType: 'incident',
        entityId: incidentId,
        details: {
          previousPriority: prevPriority,
          newPriority: newPriority || prevPriority,
          justification,
          deferralReason,
        },
        ipAddress: req.ip,
        conn,
      });

      return {
        ok: true,
        incidentId,
        actionType,
        previousPriority: prevPriority,
        newPriority: newPriority || prevPriority,
      };
    });

    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Override failed.' });
  }
});

// Accountability & Fairness Dashboard Alerts
router.get('/audit/accountability', requireAuth, requireRole('ward_officer'), async (_req, res) => {
  try {
    const repeatedDeferrals = await query(
      `SELECT i.id, i.incident_code, i.title, i.category, i.deferral_count,
              pd.final_priority, pd.days_unresolved
       FROM incidents i
       LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       WHERE i.deferral_count >= 2 AND i.status NOT IN ('verified_resolved', 'merged_duplicate')`
    );

    const unverifiedRepairs = await query(
      `SELECT rr.id AS repair_id, rr.submitted_at, i.id AS incident_id, i.incident_code, i.title
       FROM repair_records rr
       JOIN incidents i ON i.id = rr.incident_id
       WHERE rr.verification_status = 'pending'`
    );

    const overrides = await query(
      `SELECT oo.*, i.incident_code, i.title, u.full_name AS officer_name
       FROM officer_overrides oo
       JOIN incidents i ON i.id = oo.incident_id
       JOIN users u ON u.id = oo.officer_user_id
       ORDER BY oo.created_at DESC
       LIMIT 30`
    );

    const essentialAwaiting = await query(
      `SELECT i.id, i.incident_code, i.title, i.status, pd.final_priority
       FROM incidents i
       LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       WHERE i.status IN ('reported', 'under_review', 'emergency_review')
         AND JSON_UNQUOTE(JSON_EXTRACT(i.observations_json, '$.essential_service_dependency')) IN ('critical', 'high')`
    );

    const silent = await analyzeSilentZones();
    const crewSchedule = await computeGreedyCrewSchedule();

    const alerts = [];
    for (const d of repeatedDeferrals) {
      alerts.push({
        type: 'REPEATED_DEFERRAL',
        severity: 'high',
        title: `${d.incident_code} deferred ${d.deferral_count} times`,
        detail: `${d.title} (Priority: ${d.final_priority || 'Pending'}). Administrative review recommended.`,
        entityType: 'incident',
        entityId: d.id,
      });
    }
    if (silent.overdueCount > 0) {
      alerts.push({
        type: 'OVERDUE_INSPECTIONS',
        severity: 'medium',
        title: `${silent.overdueCount} infrastructure assets overdue for inspection`,
        detail: `Includes ${silent.zeroComplaintOverdueCount} zero-complaint overdue asset(s) requiring proactive condition assessment.`,
        entityType: 'silent_zone',
        entityId: silent.mandatoryDemoBuilding ? silent.mandatoryDemoBuilding.id : null,
      });
    }
    for (const r of unverifiedRepairs) {
      alerts.push({
        type: 'UNVERIFIED_REPAIR_COMPLETION',
        severity: 'medium',
        title: `${r.incident_code} awaiting officer verification`,
        detail: `${r.title} repair submitted by field worker; cannot close without officer approval.`,
        entityType: 'incident',
        entityId: r.incident_id,
      });
    }
    for (const o of overrides.filter((x) => x.action_type === 'priority_override')) {
      alerts.push({
        type: 'PRIORITY_OVERRIDE_LOGGED',
        severity: 'info',
        title: `${o.incident_code} overridden (${o.previous_priority} -> ${o.new_priority})`,
        detail: `Justification: ${o.justification}`,
        entityType: 'incident',
        entityId: o.incident_id,
      });
    }
    for (const e of essentialAwaiting) {
      alerts.push({
        type: 'ESSENTIAL_INFRASTRUCTURE_AWAITING_REVIEW',
        severity: 'high',
        title: `Essential facility ${e.incident_code} awaiting action`,
        detail: `${e.title} (Status: ${e.status}, Priority: ${e.final_priority || 'Pending'}).`,
        entityType: 'incident',
        entityId: e.id,
      });
    }
    for (const esc of crewSchedule.escalations) {
      alerts.push({
        type: 'RESOURCE_UNAVAILABLE',
        severity: esc.isEmergency ? 'critical' : 'medium',
        title: `Crew/budget shortage for ${esc.incidentCode}`,
        detail: esc.reason,
        entityType: 'incident',
        entityId: esc.incidentId,
      });
    }

    res.json({
      notice:
        'Accountability alerts highlight administrative review needs and resource gaps; they do not constitute proof of wrongdoing.',
      alerts,
      overrides,
      repeatedDeferrals,
      unverifiedRepairs,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to compute accountability alerts.' });
  }
});

// Read-only immutable audit trail (no update or delete endpoints exist)
router.get('/audit/logs', requireAuth, requireRole('ward_officer'), async (_req, res) => {
  try {
    const logs = await query(
      `SELECT al.id, al.actor_user_id, al.actor_role, u.full_name AS actor_name,
              al.action_type, al.entity_type, al.entity_id, al.details_json, al.created_at
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.actor_user_id
       ORDER BY al.created_at DESC, al.id DESC
       LIMIT 100`
    );
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load audit logs.' });
  }
});

module.exports = router;
