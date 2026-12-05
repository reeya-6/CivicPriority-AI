const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '127.0.0.1',
  sessionSecret: process.env.SESSION_SECRET || 'civicpriority-dev-session-secret-change-me',
  internalMlApiKey: process.env.INTERNAL_ML_API_KEY || 'civicpriority-internal-ml-key-dev',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'civicpriority_ai',
    useEmbedded: String(process.env.USE_EMBEDDED_MYSQL || 'false').toLowerCase() === 'true',
  },
  ml: {
    url: process.env.ML_SERVICE_URL || 'http://127.0.0.1:8001',
    timeoutMs: Number(process.env.ML_TIMEOUT_MS || 4000),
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
