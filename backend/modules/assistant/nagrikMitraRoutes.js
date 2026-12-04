const express = require('express');
const { query } = require('../../config/db');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { analyzeSilentZones } = require('../proactive/silentZoneService');
const { computeDbscanHotspots } = require('../spatial/spatialService');
const { computeGreedyCrewSchedule } = require('../crews/crewService');

const router = express.Router();

const PRESET_QUESTIONS = [
  'Which issues need immediate attention?',
  'Which areas have not been inspected recently?',
  'Why is this complaint ranked above another?',
  'Are any public buildings overdue for inspection?',
  'Which incidents have been repeatedly deferred?',
  'Which repair tasks are awaiting verification?',
  'Which infrastructure problems affect accessibility?',
  'Which incidents can be inspected during the same crew visit?',
  'Which crew is available?',
  'Which tasks are delayed?',
  'Why was an officer priority decision overridden?',
  'What can be completed within the available budget?',
];

router.get('/presets', requireAuth, requireRole('ward_officer'), (_req, res) => {
  res.json({
    assistantIdentity:
      'Nagrik Mitra — Deterministic, data-grounded civic decision assistant (rule-based query engine over live MySQL records, priority decisions, and safety rules; not a generative LLM).',
    presets: PRESET_QUESTIONS,
  });
});

router.post('/query', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const rawQ = String(req.body.question || '').trim();
    const q = rawQ.toLowerCase();
    if (!q) {
      return res.status(400).json({ error: 'Question is required.' });
    }

    const assistantLabel =
      'Data-grounded deterministic decision assistant (live database + safety rules)';
    const links = [];
    let answer = '';
    let data = null;

    if (q.includes('immediate') || q.includes('emergency') || q.includes('critical')) {
      const rows = await query(
        `SELECT i.id, i.incident_code, i.title, i.category, i.workflow_queue,
                pd.final_priority, pd.recommended_action, pd.safety_rules_triggered_json
         FROM incidents i
         JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
         WHERE i.status NOT IN ('verified_resolved', 'merged_duplicate')
           AND (i.workflow_queue = 'emergency_review' OR pd.final_priority = 'Critical')
         ORDER BY pd.rank_score DESC`
      );
      answer =
        rows.length > 0
          ? `${rows.length} active incident(s) require immediate or Critical attention: ${rows
              .map((r) => `${r.incident_code} (${r.title})`)
              .join('; ')}.`
          : 'No active incidents are currently flagged in Emergency Review or Critical priority.';
      rows.forEach((r) =>
        links.push({ type: 'incident', id: r.id, code: r.incident_code, label: r.title })
      );
      data = rows;
    } else if (q.includes('public building') && q.includes('overdue')) {
      const silent = await analyzeSilentZones();
      const bldgs = silent.overdueAssets.filter((a) => a.category === 'public_buildings');
      answer =
        bldgs.length > 0
          ? `${bldgs.length} public building(s) are overdue for inspection: ${bldgs
              .map(
                (b) =>
                  `${b.asset_code} (${b.name}, ${b.daysOverdue} days overdue, ${b.complaintCount} citizen complaints)`
              )
              .join('; ')}. Note: Zero complaints does not establish good condition; a condition assessment is recommended.`
          : 'No public buildings are currently overdue for scheduled inspection.';
      bldgs.forEach((b) =>
        links.push({ type: 'asset', id: b.id, code: b.asset_code, label: b.name })
      );
      data = bldgs;
    } else if (q.includes('not been inspected') || q.includes('silent') || q.includes('area')) {
      const silent = await analyzeSilentZones();
      const silentZones = silent.zones.filter((z) => z.isSilentZone || z.overdueCount > 0);
      answer =
        `Inspection coverage analysis across ${silent.zones.length} demonstration zones: ` +
        silentZones
          .map(
            (z) =>
              `${z.zoneName} (${z.overdueCount}/${z.totalAssets} overdue, avg completeness ${z.avgDataCompletenessPct}%, ${z.zeroComplaintOverdueCount} zero-complaint overdue assets)`
          )
          .join('; ') +
        '.';
      silent.overdueAssets.slice(0, 5).forEach((a) =>
        links.push({ type: 'asset', id: a.id, code: a.asset_code, label: a.name })
      );
      data = silentZones;
    } else if (q.includes('ranked above') || q.includes('why is') || q.includes('compare')) {
      const rows = await query(
        `SELECT i.id, i.incident_code, i.title, i.report_count,
                pd.final_priority, pd.rank_score, pd.days_unresolved, pd.safety_rules_triggered_json
         FROM incidents i
         JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
         WHERE i.incident_code IN ('INC-2026-001', 'INC-2026-002')
         ORDER BY pd.rank_score DESC`
      );
      if (rows.length === 2) {
        const [top, second] = rows;
        answer = `${top.incident_code} (${top.title}, ${top.report_count} report(s), Priority=${top.final_priority}, RankScore=${top.rank_score}) outranks ${second.incident_code} (${second.title}, ${second.report_count} report(s), Priority=${second.final_priority}, RankScore=${second.rank_score}) because CivicPriority AI prioritizes safety rules, essential service dependency, and step-free accessibility impact—citizen complaint count never inflates priority.`;
        rows.forEach((r) =>
          links.push({ type: 'incident', id: r.id, code: r.incident_code, label: r.title })
        );
      } else {
        answer = 'Comparison incidents not scored yet. Run priority evaluation to compare live rankings.';
      }
      data = rows;
    } else if (q.includes('deferred') || q.includes('postponed')) {
      const rows = await query(
        `SELECT i.id, i.incident_code, i.title, i.deferral_count, pd.final_priority
         FROM incidents i
         LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
         WHERE i.deferral_count > 0 AND i.status NOT IN ('verified_resolved', 'merged_duplicate')
         ORDER BY i.deferral_count DESC`
      );
      answer =
        rows.length > 0
          ? `${rows.length} active incident(s) have deferral records: ${rows
              .map((r) => `${r.incident_code} (deferred ${r.deferral_count}x, Priority=${r.final_priority || 'Pending'})`)
              .join('; ')}.`
          : 'No active incidents have recorded deferrals.';
      rows.forEach((r) =>
        links.push({ type: 'incident', id: r.id, code: r.incident_code, label: r.title })
      );
      data = rows;
    } else if (q.includes('awaiting verification') || q.includes('repair task')) {
      const rows = await query(
        `SELECT i.id, i.incident_code, i.title, rr.submitted_at, u.full_name AS worker_name
         FROM repair_records rr
         JOIN incidents i ON i.id = rr.incident_id
         JOIN users u ON u.id = rr.field_worker_user_id
         WHERE rr.verification_status = 'pending'`
      );
      answer =
        rows.length > 0
          ? `${rows.length} repair task(s) are awaiting Ward Officer verification: ${rows
              .map((r) => `${r.incident_code} (${r.title}, submitted by ${r.worker_name})`)
              .join('; ')}.`
          : 'No completed repair tasks are currently awaiting verification.';
      rows.forEach((r) =>
        links.push({ type: 'incident', id: r.id, code: r.incident_code, label: r.title })
      );
      data = rows;
    } else if (q.includes('accessibility') || q.includes('step-free') || q.includes('disabled') || q.includes('elderly')) {
      const rows = await query(
        `SELECT i.id, i.incident_code, i.title, pd.final_priority,
                JSON_UNQUOTE(JSON_EXTRACT(i.observations_json, '$.accessibility_obstruction')) AS acc_obs,
                JSON_UNQUOTE(JSON_EXTRACT(i.observations_json, '$.usable_alternative_access')) AS alt_acc
         FROM incidents i
         LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
         WHERE i.status NOT IN ('verified_resolved', 'merged_duplicate')
           AND JSON_UNQUOTE(JSON_EXTRACT(i.observations_json, '$.accessibility_obstruction')) IN ('moderate', 'severe')`
      );
      answer =
        rows.length > 0
          ? `${rows.length} active incident(s) have moderate or severe accessibility impact: ${rows
              .map((r) => `${r.incident_code} (${r.title}; obstruction=${r.acc_obs}, altAccess=${r.alt_acc || 'unknown'})`)
              .join('; ')}.`
          : 'No active incidents currently report moderate or severe accessibility obstructions.';
      rows.forEach((r) =>
        links.push({ type: 'incident', id: r.id, code: r.incident_code, label: r.title })
      );
      data = rows;
    } else if (q.includes('same crew') || q.includes('grouped') || q.includes('cluster') || q.includes('visit')) {
      const hotspots = await computeDbscanHotspots({ epsKm: 0.4, minSamples: 3 });
      const sched = await computeGreedyCrewSchedule();
      const grouped = sched.recommendations.filter((r) => r.groupedWithNearbyTasks.length > 0);
      answer =
        `DBSCAN detected ${hotspots.clusters ? hotspots.clusters.length : 0} spatial cluster(s) of distinct incidents. ` +
        (hotspots.clusters && hotspots.clusters.length > 0
          ? hotspots.clusters
              .map((c) => `Cluster #${c.cluster_id} (${c.incident_codes.join(', ')})`)
              .join('; ')
          : '') +
        (grouped.length > 0
          ? ` Greedy scheduler also grouped nearby non-emergency tasks: ${grouped
              .map((g) => `${g.incidentCode} with ${g.groupedWithNearbyTasks.join(', ')}`)
              .join('; ')}.`
          : '');
      data = { clusters: hotspots.clusters || [], groupedRecommendations: grouped };
    } else if (q.includes('overridden') || q.includes('override')) {
      const rows = await query(
        `SELECT oo.id, oo.incident_id, i.incident_code, i.title, oo.previous_priority, oo.new_priority, oo.justification, oo.created_at
         FROM officer_overrides oo
         JOIN incidents i ON i.id = oo.incident_id
         ORDER BY oo.created_at DESC
         LIMIT 10`
      );
      answer =
        rows.length > 0
          ? `${rows.length} officer override/deferral record(s) found: ${rows
              .map((r) => `${r.incident_code} (${r.previous_priority} -> ${r.new_priority}: "${r.justification}")`)
              .join('; ')}.`
          : 'No officer priority overrides or deferrals have been recorded.';
      rows.forEach((r) => links.push({ type: 'incident', id: r.incident_id, code: r.incident_code, label: r.title }));
      data = rows;
    } else if (q.includes('budget') || q.includes('completed within')) {
      const sched = await computeGreedyCrewSchedule({});
      answer =
        `Within current crew hours & demonstration budget estimates, ${sched.selectedTasks.length} task(s) can be scheduled (total estimated cost INR ${sched.totalEstimatedCostInr.toLocaleString('en-IN')}; remaining crew budget INR ${sched.remainingBudgetInr.toLocaleString('en-IN')}). ` +
        (sched.deferredTasks.length > 0
          ? `${sched.deferredTasks.length} task(s) require escalation/deferral due to crew capacity or budget limits.`
          : 'No unassigned tasks were deferred.');
      sched.selectedTasks.slice(0, 5).forEach((s) => links.push({ type: 'incident', id: s.incidentId, code: s.incidentCode, label: s.title }));
      data = sched;
    } else if (q.includes('delayed') || q.includes('expired')) {
      const rows = await query(
        `SELECT i.id, i.incident_code, i.title, pd.days_unresolved, pd.final_priority
         FROM incidents i
         LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
         WHERE i.status NOT IN ('verified_resolved', 'merged_duplicate')
           AND COALESCE(pd.days_unresolved, 0) >= 7
         ORDER BY pd.days_unresolved DESC`
      );
      answer =
        rows.length > 0
          ? `${rows.length} active incident(s) have been unresolved for 7+ days: ${rows
              .map((r) => `${r.incident_code} (${r.days_unresolved}d, ${r.final_priority || 'Pending'})`)
              .join('; ')}.`
          : 'No active incidents have exceeded 7 days unresolved.';
      rows.forEach((r) => links.push({ type: 'incident', id: r.id, code: r.incident_code, label: r.title }));
      data = rows;
    } else if (q.includes('which crew') || q.includes('crew is available')) {
      const crews = await query(`SELECT crew_code, name, specialty_category, status, max_daily_hours FROM maintenance_crews ORDER BY id`);
      const avail = crews.filter((c) => c.status === 'available');
      answer = `${avail.length} of ${crews.length} maintenance crews are currently available: ${avail
        .map((c) => `${c.crew_code} (${c.specialty_category}, ${c.max_daily_hours}h)`)
        .join('; ')}.`;
      data = crews;
    } else if (q.includes('no available') || q.includes('crew') || q.includes('shortage')) {
      const sched = await computeGreedyCrewSchedule();
      answer =
        sched.escalations.length > 0
          ? `${sched.escalations.length} unassigned incident(s) lack an available matching crew or budget: ${sched.escalations
              .map((e) => `${e.incidentCode} (${e.finalPriority} — ${e.reason})`)
              .join('; ')}.`
          : 'All unassigned active incidents currently match an available crew within daily hours and budget.';
      sched.escalations.forEach((e) =>
        links.push({ type: 'incident', id: e.incidentId, code: e.incidentCode, label: e.title })
      );
      data = sched.escalations;
    } else {
      answer =
        'I can answer data-grounded operational questions about: immediate emergency issues, silent/uninspected zones, ranking comparisons, overdue public buildings, repeated deferrals, repairs awaiting verification, accessibility barriers, grouped crew visits, and crew shortages.';
    }

    res.json({
      question: rawQ,
      assistantMode: assistantLabel,
      answer,
      links,
      data,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Nagrik Mitra query failed.' });
  }
});

module.exports = router;
