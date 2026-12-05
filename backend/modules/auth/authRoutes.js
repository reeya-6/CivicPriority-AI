const express = require('express');
const bcrypt = require('bcrypt');
const config = require('../../config/env');
const { query } = require('../../config/db');
const { ensureCsrfToken } = require('../../middleware/csrf');
const { requireAuth } = require('../../middleware/auth');
const { authRateLimiter } = require('../../middleware/rateLimit');
const { logAudit } = require('../audit/auditService');

const router = express.Router();

function sanitizeUser(row) {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    wardId: row.ward_id,
    isActive: Boolean(row.is_active),
  };
}

router.get('/csrf-token', (req, res) => {
  const csrfToken = ensureCsrfToken(req);
  res.json({ csrfToken });
});

router.get('/me', (req, res) => {
  const csrfToken = ensureCsrfToken(req);
  if (!req.session || !req.session.user) {
    return res.json({ authenticated: false, user: null, csrfToken });
  }
  return res.json({
    authenticated: true,
    user: req.session.user,
    csrfToken,
  });
});

router.post('/register', authRateLimiter, async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const fullName = String(req.body.fullName || '').trim();
    const phone = req.body.phone ? String(req.body.phone).trim().slice(0, 30) : null;

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Valid email address is required.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }
    if (fullName.length < 2) {
      return res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    }

    const existing = await query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const wards = await query('SELECT id FROM wards ORDER BY id ASC LIMIT 1');
    const defaultWardId = wards.length > 0 ? wards[0].id : null;

    const passwordHash = await bcrypt.hash(password, 10);
    // Public registration is strictly restricted to the 'citizen' role.
    const result = await query(
      `INSERT INTO users (email, password_hash, full_name, role, phone, ward_id)
       VALUES (?, ?, ?, 'citizen', ?, ?)`,
      [email, passwordHash, fullName, phone, defaultWardId]
    );

    const userObj = {
      id: result.insertId,
      email,
      fullName,
      role: 'citizen',
      wardId: defaultWardId,
      isActive: true,
    };

    req.session.regenerate((regenErr) => {
      if (regenErr) {
        return res.status(500).json({ error: 'Session initialization failed.' });
      }
      req.session.user = userObj;
      const csrfToken = ensureCsrfToken(req);
      logAudit({
        actorUserId: userObj.id,
        actorRole: 'citizen',
        actionType: 'USER_REGISTERED',
        entityType: 'user',
        entityId: userObj.id,
        details: { email },
        ipAddress: req.ip,
      }).catch(() => {});

      return res.status(201).json({ user: userObj, csrfToken });
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to register user.' });
  }
});

router.post('/login', authRateLimiter, async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const rows = await query(
      'SELECT id, email, password_hash, full_name, role, ward_id, is_active FROM users WHERE email = ?',
      [email]
    );
    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const userRow = rows[0];
    if (!userRow.is_active) {
      return res.status(403).json({ error: 'Account is disabled.' });
    }

    const match = await bcrypt.compare(password, userRow.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const userObj = sanitizeUser(userRow);
    req.session.regenerate((regenErr) => {
      if (regenErr) {
        return res.status(500).json({ error: 'Session initialization failed.' });
      }
      req.session.user = userObj;
      const csrfToken = ensureCsrfToken(req);

      logAudit({
        actorUserId: userObj.id,
        actorRole: userObj.role,
        actionType: 'USER_LOGIN',
        entityType: 'user',
        entityId: userObj.id,
        details: { email: userObj.email },
        ipAddress: req.ip,
      }).catch(() => {});

      return res.json({ user: userObj, csrfToken });
    });
  } catch (err) {
    return res.status(500).json({ error: 'Login failed.' });
  }
});

router.post('/logout', requireAuth, (req, res) => {
  const actor = req.session.user;
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ error: 'Logout failed.' });
    }
    res.clearCookie('civicpriority.sid', {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.sessionCookieSecure,
    });
    logAudit({
      actorUserId: actor.id,
      actorRole: actor.role,
      actionType: 'USER_LOGOUT',
      entityType: 'user',
      entityId: actor.id,
      ipAddress: req.ip,
    }).catch(() => {});
    return res.json({ ok: true });
  });
});

module.exports = router;
