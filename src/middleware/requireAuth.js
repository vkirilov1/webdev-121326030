'use strict';

const authService = require('../services/authService');

const COOKIE_NAME = 'sid';

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: authService.SESSION_IDLE_MS,
    path: '/',
  };
}

function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, cookieOptions());
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
}

// Builds a guard. When nobody is signed in it calls onUnauthenticated(res); otherwise req.user is set.
// Nothing behind a guard is cached, so the Back button cannot show a page after sign-out.
function guard(onUnauthenticated) {
  return async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const token = req.cookies[COOKIE_NAME];
      const user = await authService.authenticate(token);
      if (!user) return onUnauthenticated(res);
      req.user = user;
      setSessionCookie(res, token); // the cookie slides along with the server-side session
      next();
    } catch (err) {
      next(err);
    }
  };
}

// For API routes: 401 JSON.
const requireAuth = guard((res) => res.status(401).json({ error: 'Please sign in.' }));

// For pages: redirect to /login, before any page content is sent.
const requireAuthPage = guard((res) => res.redirect('/login'));

module.exports = { requireAuth, requireAuthPage, setSessionCookie, clearSessionCookie, COOKIE_NAME };
