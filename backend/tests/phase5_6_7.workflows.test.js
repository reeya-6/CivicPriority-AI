process.env.NODE_ENV = 'test';
process.env.USE_EMBEDDED_MYSQL = 'true';

const request = require('supertest');
const { query, closeDb } = require('../config/db');
const { seedDatabase } = require('../db/seed');
const { createApp } = require('../app');
const { recomputeAllActiveIncidents } = require('../modules/priority/priorityEngine');

let app;

beforeAll(async () => {
  await seedDatabase({ force: true });
  await recomputeAllActiveIncidents({ forceOfflineMl: true });
  app = createApp();
}, 120000);

afterAll(async () => {
  await closeDb();
}, 30000);

describe('Phases 5–7: Silent Zones, DBSCAN, Field Worker, Crew, Audit & Nagrik Mitra', () => {
  test('Silent Zone Intelligence flags zero-complaint overdue public building AST-PB-001 and allows proactive scheduling', async () => {
    const officerAgent = request.agent(app);
    const login = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const csrf = login.body.csrfToken;

    const silentRes = await officerAgent.get('/api/proactive/silent-zones');
    expect(silentRes.status).toBe(200);
    const bldg = silentRes.body.mandatoryDemoBuilding;
    expect(bldg).toBeTruthy();
    expect(bldg.asset_code).toBe('AST-PB-001');
    expect(bldg.complaintCount).toBe(0);
    expect(bldg.daysOverdue).toBeGreaterThan(0);
    expect(bldg.advisoryMessage).toContain('Zero complaints does not establish good infrastructure condition');

    // Schedule proactive inspection despite 0 complaints
    const schedRes = await officerAgent
      .post('/api/proactive/schedule')
      .set('X-CSRF-Token', csrf)
      .send({
        assetId: bldg.id,
        scheduledDate: '2026-12-06',
        crewId: 5,
        instructions: 'Perform full accessibility and condition assessment.',
      });
    expect(schedRes.status).toBe(201);
    expect(schedRes.body.status).toBe('scheduled');
  });

  test('DBSCAN processes distinct verified/confirmed incidents rather than duplicate reports', async () => {
    const officerAgent = request.agent(app);
    const login = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const csrf = login.body.csrfToken;

    // Roads category has INC-2026-001 (12 reports = 1 distinct incident), INC-2026-013, INC-2026-014 in Zone A corridor
    const dbscanRes = await officerAgent
      .post('/api/spatial/dbscan')
      .set('X-CSRF-Token', csrf)
      .send({ categories: ['roads'], epsKm: 0.4, minSamples: 3 });

    expect(dbscanRes.status).toBe(200);
    expect(dbscanRes.body.sufficient_data).toBe(true);
    expect(dbscanRes.body.clusters).toHaveLength(1);
    // Cluster count is 3 distinct road incidents, NOT 12+ duplicate reports!
    expect(dbscanRes.body.clusters[0].incident_count).toBe(3);
  });

  test('duplicate merge preserves all underlying citizen reports', async () => {
    const officerAgent = request.agent(app);
    const login = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const csrf = login.body.csrfToken;

    const [p1] = await query("SELECT id, report_count FROM incidents WHERE incident_code = 'INC-2026-001'");
    const [p2] = await query("SELECT id, report_count FROM incidents WHERE incident_code = 'INC-2026-013'");

    const mergeRes = await officerAgent
      .post(`/api/incidents/${p1.id}/merge`)
      .set('X-CSRF-Token', csrf)
      .send({
        duplicateIncidentId: p2.id,
        justification: 'Confirmed adjacent segment of the same Market-100ft junction road defect.',
      });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.totalPreservedReports).toBe(p1.report_count + p2.report_count);

    const [{ preserved }] = await query(
      'SELECT COUNT(*) AS preserved FROM citizen_reports WHERE incident_id = ?',
      [p1.id]
    );
    expect(Number(preserved)).toBe(p1.report_count + p2.report_count);
  });

  test('officer override requires justification, repeated deferrals trigger alerts, and field worker cannot independently close incident', async () => {
    const officerAgent = request.agent(app);
    const offLogin = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const offCsrf = offLogin.body.csrfToken;

    const [inc6] = await query("SELECT id FROM incidents WHERE incident_code = 'INC-2026-006'");

    // Override without justification fails
    const badOverride = await officerAgent
      .post(`/api/audit/incidents/${inc6.id}/override`)
      .set('X-CSRF-Token', offCsrf)
      .send({ actionType: 'priority_override', newPriority: 'Critical', justification: 'ok' });
    expect(badOverride.status).toBe(400);

    // Valid override succeeds and logs audit
    const goodOverride = await officerAgent
      .post(`/api/audit/incidents/${inc6.id}/override`)
      .set('X-CSRF-Token', offCsrf)
      .send({
        actionType: 'priority_override',
        newPriority: 'Critical',
        justification: 'School exam week evening classes increase pedestrian safety urgency.',
      });
    expect(goodOverride.status).toBe(200);

    // Accountability alerts include INC-2026-008 repeated deferral
    const accRes = await officerAgent.get('/api/audit/accountability');
    expect(accRes.status).toBe(200);
    expect(accRes.body.alerts.some((a) => a.type === 'REPEATED_DEFERRAL')).toBe(true);

    // Assign INC-2026-006 to field worker2
    const assignRes = await officerAgent
      .post('/api/crews/assign')
      .set('X-CSRF-Token', offCsrf)
      .send({
        incidentId: inc6.id,
        crewId: 4,
        fieldWorkerUserId: 5,
        taskType: 'repair',
      });
    expect(assignRes.status).toBe(201);

    // Field worker submits repair -> incident moves to awaiting_verification, NOT verified_resolved
    const workerAgent = request.agent(app);
    const wLogin = await workerAgent
      .post('/api/auth/login')
      .send({ email: 'worker2@civicpriority.demo', password: 'DemoWorker@123' });
    const wCsrf = wLogin.body.csrfToken;

    const submitRepair = await workerAgent
      .post(`/api/worker/tasks/${assignRes.body.assignmentId}/submit-repair`)
      .set('X-CSRF-Token', wCsrf)
      .send({
        conditionNotes: 'Replaced corroded fuse carrier and tested pole earthing.',
        repairSummary: 'Streetlight SL-44 restored and illuminated.',
        verifiedLat: 12.9732,
        verifiedLng: 77.6432,
      });
    expect(submitRepair.status).toBe(201);
    expect(submitRepair.body.incidentStatus).toBe('awaiting_verification');

    // Field worker CANNOT call officer verify endpoint
    const workerCloseAttempt = await workerAgent
      .post(`/api/crews/repairs/${submitRepair.body.repairId}/verify`)
      .set('X-CSRF-Token', wCsrf)
      .send({ decision: 'approved', notes: 'Attempting self close' });
    expect(workerCloseAttempt.status).toBe(403);

    // Ward Officer verifies repair -> verified_resolved
    const officerApprove = await officerAgent
      .post(`/api/crews/repairs/${submitRepair.body.repairId}/verify`)
      .set('X-CSRF-Token', offCsrf)
      .send({ decision: 'approved', notes: 'Nighttime illumination check passed.' });
    expect(officerApprove.status).toBe(200);

    const [closedInc] = await query('SELECT status FROM incidents WHERE id = ?', [inc6.id]);
    expect(closedInc.status).toBe('verified_resolved');
  });

  test('Nagrik Mitra answers operational queries from real DB records', async () => {
    const officerAgent = request.agent(app);
    const login = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const csrf = login.body.csrfToken;

    const q1 = await officerAgent
      .post('/api/assistant/query')
      .set('X-CSRF-Token', csrf)
      .send({ question: 'Are any public buildings overdue for inspection?' });
    expect(q1.status).toBe(200);
    expect(q1.body.answer).toContain('AST-PB-001');
    expect(q1.body.assistantMode).toContain('deterministic');

    const q2 = await officerAgent
      .post('/api/assistant/query')
      .set('X-CSRF-Token', csrf)
      .send({ question: 'Why is this complaint ranked above another?' });
    expect(q2.status).toBe(200);
    expect(q2.body.answer).toContain('INC-2026-002');
    expect(q2.body.answer).toContain('INC-2026-001');
  });
});
