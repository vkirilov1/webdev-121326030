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

// Goes after requireAuth / requireAuthPage, which set req.user. The role comes from the users
// table through the session, never from the request, so a student cannot claim to be an admin.
function isAdmin(req) {
  return Boolean(req.user && req.user.role === 'admin');
}

// For admin API routes: 403 JSON for a signed-in user who is not an admin.
function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only administrators can manage lab sessions.' });
  return next();
}

// For the admin page: a student is sent back to the lab list.
function requireAdminPage(req, res, next) {
  if (!isAdmin(req)) return res.redirect('/labs');
  return next();
}

// For student-only pages (My bookings): an administrator is sent to the lab list.
function requireStudentPage(req, res, next) {
  if (isAdmin(req)) return res.redirect('/labs');
  return next();
}

module.exports = {
  requireStudentPage,
  requireAuth,
  requireAuthPage,
  requireAdmin,
  requireAdminPage,
  setSessionCookie,
  clearSessionCookie,
  COOKIE_NAME,
};
