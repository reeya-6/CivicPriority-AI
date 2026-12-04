process.env.NODE_ENV = 'test';
process.env.USE_EMBEDDED_MYSQL = 'true';

const request = require('supertest');
const { query, closeDb } = require('../config/db');
const { seedDatabase } = require('../db/seed');
const { createApp } = require('../app');

let app;

beforeAll(async () => {
  await seedDatabase({ force: true });
  app = createApp();
}, 120000);

afterAll(async () => {
  await closeDb();
}, 30000);

describe('Phase 1: Database Seed, Authentication & Role-Based Access Control', () => {
  test('seeds fictional Karnataka ward, 30 assets, 5 crews, and 15 incidents cleanly', async () => {
    const wards = await query('SELECT code, is_fictional_demo FROM wards');
    expect(wards).toHaveLength(1);
    expect(wards[0].code).toBe('KA-BLR-W42');
    expect(wards[0].is_fictional_demo).toBe(1);

    const [{ assetCount }] = await query('SELECT COUNT(*) AS assetCount FROM infrastructure_assets');
    expect(assetCount).toBe(30);

    const [{ crewCount }] = await query('SELECT COUNT(*) AS crewCount FROM maintenance_crews');
    expect(crewCount).toBe(5);

    const [{ incCount }] = await query('SELECT COUNT(*) AS incCount FROM incidents');
    expect(incCount).toBe(15);

    // Mandatory zero-complaint overdue public building exists
    const [bldg] = await query(
      `SELECT a.asset_code, a.previous_condition, COUNT(i.id) AS linked_incidents
       FROM infrastructure_assets a
       LEFT JOIN incidents i ON i.asset_id = a.id
       WHERE a.asset_code = 'AST-PB-001'
       GROUP BY a.id`
    );
    expect(bldg.asset_code).toBe('AST-PB-001');
    expect(bldg.previous_condition).toBe('unknown');
    expect(Number(bldg.linked_incidents)).toBe(0);

    // Market pothole has 12 linked citizen reports
    const [marketInc] = await query(
      `SELECT i.report_count, COUNT(cr.id) AS actual_reports
       FROM incidents i
       JOIN citizen_reports cr ON cr.incident_id = i.id
       WHERE i.incident_code = 'INC-2026-001'
       GROUP BY i.id`
    );
    expect(marketInc.report_count).toBe(12);
    expect(Number(marketInc.actual_reports)).toBe(12);
  });

  test('citizen registration creates citizen role only and enforces CSRF on logout', async () => {
    const agent = request.agent(app);
    const csrfRes = await agent.get('/api/auth/csrf-token');
    expect(csrfRes.status).toBe(200);
    expect(csrfRes.body.csrfToken).toBeTruthy();

    const regRes = await agent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrfRes.body.csrfToken)
      .send({
        email: 'newcitizen@civicpriority.demo',
        password: 'StrongPassword@123',
        fullName: 'Priya Nair',
        role: 'ward_officer', // Attempt privilege escalation — must be ignored!
      });
    expect(regRes.status).toBe(201);
    expect(regRes.body.user.role).toBe('citizen');

    // Unauthorized access to officer endpoint must return 403
    const forbiddenOfficer = await agent.get('/api/officer/ping');
    expect(forbiddenOfficer.status).toBe(403);

    // Logout without CSRF token must fail with 403
    const badLogout = await agent.post('/api/auth/logout');
    expect(badLogout.status).toBe(403);

    // Logout with valid CSRF token succeeds
    const goodLogout = await agent
      .post('/api/auth/logout')
      .set('X-CSRF-Token', regRes.body.csrfToken);
    expect(goodLogout.status).toBe(200);
  });

  test('ward officer and field worker login enforce distinct RBAC boundaries', async () => {
    const officerAgent = request.agent(app);
    const loginOfficer = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    expect(loginOfficer.status).toBe(200);
    expect(loginOfficer.body.user.role).toBe('ward_officer');

    expect((await officerAgent.get('/api/officer/ping')).status).toBe(200);
    expect((await officerAgent.get('/api/worker/ping')).status).toBe(403);

    const workerAgent = request.agent(app);
    const loginWorker = await workerAgent
      .post('/api/auth/login')
      .send({ email: 'worker1@civicpriority.demo', password: 'DemoWorker@123' });
    expect(loginWorker.status).toBe(200);
    expect(loginWorker.body.user.role).toBe('field_worker');

    expect((await workerAgent.get('/api/worker/ping')).status).toBe(200);
    expect((await workerAgent.get('/api/officer/ping')).status).toBe(403);
  });
});
