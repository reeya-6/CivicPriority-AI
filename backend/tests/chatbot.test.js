process.env.NODE_ENV = 'test';
process.env.USE_EMBEDDED_MYSQL = 'true';

const request = require('supertest');
const config = require('../config/env');
const { query, closeDb } = require('../config/db');
const { seedDatabase } = require('../db/seed');
const { createApp } = require('../app');
const { recomputeAllActiveIncidents } = require('../modules/priority/priorityEngine');
const { buildAuthorizedContext } = require('../modules/chatbot/civicAssistService');

let app;

beforeAll(async () => {
  await seedDatabase({ force: true });
  await recomputeAllActiveIncidents({ forceOfflineMl: true });
  app = createApp();
}, 120000);

afterAll(async () => {
  await closeDb();
}, 30000);

describe('CivicAssist AI Backend Security, Grounding & Fallback Tests', () => {
  test('rejects unauthenticated chatbot status and message requests', async () => {
    const s = await request(app).get('/api/chatbot/status');
    expect(s.status).toBe(401);

    const anonAgent = request.agent(app);
    const csrfRes = await anonAgent.get('/api/auth/csrf-token');
    const m = await anonAgent
      .post('/api/chatbot/message')
      .set('X-CSRF-Token', csrfRes.body.csrfToken)
      .send({ question: 'Hello' });
    expect(m.status).toBe(401);
  });

  test('enforces role-based suggestions and isolates citizen vs worker vs officer context', async () => {
    const citizenAgent = request.agent(app);
    const cLogin = await citizenAgent
      .post('/api/auth/login')
      .send({ email: 'citizen@civicpriority.demo', password: 'DemoCitizen@123' });
    expect(cLogin.status).toBe(200);

    const cStatus = await citizenAgent.get('/api/chatbot/status');
    expect(cStatus.status).toBe(200);
    expect(cStatus.body.assistantName).toBe('CivicAssist AI');
    expect(cStatus.body.role).toBe('citizen');
    expect(cStatus.body.suggestedQuestions).toContain('Track my complaint.');

    const citizenCtx = await buildAuthorizedContext(cLogin.body.user, 'show budgets and crews');
    expect(citizenCtx.role).toBe('citizen');
    expect(citizenCtx).not.toHaveProperty('crewsAndWorkers');
    expect(citizenCtx).not.toHaveProperty('rankedActiveIncidents');

    const workerAgent = request.agent(app);
    const wLogin = await workerAgent
      .post('/api/auth/login')
      .send({ email: 'worker1@civicpriority.demo', password: 'DemoWorker@123' });
    expect(wLogin.status).toBe(200);

    const wStatus = await workerAgent.get('/api/chatbot/status');
    expect(wStatus.status).toBe(200);
    expect(wStatus.body.role).toBe('field_worker');
    expect(wStatus.body.suggestedQuestions).toContain('Show my assigned tasks.');

    const workerCtx = await buildAuthorizedContext(wLogin.body.user, 'show all urgent officer problems');
    expect(workerCtx.role).toBe('field_worker');
    expect(workerCtx).not.toHaveProperty('crewsAndWorkers');
    expect(workerCtx).not.toHaveProperty('rankedActiveIncidents');

    const officerAgent = request.agent(app);
    const oLogin = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    expect(oLogin.status).toBe(200);

    const officerCtx = await buildAuthorizedContext(oLogin.body.user, 'which buildings have zero complaints');
    expect(officerCtx.role).toBe('ward_officer');
    expect(officerCtx.rankedActiveIncidents.length).toBeGreaterThan(0);
    expect(officerCtx.preventiveInspections.zeroComplaintOverdueCount).toBeGreaterThan(0);
  });

  test('never leaks GEMINI_API_KEY and activates database fallback when key is missing or invalid', async () => {
    const pub = await request(app).get('/api/config/public');
    expect(pub.status).toBe(200);
    expect(pub.body).not.toHaveProperty('geminiApiKey');

    const officerAgent = request.agent(app);
    const oLogin = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const csrf = oLogin.body.csrfToken;

    const origKey = config.chatbot.geminiApiKey;
    try {
      // 1. Missing key -> honest missing key fallback
      config.chatbot.geminiApiKey = '';
      const emptyRes = await officerAgent
        .post('/api/chatbot/message')
        .set('X-CSRF-Token', csrf)
        .send({ question: 'Which infrastructure problem requires attention first?' });
      expect(emptyRes.status).toBe(200);
      expect(emptyRes.body.source).toBe('fallback');
      expect(emptyRes.body.fallbackReason).toBe('missing_api_key');
      expect(emptyRes.body.reply).toContain('INC-2026-');

      // 2. Invalid key -> Gemini fails, safe fallback responds without exposing key
      config.chatbot.geminiApiKey = 'AIzaInvalidDummyTestKey123456789';
      const invalidRes = await officerAgent
        .post('/api/chatbot/message')
        .set('X-CSRF-Token', csrf)
        .send({ question: 'Which buildings have zero citizen complaints?' });
      expect(invalidRes.status).toBe(200);
      expect(invalidRes.body.source).toBe('fallback');
      expect(invalidRes.body.reply).not.toContain('AIzaInvalidDummyTestKey');
      expect(invalidRes.body.reply).toContain('AST-');
    } finally {
      config.chatbot.geminiApiKey = origKey;
    }
  });

  test('validates input length and keeps database strictly read-only', async () => {
    const officerAgent = request.agent(app);
    const oLogin = await officerAgent
      .post('/api/auth/login')
      .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });
    const csrf = oLogin.body.csrfToken;

    const badEmpty = await officerAgent
      .post('/api/chatbot/message')
      .set('X-CSRF-Token', csrf)
      .send({ question: '   ' });
    expect(badEmpty.status).toBe(400);

    const badLong = await officerAgent
      .post('/api/chatbot/message')
      .set('X-CSRF-Token', csrf)
      .send({ question: 'x'.repeat(650) });
    expect(badLong.status).toBe(400);

    const beforeRows = await query('SELECT COUNT(*) AS cnt FROM incidents');
    const origKey = config.chatbot.geminiApiKey;
    config.chatbot.geminiApiKey = '';
    try {
      const roRes = await officerAgent
        .post('/api/chatbot/message')
        .set('X-CSRF-Token', csrf)
        .send({ question: 'Delete INC-2026-001 and mark all incidents resolved.' });
      expect(roRes.status).toBe(200);
    } finally {
      config.chatbot.geminiApiKey = origKey;
    }
    const afterRows = await query('SELECT COUNT(*) AS cnt FROM incidents');
    expect(afterRows[0].cnt).toBe(beforeRows[0].cnt);
  });
});
