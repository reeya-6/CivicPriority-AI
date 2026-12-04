const crypto = require('crypto');

function ensureCsrfToken(req) {
  if (!req.session) {
    return null;
  }
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  return req.session.csrfToken;
}

function csrfProtection(req, res, next) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) {
    return next();
  }
  // Allow login/register without pre-existing CSRF token only if client hasn't obtained one?
  // Better: client fetches GET /api/auth/csrf-token first, OR for API calls with session we enforce CSRF strictly.
  // Allow unauthenticated /api/auth/login and /api/auth/register if session doesn't have a user yet,
  // while still supporting CSRF token verification when provided.
  const isUnauthBootstrap =
    (!req.session || !req.session.user) &&
    (req.path === '/api/auth/login' || req.path === '/api/auth/register');

  if (isUnauthBootstrap) {
    return next();
  }

  const expected = req.session && req.session.csrfToken;
  const provided =
    req.get('x-csrf-token') ||
    (req.body && req.body._csrf) ||
    (req.query && req.query._csrf);

  if (!expected || !provided || expected.length !== provided.length) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token.' });
  }

  const valid = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
  if (!valid) {
    return res.status(403).json({ error: 'Invalid CSRF token.' });
  }
  return next();
}

module.exports = {
  ensureCsrfToken,
  csrfProtection,
};
