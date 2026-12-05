const express = require('express');
const path = require('path');
const fs = require('fs');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const config = require('./config/env');
const { apiRateLimiter } = require('./middleware/rateLimit');
const { csrfProtection } = require('./middleware/csrf');
const { requireAuth, requireRole } = require('./middleware/auth');
const authRoutes = require('./modules/auth/authRoutes');
const geoRoutes = require('./modules/geolocation/geoRoutes');
const reportingRoutes = require('./modules/reporting/reportingRoutes');
const duplicateRoutes = require('./modules/duplicates/duplicateRoutes');
const priorityRoutes = require('./modules/priority/priorityRoutes');
const proactiveRoutes = require('./modules/proactive/proactiveRoutes');
const spatialRoutes = require('./modules/spatial/spatialRoutes');
const crewRoutes = require('./modules/crews/crewRoutes');
const auditRoutes = require('./modules/audit/auditRoutes');
const nagrikMitraRoutes = require('./modules/assistant/nagrikMitraRoutes');
const assetRoutes = require('./modules/assets/assetRoutes');
const reminderRoutes = require('./modules/reminders/reminderRoutes');
const civicAssistRoutes = require('./modules/chatbot/civicAssistRoutes');

function createApp() {
  const app = express();

  if (config.trustProxy) {
    app.set('trust proxy', 1);
  }

  // Ensure upload directories exist
  fs.mkdirSync(config.paths.uploadsRaw, { recursive: true });
  fs.mkdirSync(config.paths.uploadsPublic, { recursive: true });

  app.use(
    helmet({
      contentSecurityPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser());

  app.use(
    session({
      name: 'civicpriority.sid',
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      proxy: config.trustProxy,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.sessionCookieSecure,
        maxAge: 8 * 60 * 60 * 1000, // 8 hours
      },
    })
  );

  app.use('/api', apiRateLimiter);
  app.use(csrfProtection);

  // Health endpoint
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      service: 'CivicPriority AI Backend',
      demoWardCode: config.demoWardCode,
      timestamp: new Date().toISOString(),
    });
  });

  // Public non-secret client configuration (map provider & Google Maps public key if configured)
  app.get('/api/config/public', (_req, res) => {
    res.json({
      demoWardCode: config.demoWardCode,
      mapProvider: config.maps.provider,
      googleMapsEnabled: Boolean(config.maps.googleMapsApiKey),
      googleMapsApiKey: config.maps.googleMapsApiKey || null,
      googleMapsMapId: config.maps.googleMapsMapId || 'DEMO_MAP_ID',
    });
  });

  // Module routes
  app.use('/api/auth', authRoutes);
  app.use('/api', geoRoutes);
  app.use('/api/incidents', reportingRoutes);
  app.use('/api', duplicateRoutes);
  app.use('/api/priority', priorityRoutes);
  app.use('/api/proactive', proactiveRoutes);
  app.use('/api/spatial', spatialRoutes);
  app.use('/api', crewRoutes);
  app.use('/api', auditRoutes);
  app.use('/api/assistant', nagrikMitraRoutes);
  app.use('/api/assets', assetRoutes);
  app.use('/api/reminders', reminderRoutes);
  app.use('/api/chatbot', civicAssistRoutes);

  // Role-gated verification probe for Phase 1 RBAC
  app.get('/api/officer/ping', requireAuth, requireRole('ward_officer'), (req, res) => {
    res.json({ ok: true, role: req.user.role });
  });

  app.get('/api/worker/ping', requireAuth, requireRole('field_worker'), (req, res) => {
    res.json({ ok: true, role: req.user.role });
  });

  // Static vendor assets (offline resilience)
  const vendorMappings = [
    ['/vendor/leaflet', 'leaflet/dist'],
    ['/vendor/leaflet.markercluster', 'leaflet.markercluster/dist'],
    ['/vendor/leaflet.heat', 'leaflet.heat/dist'],
    ['/vendor/chart.js', 'chart.js/dist'],
    ['/vendor/lucide', 'lucide/dist/umd'],
    ['/vendor/gsap', 'gsap/dist'],
    ['/vendor/three', 'three/build'],
  ];
  for (const [mountPath, pkgSubdir] of vendorMappings) {
    const absDir = path.join(config.paths.root, 'node_modules', pkgSubdir);
    if (fs.existsSync(absDir)) {
      app.use(mountPath, express.static(absDir));
    }
  }

  // Public EXIF-stripped evidence files only (never expose uploads/raw publicly)
  app.use('/evidence-public', express.static(config.paths.uploadsPublic));

  // Frontend static files
  const frontendDir = path.join(config.paths.root, 'frontend');
  if (fs.existsSync(frontendDir)) {
    app.use(express.static(frontendDir));
  }

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Global error handler
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Uploaded file exceeds maximum allowed size (5 MB).' });
    }
    if (err && err.message && err.message.includes('Unsupported file type')) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(err.status || 500).json({
      error: err.message || 'Internal server error.',
    });
  });

  return app;
}

module.exports = { createApp };
