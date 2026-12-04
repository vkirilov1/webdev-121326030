'use strict';

const express = require('express');
const authService = require('../services/authService');
const { ValidationError, InvalidCredentialsError, TooManyAttemptsError } = require('../services/errors');
const { requireAuth, setSessionCookie, clearSessionCookie, COOKIE_NAME } = require('../middleware/requireAuth');

const jsonBody = require('./jsonBody');

const router = express.Router();
router.use(jsonBody); // signing in has no session to check first

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const { token, user } = await authService.login(email, password);
    setSessionCookie(res, token);
    res.json({ user });
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    if (err instanceof InvalidCredentialsError) return res.status(401).json({ error: err.message });
    if (err instanceof TooManyAttemptsError) {
      return res.status(429).set('Retry-After', String(err.retryAfter)).json({ error: err.message });
    }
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

module.exports = router;
