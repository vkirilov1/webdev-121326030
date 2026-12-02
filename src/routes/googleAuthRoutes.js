'use strict';

// GET /api/auth/google/enabled   -> { enabled }: whether the login page offers the Google button
// GET /api/auth/google/start     -> 302 to Google, with a fresh state and PKCE challenge
// GET /api/auth/google/callback  -> 302 to /labs signed in, or to /login?error=<reason>
//
// Which Google client (or none) is used is decided in createApp, so tests pass a fake.

const crypto = require('node:crypto');
const express = require('express');
const authService = require('../services/authService');
const { GoogleSignInRefusedError } = require('../services/errors');
const { newSignInAttempt, GoogleSignInError } = require('../clients/googleOAuthClient');
const { setSessionCookie } = require('../middleware/requireAuth');

// Holds the state and the PKCE verifier between /start and /callback, for one attempt only.
// HttpOnly: page scripts cannot read it. SameSite=Lax: sent on Google's redirect back, which is a
// normal top-level navigation, but not on requests other sites make in the background.
const ATTEMPT_COOKIE = 'google_signin';
function attemptCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api/auth/google',
    maxAge: 10 * 60 * 1000, // ten minutes to finish signing in at Google
  };
}

function sameString(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function googleAuthRoutes(googleClient) {
  const router = express.Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/enabled', (req, res) => {
    res.json({ enabled: Boolean(googleClient) });
  });

  router.get('/start', (req, res) => {
    if (!googleClient) return res.redirect('/login?error=google_unavailable');
    const { state, verifier, challenge } = newSignInAttempt();
    res.cookie(ATTEMPT_COOKIE, { state, verifier }, attemptCookieOptions());
    return res.redirect(googleClient.authorizationUrl({ state, challenge }));
  });

  router.get('/callback', async (req, res, next) => {
    const attempt = req.cookies[ATTEMPT_COOKIE];
    res.clearCookie(ATTEMPT_COOKIE, { ...attemptCookieOptions(), maxAge: undefined }); // one use only
    const fail = (reason) => res.redirect(`/login?error=${reason}`);

    if (!googleClient) return fail('google_unavailable');
    if (req.query.error) return fail('google_cancelled'); // the user said no at Google
    const { code, state } = req.query;
    if (!attempt || typeof attempt !== 'object' || typeof code !== 'string' || typeof state !== 'string'
      || !sameString(state, attempt.state)) {
      return fail('google_state'); // not a sign-in this browser started: never exchange the code
    }

    try {
      const identity = await googleClient.exchangeCode({ code, verifier: attempt.verifier });
      const { token } = await authService.loginWithGoogle(identity);
      setSessionCookie(res, token);
      return res.redirect('/labs');
    } catch (err) {
      if (err instanceof GoogleSignInRefusedError) return fail(err.reason);
      if (err instanceof GoogleSignInError) {
        console.warn(`google sign-in: ${err.message}`);
        return fail('google_failed');
      }
      return next(err);
    }
  });

  return router;
}

module.exports = googleAuthRoutes;
