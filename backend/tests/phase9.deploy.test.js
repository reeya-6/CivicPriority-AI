process.env.NODE_ENV = 'test';
process.env.USE_EMBEDDED_MYSQL = 'true';

const request = require('supertest');
const { query, applySchema, closeDb, buildSslOptions, buildMysqlOptions } = require('../config/db');
const { seedDatabase } = require('../db/seed');

function loadEnvWith(vars) {
  const prev = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  let cfg;
  jest.isolateModules(() => {
    cfg = require('../config/env');
  });
  for (const k of Object.keys(vars)) {
    if (prev[k] === undefined) delete process.env[k];
    else process.env[k] = prev[k];
  }
  return cfg;
}

describe('Phase 9: Render + TiDB Cloud Deployment Configuration & Compatibility', () => {
  beforeAll(async () => {
    await seedDatabase({ force: true });
  }, 120000);

  afterAll(async () => {
    await closeDb();
  }, 30000);

  test('disables embedded MySQL, enables TLS, binds 0.0.0.0 and trustProxy on Render', () => {
    const renderCfg = loadEnvWith({
      RENDER: 'true',
      NODE_ENV: 'production',
      HOST: undefined,
      PORT: '10000',
      USE_EMBEDDED_MYSQL: 'true',
      DB_SSL: 'true',
      DB_HOST: 'gateway01.ap-southeast-1.prod.aws.tidbcloud.com',
      DB_PORT: '4000',
      DB_USER: 'demo.root',
      DB_PASSWORD: 'secret-password',
      DB_NAME: 'civicpriority_ai',
      ML_SERVICE_URL: 'https://civicpriority-ml.onrender.com/',
    });

    expect(renderCfg.isRender).toBe(true);
    expect(renderCfg.isProduction).toBe(true);
    expect(renderCfg.host).toBe('0.0.0.0');
    expect(renderCfg.port).toBe(10000);
    expect(renderCfg.trustProxy).toBe(true);
    expect(renderCfg.sessionCookieSecure).toBe(true);
    expect(renderCfg.db.useEmbedded).toBe(false);
    expect(renderCfg.db.ssl).toBe(true);
    expect(renderCfg.db.port).toBe(4000);
    expect(renderCfg.db.database).toBe('civicpriority_ai');
    expect(renderCfg.ml.url).toBe('https://civicpriority-ml.onrender.com');
  });

  test('preserves local non-TLS MySQL defaults when not on Render', () => {
    const localCfg = loadEnvWith({
      RENDER: undefined,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: '3000',
      USE_EMBEDDED_MYSQL: 'false',
      DB_SSL: 'false',
      DB_HOST: '127.0.0.1',
      DB_PORT: '3306',
    });

    expect(localCfg.isRender).toBe(false);
    expect(localCfg.host).toBe('127.0.0.1');
    expect(localCfg.port).toBe(3000);
    expect(localCfg.db.ssl).toBe(false);
    expect(localCfg.db.useEmbedded).toBe(false);
    expect(localCfg.sessionCookieSecure).toBe(false);
  });

  test('buildMysqlOptions includes strict TLS verify config when DB_SSL=true', () => {
    const sslOpts = buildSslOptions({ ssl: true, useEmbedded: false });
    expect(sslOpts).toEqual({ minVersion: 'TLSv1.2', rejectUnauthorized: true });
    const connOpts = buildMysqlOptions({
      host: 'tidb.example',
      port: 4000,
      user: 'u',
      password: 'p',
      ssl: sslOpts,
    });
    expect(connOpts.ssl).toEqual({ minVersion: 'TLSv1.2', rejectUnauthorized: true });
  });

  test('applySchema and seedDatabase({ force: false }) never delete or overwrite existing rows', async () => {
    await query(
      `INSERT INTO users (email, password_hash, full_name, role, ward_id)
       VALUES ('preserve-check@civicpriority.demo', 'hash', 'Preserved User', 'citizen', NULL)`
    );

    await applySchema();
    const res = await seedDatabase({ force: false });
    expect(res.skipped).toBe(true);

    const rows = await query(
      "SELECT full_name FROM users WHERE email = 'preserve-check@civicpriority.demo'"
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].full_name).toBe('Preserved User');
  });

  test('auth sessions work behind Render HTTPS reverse proxy (trust proxy + X-Forwarded-Proto)', async () => {
    const cfg = require('../config/env');
    const prevTrust = cfg.trustProxy;
    const prevSecure = cfg.sessionCookieSecure;
    try {
      cfg.trustProxy = true;
      cfg.sessionCookieSecure = true;
      const { createApp } = require('../app');
      const prodApp = createApp();

      const loginRes = await request(prodApp)
        .post('/api/auth/login')
        .set('X-Forwarded-Proto', 'https')
        .set('X-Forwarded-For', '203.0.113.42')
        .send({ email: 'officer@civicpriority.demo', password: 'DemoOfficer@123' });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.user.role).toBe('ward_officer');
      const setCookies = loginRes.headers['set-cookie'] || [];
      expect(setCookies.some((c) => c.includes('civicpriority.sid=') && c.includes('Secure') && c.includes('HttpOnly'))).toBe(true);

      const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
      const meRes = await request(prodApp)
        .get('/api/auth/me')
        .set('X-Forwarded-Proto', 'https')
        .set('X-Forwarded-For', '203.0.113.42')
        .set('Cookie', cookieHeader);

      expect(meRes.status).toBe(200);
      expect(meRes.body.authenticated).toBe(true);
      expect(meRes.body.user.email).toBe('officer@civicpriority.demo');

      const logoutRes = await request(prodApp)
        .post('/api/auth/logout')
        .set('X-Forwarded-Proto', 'https')
        .set('X-Forwarded-For', '203.0.113.42')
        .set('Cookie', cookieHeader)
        .set('X-CSRF-Token', loginRes.body.csrfToken);

      expect(logoutRes.status).toBe(200);
    } finally {
      cfg.trustProxy = prevTrust;
      cfg.sessionCookieSecure = prevSecure;
    }
  });

  test('mlClient sends X-Internal-ML-Key to configured ML_SERVICE_URL', async () => {
    const cfg = require('../config/env');
    const prevUrl = cfg.ml.url;
    const prevKey = cfg.internalMlApiKey;
    try {
      cfg.ml.url = 'https://civicpriority-ml.onrender.com';
      cfg.internalMlApiKey = 'render-shared-secret-key';
      const { predictAndExplain, getMlHealth } = require('../modules/ai/mlClient');

      let capturedUrl = '';
      let capturedHeaders = {};
      const mockFetch = async (url, opts = {}) => {
        capturedUrl = url;
        capturedHeaders = opts.headers || {};
        return {
          ok: true,
          json: async () => ({
            predicted_class: 'High',
            class_probabilities: { Critical: 0.1, High: 0.7, Medium: 0.15, Low: 0.05 },
            model_version: 'rf-civicpriority-v1.0',
            shap: { contributions: [] },
          }),
        };
      };

      const pred = await predictAndExplain({ observations: { category: 'roads' }, fetchImpl: mockFetch });
      expect(capturedUrl).toBe('https://civicpriority-ml.onrender.com/explain');
      expect(capturedHeaders['X-Internal-ML-Key']).toBe('render-shared-secret-key');
      expect(pred.is_fallback_mode).toBe(false);

      const h = await getMlHealth({
        fetchImpl: async (url) => {
          capturedUrl = url;
          return { ok: true, json: async () => ({ status: 'ok', loaded: true, shap_ready: true }) };
        },
      });
      expect(capturedUrl).toBe('https://civicpriority-ml.onrender.com/health');
      expect(h.online).toBe(true);
    } finally {
      cfg.ml.url = prevUrl;
      cfg.internalMlApiKey = prevKey;
    }
  });
});
