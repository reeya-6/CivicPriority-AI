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

describe('Phase 8 Upgrades: Headers, Asset Registry, Reliability, Reminders, Model Health, Budget & Deduplication', () => {
  test('sets policy-compliant Referrer-Policy and exposes public map config without secrets', async () => {
    const res = await request(app).get('/api/config/public');
    expect(res.status).toBe(200);
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.body.mapProvider).toBeTruthy();
    expect(res.body).not.toHaveProperty('sessionSecret');
    expect(res.body).not.toHaveProperty('internalMlApiKey');
  });

  test('field worker can register newly discovered asset and officer CSV import validates & deduplicates', async () => {
    const workerAgent = request.agent(app);
    const wLogin = await workerAgent
      .post('/api/auth/login')
      .send({ email: 'worker1@civicpriority.demo', password: 'DemoWorker@123' });
    const wCsrf = wLogin.body.csrfToken;

    const createAsset = await workerAgent
      .post('/api/assets')
      .set('X-CSRF-Token', wCsrf)
      .send({
        category: 'drainage',
        name: 'Newly Discovered Cross Culvert 77',
        latitude: 12.9744,
        longitude: 77.6461,
        previousCondition: 'poor',
      });
    expect(createAsset.status).toBe(201);
    expect(createAsset.body.verificationStatus).toBe('pending_review');

    const officerAgent = request.agent(app);
    const oLogin = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const oCsrf = oLogin.body.csrfToken;

    const csvRes = await officerAgent
      .post('/api/assets/import-csv')
      .set('X-CSRF-Token', oCsrf)
      .send({
        csvText: [
          'asset_code,name,category,latitude,longitude,previous_condition',
          'AST-RD-888,Imported Sidewalk 888,roads,12.9752,77.6471,unknown',
          'AST-PB-001,Duplicate Building Code,public_buildings,12.9718,77.6458,unknown',
          'AST-BAD,Invalid Coords Row,roads,999,999,unknown',
        ].join('\n'),
      });
    expect(csvRes.status).toBe(200);
    expect(csvRes.body.imported).toContain('AST-RD-888');
    expect(csvRes.body.skippedDuplicates.some((d) => d.assetCode === 'AST-PB-001')).toBe(true);
    expect(csvRes.body.errors.length).toBe(1);
  });

  test('incident detail includes separate Data Reliability & Freshness assessment', async () => {
    const officerAgent = request.agent(app);
    await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });

    const [inc10] = await query("SELECT id FROM incidents WHERE incident_code = 'INC-2026-010'");
    const detail = await officerAgent.get(`/api/incidents/${inc10.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.reliability).toBeTruthy();
    expect(detail.body.reliability.reliabilityCategory).toBeTruthy();
  });

  test('prevents duplicate unresolved proactive inspection tasks for the same asset', async () => {
    const officerAgent = request.agent(app);
    const oLogin = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const oCsrf = oLogin.body.csrfToken;

    const [bldg] = await query("SELECT id FROM infrastructure_assets WHERE asset_code = 'AST-PB-001'");
    const first = await officerAgent
      .post('/api/proactive/schedule')
      .set('X-CSRF-Token', oCsrf)
      .send({ assetId: bldg.id, scheduledDate: '2026-12-08', crewId: 5 });
    expect(first.status).toBe(201);

    const dup = await officerAgent
      .post('/api/proactive/schedule')
      .set('X-CSRF-Token', oCsrf)
      .send({ assetId: bldg.id, scheduledDate: '2026-12-09', crewId: 5 });
    expect(dup.status).toBe(409);
  });

  test('persistent reminders survive evaluation without duplicates, and budget constraints defer lower priority tasks while escalating criticals', async () => {
    const officerAgent = request.agent(app);
    const oLogin = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const oCsrf = oLogin.body.csrfToken;

    const rem1 = await officerAgent.get('/api/reminders');
    expect(rem1.status).toBe(200);
    expect(rem1.body.reminders.length).toBeGreaterThan(0);

    const rem2 = await officerAgent
      .post('/api/reminders/evaluate')
      .set('X-CSRF-Token', oCsrf)
      .send({});
    expect(rem2.status).toBe(200);
    expect(rem2.body.count).toBe(rem1.body.reminders.length);

    // Budget cap of INR 10,000 cannot cover all unassigned tasks -> deferredTasks & escalation
    const sched = await officerAgent
      .post('/api/crews/schedule-recommendations')
      .set('X-CSRF-Token', oCsrf)
      .send({ budgetLimitInr: 10000 });
    expect(sched.status).toBe(200);
    expect(sched.body.totalEstimatedCostInr).toBeLessThanOrEqual(10000);
    expect(sched.body.deferredTasks.length).toBeGreaterThan(0);
  });

  test('Model Health, Run Model Test, Hypothetical Scenario, and offline clientDraftId deduplication work cleanly', async () => {
    const officerAgent = request.agent(app);
    const oLogin = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const oCsrf = oLogin.body.csrfToken;

    const mh = await officerAgent.get('/api/priority/model-health');
    expect(mh.status).toBe(200);
    expect(mh.body.realWorldValidationStatus).toBe('Real-world validation pending');

    const mt = await officerAgent
      .post('/api/priority/model-test')
      .set('X-CSRF-Token', oCsrf)
      .send({});
    expect(mt.status).toBe(200);
    expect(['Critical', 'High', 'Medium', 'Low']).toContain(mt.body.predictedClass);

    const hyp = await officerAgent
      .post('/api/priority/what-if/scenario')
      .set('X-CSRF-Token', oCsrf)
      .send({ scenarioType: 'heavy_rainfall' });
    expect(hyp.status).toBe(200);
    expect(hyp.body.hypotheticalWarning).toContain('HYPOTHETICAL');

    // Offline clientDraftId idempotency
    const citizenAgent = request.agent(app);
    const cLogin = await citizenAgent
      .post('/api/auth/login')
      .send({ email: 'citizen@civicpriority.demo', password: 'DemoCitizen@123' });
    const cCsrf = cLogin.body.csrfToken;

    const payload = {
      clientDraftId: 'draft-unique-test-991',
      category: 'roads',
      issueType: 'pothole',
      title: 'Offline Draft Sync Test Pothole',
      description: 'Synced from offline IndexedDB draft queue.',
      methodUsed: 'method_b_remote_pin',
      latitude: 12.976,
      longitude: 77.638,
    };
    const sub1 = await citizenAgent.post('/api/incidents').set('X-CSRF-Token', cCsrf).send(payload);
    expect(sub1.status).toBe(201);

    const sub2 = await citizenAgent.post('/api/incidents').set('X-CSRF-Token', cCsrf).send(payload);
    expect(sub2.status).toBe(200);
    expect(sub2.body.duplicateDraftDeduplicated).toBe(true);
    expect(sub2.body.incidentCode).toBe(sub1.body.incidentCode);
  });
});
