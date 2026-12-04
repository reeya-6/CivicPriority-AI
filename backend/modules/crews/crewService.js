const { query, withTransaction } = require('../../config/db');
const { haversineDistanceKm } = require('../../utils/geo');
const { logAudit } = require('../audit/auditService');

async function computeGreedyCrewSchedule({
  budgetLimitInr = null,
  hoursMultiplier = 1.0,
  unavailableCrewCodes = [],
} = {}) {
  const crews = await query('SELECT * FROM maintenance_crews ORDER BY id ASC');
  const unassignedIncidents = await query(
    `SELECT i.id, i.incident_code, i.category, i.issue_type, i.title, i.status, i.workflow_queue,
            l.latitude, l.longitude,
            COALESCE(pd.final_priority, 'Medium') AS final_priority,
            COALESCE(pd.rank_score, 1000) AS rank_score,
            COALESCE(pd.days_unresolved, 0) AS days_unresolved
     FROM incidents i
     LEFT JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
     LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
     LEFT JOIN task_assignments ta ON ta.incident_id = i.id AND ta.status NOT IN ('verified', 'rejected_rework')
     WHERE i.status NOT IN ('verified_resolved', 'merged_duplicate', 'awaiting_verification')
       AND ta.id IS NULL
     ORDER BY
       CASE WHEN i.workflow_queue = 'emergency_review' THEN 0 ELSE 1 END ASC,
       COALESCE(pd.rank_score, 0) DESC`
  );

  // Track mutable remaining hours & budget in-memory for scheduling simulation
  const unavailableSet = new Set(unavailableCrewCodes || []);
  let globalRemainingBudget =
    budgetLimitInr !== null && Number.isFinite(Number(budgetLimitInr))
      ? Number(budgetLimitInr)
      : null;

  const crewState = crews.map((c) => {
    const effectiveAvailable = c.status === 'available' && !unavailableSet.has(c.crew_code);
    return {
      ...c,
      effectiveStatus: effectiveAvailable ? 'available' : unavailableSet.has(c.crew_code) ? 'off_duty' : c.status,
      remainingHours: effectiveAvailable ? Number(c.max_daily_hours) * hoursMultiplier : 0,
      remainingBudget: Number(c.available_budget_inr),
      assignedBatch: [],
    };
  });

  const recommendations = [];
  const escalations = [];

  for (const inc of unassignedIncidents) {
    const isEmergency = inc.workflow_queue === 'emergency_review' || inc.final_priority === 'Critical';
    const estHours = isEmergency ? 3.5 : inc.final_priority === 'High' ? 3.0 : 2.0;
    const estCost = inc.category === 'roads' ? 9500 : inc.category === 'water_networks' ? 12000 : 6500;

    // Filter eligible available crews matching category or general, with enough hours & budget
    const eligible = crewState.filter(
      (c) =>
        c.effectiveStatus === 'available' &&
        (c.specialty_category === inc.category || c.specialty_category === 'general') &&
        c.remainingHours >= estHours &&
        c.remainingBudget >= estCost &&
        (globalRemainingBudget === null || globalRemainingBudget >= estCost)
    );

    if (eligible.length === 0) {
      escalations.push({
        incidentId: inc.id,
        incidentCode: inc.incident_code,
        title: inc.title,
        category: inc.category,
        finalPriority: inc.final_priority,
        isEmergency,
        estimatedCostInr: estCost,
        estimatedHours: estHours,
        reason:
          globalRemainingBudget !== null && globalRemainingBudget < estCost
            ? `Configured ward budget remaining (INR ${globalRemainingBudget}) is below estimated cost (INR ${estCost}).`
            : `No available ${inc.category} crew with sufficient daily capacity (${estHours}h) and budget (INR ${estCost}).`,
        recommendedEscalation: isEmergency
          ? 'Immediate inter-ward emergency crew mobilization or emergency fund release required (priority NOT lowered).'
          : 'Deferred due to capacity/budget constraints; keep visible in queue.',
      });
      continue;
    }

    // Score crew: emergency prioritizes speed/availability (no delay to bundle travel!),
    // non-emergency prefers grouping with already-assigned nearby tasks (<= 0.6 km).
    eligible.sort((a, b) => {
      const distA =
        inc.latitude != null && inc.longitude != null
          ? haversineDistanceKm(Number(inc.latitude), Number(inc.longitude), Number(a.current_lat), Number(a.current_lng)) || 1
          : 1;
      const distB =
        inc.latitude != null && inc.longitude != null
          ? haversineDistanceKm(Number(inc.latitude), Number(inc.longitude), Number(b.current_lat), Number(b.current_lng)) || 1
          : 1;

      if (isEmergency) {
        return distA - distB;
      }
      const nearBatchA = a.assignedBatch.some(
        (prev) =>
          prev.latitude != null &&
          inc.latitude != null &&
          haversineDistanceKm(Number(prev.latitude), Number(prev.longitude), Number(inc.latitude), Number(inc.longitude)) <= 0.6
      )
        ? -2.0
        : 0;
      const nearBatchB = b.assignedBatch.some(
        (prev) =>
          prev.latitude != null &&
          inc.latitude != null &&
          haversineDistanceKm(Number(prev.latitude), Number(prev.longitude), Number(inc.latitude), Number(inc.longitude)) <= 0.6
      )
        ? -2.0
        : 0;
      return distA + nearBatchA - (distB + nearBatchB);
    });

    const chosen = eligible[0];
    const distKm =
      inc.latitude != null && inc.longitude != null
        ? haversineDistanceKm(
            Number(inc.latitude),
            Number(inc.longitude),
            Number(chosen.current_lat),
            Number(chosen.current_lng)
          )
        : null;

    const groupedWith = !isEmergency
      ? chosen.assignedBatch
          .filter(
            (p) =>
              p.latitude != null &&
              inc.latitude != null &&
              haversineDistanceKm(Number(p.latitude), Number(p.longitude), Number(inc.latitude), Number(inc.longitude)) <= 0.6
          )
          .map((p) => p.incidentCode)
      : [];

    chosen.remainingHours -= estHours;
    chosen.remainingBudget -= estCost;
    if (globalRemainingBudget !== null) {
      globalRemainingBudget -= estCost;
    }
    chosen.assignedBatch.push({
      incidentCode: inc.incident_code,
      latitude: inc.latitude,
      longitude: inc.longitude,
    });

    recommendations.push({
      incidentId: inc.id,
      incidentCode: inc.incident_code,
      title: inc.title,
      category: inc.category,
      finalPriority: inc.final_priority,
      isEmergency,
      crewId: chosen.id,
      crewCode: chosen.crew_code,
      crewName: chosen.name,
      distanceKm: distKm !== null ? Number(distKm.toFixed(2)) : null,
      estimatedHours: estHours,
      estimatedCostInr: estCost,
      groupedWithNearbyTasks: groupedWith,
      schedulingNote: isEmergency
        ? 'Emergency scheduled first without travel-batching delay.'
        : groupedWith.length > 0
          ? `Grouped with nearby task(s): ${groupedWith.join(', ')} (Haversine proximity only; no live traffic routing claimed).`
          : 'Assigned by greedy priority & Haversine proximity (no live traffic routing claimed).',
    });
  }

  const totalEstimatedCostInr = recommendations.reduce((s, r) => s + r.estimatedCostInr, 0);
  const totalCrewBudgetInr = crewState.reduce((s, c) => s + c.remainingBudget, 0);
  const totalRemainingHours = Number(crewState.reduce((s, c) => s + c.remainingHours, 0).toFixed(1));
  const unaddressedCriticalCount = escalations.filter((e) => e.isEmergency || e.finalPriority === 'Critical').length;

  return {
    disclaimer:
      'Greedy resource allocation uses priority, crew availability, skill match, and straight-line Haversine distance. Costs are configurable demonstration estimates, and no live traffic routing is claimed.',
    recommendations,
    escalations,
    selectedTasks: recommendations,
    deferredTasks: escalations,
    totalEstimatedCostInr,
    remainingBudgetInr: globalRemainingBudget !== null ? globalRemainingBudget : totalCrewBudgetInr,
    remainingHours: totalRemainingHours,
    unaddressedCriticalCount,
    crewsSummary: crewState.map((c) => ({
      id: c.id,
      crewCode: c.crew_code,
      name: c.name,
      specialty: c.specialty_category,
      status: c.effectiveStatus,
      remainingHours: Number(c.remainingHours.toFixed(1)),
      remainingBudgetInr: c.remainingBudget,
    })),
  };
}

async function assignTaskToCrew({
  incidentId = null,
  recommendationId = null,
  crewId,
  fieldWorkerUserId = null,
  taskType = 'repair',
  inspectionInstructions = '',
  estimatedDurationHours = 2.5,
  estimatedCostInr = 6500,
  scheduledFor = null,
  allowConcurrentOverride = false,
  officerUser,
  ipAddress = null,
}) {
  return withTransaction(async (conn) => {
    const [crewRows] = await conn.execute('SELECT * FROM maintenance_crews WHERE id = ?', [crewId]);
    if (crewRows.length === 0) {
      throw Object.assign(new Error('Maintenance crew not found.'), { status: 404 });
    }
    const crew = crewRows[0];
    if (crew.status === 'off_duty') {
      throw Object.assign(new Error(`Crew ${crew.crew_code} is currently off duty.`), { status: 400 });
    }
    // Prevent simultaneous incompatible active assignments unless explicitly overridden
    if (!allowConcurrentOverride) {
      const [activeCrewTasks] = await conn.execute(
        `SELECT id, incident_id FROM task_assignments
         WHERE crew_id = ? AND status IN ('in_progress', 'en_route')
         LIMIT 1`,
        [crewId]
      );
      if (activeCrewTasks.length > 0) {
        throw Object.assign(
          new Error(`Crew ${crew.crew_code} is already actively deployed on assignment #${activeCrewTasks[0].id}. Select another crew or mark previous task complete.`),
          { status: 409 }
        );
      }
    }

    const workerId = fieldWorkerUserId || crew.lead_worker_user_id;
    const sched = scheduledFor || new Date().toISOString().slice(0, 19).replace('T', ' ');

    const [res] = await conn.execute(
      `INSERT INTO task_assignments (
        incident_id, recommendation_id, crew_id, assigned_by_user_id, field_worker_user_id,
        task_type, status, inspection_instructions, estimated_duration_hours, estimated_cost_inr, scheduled_for
      ) VALUES (?, ?, ?, ?, ?, ?, 'assigned', ?, ?, ?, ?)`,
      [
        incidentId,
        recommendationId,
        crewId,
        officerUser.id,
        workerId,
        taskType,
        inspectionInstructions || 'Inspect site, verify exact location, capture before & after evidence, submit for officer approval.',
        estimatedDurationHours,
        estimatedCostInr,
        sched,
      ]
    );

    if (incidentId) {
      await conn.execute(`UPDATE incidents SET status = 'assigned' WHERE id = ? AND status NOT IN ('verified_resolved', 'merged_duplicate')`, [
        incidentId,
      ]);
    }

    await logAudit({
      actorUserId: officerUser.id,
      actorRole: officerUser.role,
      actionType: 'TASK_ASSIGNED',
      entityType: incidentId ? 'incident' : 'inspection_recommendation',
      entityId: incidentId || recommendationId,
      details: {
        assignmentId: res.insertId,
        crewCode: crew.crew_code,
        workerId,
        taskType,
        estimatedCostInr,
      },
      ipAddress,
      conn,
    });

    return {
      assignmentId: res.insertId,
      incidentId,
      crewId,
      crewCode: crew.crew_code,
      fieldWorkerUserId: workerId,
      status: 'assigned',
    };
  });
}

module.exports = {
  computeGreedyCrewSchedule,
  assignTaskToCrew,
};
