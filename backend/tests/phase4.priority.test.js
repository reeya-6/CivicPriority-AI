process.env.NODE_ENV = 'test';
process.env.USE_EMBEDDED_MYSQL = 'true';

const request = require('supertest');
const { query, closeDb } = require('../config/db');
const { seedDatabase } = require('../db/seed');
const { createApp } = require('../app');
const { evaluateIncidentPriority, recomputeAllActiveIncidents } = require('../modules/priority/priorityEngine');

let app;

beforeAll(async () => {
  await seedDatabase({ force: true });
  await recomputeAllActiveIncidents({ forceOfflineMl: true });
  app = createApp();
}, 120000);

afterAll(async () => {
  await closeDb();
}, 30000);

describe('Phase 4: Hybrid Safety Rules, Fallback Mode & What-If Simulator', () => {
  test('one serious clinic complaint outranks 12-report market pothole, and emergencies override ML', async () => {
    const officerAgent = request.agent(app);
    await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });

    const queueRes = await officerAgent.get('/api/priority/queue');
    expect(queueRes.status).toBe(200);

    const allActive = [
      ...queueRes.body.emergencyReview,
      ...queueRes.body.incidentRepair,
      ...queueRes.body.manualReview,
    ];

    const marketPothole = allActive.find((i) => i.incident_code === 'INC-2026-001');
    const floodedClinic = allActive.find((i) => i.incident_code === 'INC-2026-002');
    const exposedWires = allActive.find((i) => i.incident_code === 'INC-2026-004');
    const missingDrain = allActive.find((i) => i.incident_code === 'INC-2026-003');

    expect(marketPothole.report_count).toBe(12);
    expect(floodedClinic.report_count).toBe(1);
    expect(floodedClinic.final_priority).toBe('Critical');
    expect(Number(floodedClinic.rank_score)).toBeGreaterThan(Number(marketPothole.rank_score));

    // Exposed live wires even when unverified must enter emergency_review as Critical
    expect(exposedWires.evidence_status).toBe('unverified');
    expect(exposedWires.final_priority).toBe('Critical');
    expect(exposedWires.workflow_queue).toBe('emergency_review');
    expect(missingDrain.final_priority).toBe('Critical');
  });

  test('missing data does not automatically mean low risk, and fallback mode is visibly labelled', async () => {
    const [inc] = await query("SELECT * FROM incidents WHERE incident_code = 'INC-2026-004'");
    const decision = await evaluateIncidentPriority(inc, {
      observationsOverride: {
        damage_severity: 'unknown',
        observed_functional_condition: 'unknown',
        pedestrian_exposure: 'unknown',
        vehicle_exposure: 'unknown',
        electrical_hazards: 'none_observed',
        safety_risk: 'unknown',
      },
      persist: false,
      forceOfflineMl: true,
    });
    expect(decision.isFallbackMode).toBe(true);
    expect(decision.fallbackReason).toBeTruthy();
    expect(decision.finalPriority).not.toBe('Low');
    expect(decision.missingDataWarnings.length).toBeGreaterThanOrEqual(3);
  });

  test('what-if simulator recalculates genuinely, rejects stair-only accessibility, and never mutates DB', async () => {
    const officerAgent = request.agent(app);
    const login = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const csrf = login.body.csrfToken;

    const [beforeRow] = await query(
      "SELECT observations_json FROM incidents WHERE incident_code = 'INC-2026-002'"
    );

    // 1. Stair-only alternative must NOT satisfy step-free accessibility requirements
    const stairRes = await officerAgent
      .post('/api/priority/what-if')
      .set('X-CSRF-Token', csrf)
      .send({
        incidentACode: 'INC-2026-001',
        incidentBCode: 'INC-2026-002',
        conditionKey: 'alternative_entrance_stairs',
        forceOfflineMl: true,
      });
    expect(stairRes.status).toBe(200);
    expect(stairRes.body.mutatedDatabase).toBe(false);
    expect(
      stairRes.body.incidentBSimulated.safetyRulesTriggered.some(
        (r) => r.code === 'STAIR_ONLY_NOT_ACCESSIBLE'
      )
    ).toBe(true);
    expect(stairRes.body.incidentBSimulated.finalPriority).toBe('Critical');

    // 2. Verified accessible entrance reduces access urgency
    const accRes = await officerAgent
      .post('/api/priority/what-if')
      .set('X-CSRF-Token', csrf)
      .send({
        incidentACode: 'INC-2026-001',
        incidentBCode: 'INC-2026-002',
        conditionKey: 'accessible_alternative_confirmed_open',
        forceOfflineMl: true,
      });
    expect(accRes.status).toBe(200);
    expect(accRes.body.mutatedDatabase).toBe(false);
    expect(
      accRes.body.incidentBSimulated.safetyRulesTriggered.some(
        (r) => r.code === 'VERIFIED_STEP_FREE_ALTERNATIVE_PRESENT'
      )
    ).toBe(true);
    expect(accRes.body.incidentBSimulated.rankScore).toBeLessThan(
      accRes.body.incidentBPrevious.rankScore
    );

    // Confirm database record for INC-2026-002 was NOT modified by simulations
    const [afterRow] = await query(
      "SELECT observations_json FROM incidents WHERE incident_code = 'INC-2026-002'"
    );
    expect(afterRow.observations_json).toEqual(beforeRow.observations_json);
  });
});
