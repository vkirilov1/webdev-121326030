'use strict';

const express = require('express');
const authService = require('../services/authService');
const {
  ValidationError,
  InvalidCredentialsError,
  TooManyAttemptsError,
  EmailNotConfirmedError,
} = require('../services/errors');
const { requireAuth, setSessionCookie, clearSessionCookie, COOKIE_NAME } = require('../middleware/requireAuth');
const jsonBody = require('./jsonBody');
const { sendServiceError } = require('./httpErrors');

// The address links in emails point to: PUBLIC_BASE_URL in production, else the address asked for.
function baseUrlFor(req) {
  return process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
}

// mailer: the email client (Brevo), a fake in tests, or null when email is not set up.
function authRoutes({ mailer = null } = {}) {
  const router = express.Router();
  router.use(jsonBody); // signing in and registering have no session to check first

  router.post('/login', async (req, res, next) => {
    try {
      const { email, password } = req.body || {};
      const { token, user } = await authService.login(email, password);
      setSessionCookie(res, token);
      res.json({ user });
    } catch (err) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
      if (err instanceof InvalidCredentialsError) return res.status(401).json({ error: err.message });
      if (err instanceof EmailNotConfirmedError) return res.status(403).json({ error: err.message, code: err.name });
      if (err instanceof TooManyAttemptsError) {
        return res.status(429).set('Retry-After', String(err.retryAfter)).json({ error: err.message });
      }
      return next(err);
    }
  });

  // POST /api/auth/register { email, password } -> 201 { message, emailSent } | 400 | 409 | 503 (AC-2, AC-45)
  // Not signed in yet: the account can sign in once the link in the email has been opened.
  router.post('/register', async (req, res, next) => {
    try {
      const { email, password } = req.body || {};
      const { user, emailSent } = await authService.register(email, password, { mailer, baseUrl: baseUrlFor(req) });
      const message = emailSent
        ? `We sent a confirmation link to ${user.email}. Open it, then sign in.`
        : 'Your account was created, but the confirmation email could not be sent. Ask for a new link on the sign-in page.';
      res.status(201).json({ message, emailSent });
    } catch (err) {
      sendServiceError(res, err, next);
    }
  });

  // GET /api/auth/confirm?token=... : the link in the email. Back to the sign-in page either way.
  router.get('/confirm', async (req, res, next) => {
    try {
      const user = await authService.confirmEmail(req.query.token);
      res.set('Cache-Control', 'no-store').redirect(user ? '/login?confirmed=1' : '/login?error=confirm_invalid');
    } catch (err) {
      next(err);
    }
  });

  // POST /api/auth/resend-confirmation { email } -> 202, the same answer whatever the email, so it
  // tells nobody which accounts exist or are confirmed.
  router.post('/resend-confirmation', async (req, res, next) => {
    try {
      await authService.resendConfirmation((req.body || {}).email, { mailer, baseUrl: baseUrlFor(req) });
      res.status(202).json({ message: 'If an account with that email is waiting for confirmation, a new link is on its way.' });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', async (req, res, next) => {
    try {
      await authService.logout(req.cookies[COOKIE_NAME]);
      clearSessionCookie(res);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}

module.exports = authRoutes;
