const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

function parseBool(value, defaultValue = false) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return defaultValue;
  }
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

const nodeEnv = (process.env.NODE_ENV || 'development').trim();
const isRender = parseBool(process.env.RENDER, false);
const isProduction = nodeEnv === 'production' || isRender;

// Never run embedded mysql-memory-server when deployed on Render
const requestedEmbedded = parseBool(process.env.USE_EMBEDDED_MYSQL, false);
const useEmbedded = isRender ? false : requestedEmbedded;

// Enable TLS with certificate verification when DB_SSL=true (or by default on Render)
const dbSslEnabled = parseBool(process.env.DB_SSL, isRender);
const rawSslCa = (process.env.DB_SSL_CA || '').trim();
let dbSslCa = null;
if (rawSslCa) {
  dbSslCa = rawSslCa.includes('BEGIN CERTIFICATE')
    ? rawSslCa.replace(/\\n/g, '\n')
    : fs.readFileSync(path.resolve(rawSslCa), 'utf8');
}

const config = {
  nodeEnv,
  isRender,
  isProduction,
  trustProxy: parseBool(process.env.TRUST_PROXY, isProduction),
  port: Number(process.env.PORT || 3000),
  host:
    isRender && (!process.env.HOST || process.env.HOST === '127.0.0.1')
      ? '0.0.0.0'
      : process.env.HOST || (isProduction ? '0.0.0.0' : '127.0.0.1'),
  sessionSecret: process.env.SESSION_SECRET || 'civicpriority-dev-session-secret-change-me',
  sessionCookieSecure: parseBool(process.env.SESSION_COOKIE_SECURE, isProduction),
  internalMlApiKey: process.env.INTERNAL_ML_API_KEY || 'civicpriority-internal-ml-key-dev',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'civicpriority_ai',
    useEmbedded,
    ssl: dbSslEnabled,
    sslCa: dbSslCa,
  },
  ml: {
    url: (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/+$/, ''),
    timeoutMs: Number(process.env.ML_TIMEOUT_MS || (isProduction ? 20000 : 4000)),
  },
  geocoding: {
    endpoint: process.env.GEOCODING_ENDPOINT || 'https://nominatim.openstreetmap.org',
    userAgent: process.env.GEOCODING_USER_AGENT || 'CivicPriorityAI-HackathonDemo/1.0 (contact: civicpriority-demo@example.org)',
    minIntervalMs: Number(process.env.GEOCODING_MIN_INTERVAL_MS || 1100),
  },
  demoWardCode: process.env.DEMO_WARD_CODE || 'KA-BLR-W42',
  maps: {
    provider: process.env.MAP_PROVIDER || 'schematic',
    googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || '',
    googleMapsMapId: process.env.GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID',
  },
  reminders: {
    overdueDaysThreshold: Number(process.env.REMINDER_OVERDUE_DAYS || 1),
    unresolvedHighDaysThreshold: Number(process.env.REMINDER_UNRESOLVED_HIGH_DAYS || 3),
    taskDeadlineGraceHours: Number(process.env.REMINDER_TASK_GRACE_HOURS || 48),
  },
  chatbot: {
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    geminiModel: (process.env.GEMINI_MODEL || 'gemini-3.5-flash').trim(),
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS || 25000),
    maxInputChars: 600,
    maxOutputTokens: 900,
  },
  paths: {
    root: path.resolve(__dirname, '../..'),
    uploads: path.resolve(__dirname, '../../uploads'),
    uploadsRaw: path.resolve(__dirname, '../../uploads/raw'),
    uploadsPublic: path.resolve(__dirname, '../../uploads/public'),
  },
};

module.exports = config;
