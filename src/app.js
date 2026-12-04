'use strict';

const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('node:path');
const authRoutes = require('./routes/authRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const labRoutes = require('./routes/labRoutes');
const pageRoutes = require('./routes/pageRoutes');
const recommendationRoutes = require('./routes/recommendationRoutes');
const { createRecommendService } = require('./services/recommendService');
const { createGeminiClient } = require('./clients/geminiClient');
const { createGoogleClient } = require('./clients/googleOAuthClient');
const { createBrevoClient } = require('./clients/brevoClient');
const googleAuthRoutes = require('./routes/googleAuthRoutes');
const { DatabaseBusyError } = require('./data/errors');
const healthService = require('./services/healthService');

// Last stop for errors no route answered itself.
// Malformed JSON is the client's mistake (400), a body over the limit too (413), and so is any
// other request the body parser refuses; a database timeout is temporary (503); anything else
// is ours (500). Details are logged, never sent: the user gets one sentence.
// eslint-disable-next-line no-unused-vars
// A one-sentence HTML page, for a browser that asked for a page (404s and errors alike).
function htmlPage(title, sentence) {
  return `<!doctype html><html lang="en"><title>${title} - Lab booking</title>`
    + `<p>${sentence} <a href="/labs">Go to the lab list</a>.</p></html>`;
}

// API paths answer JSON; anything else was asked for by a browser opening a page (R17). A request
// object without a path (as in a unit test) counts as an API call.
function wantsPage(req) {
  return typeof req.path === 'string' && !req.path.startsWith('/api/');
}

function errorHandler(err, req, res, next) {
  // A request the client got wrong: one line in the log (the user's body is not logged).
  if (err.status >= 400 && err.status < 500) {
    console.warn(`${err.status} ${req.method} ${req.path}: ${err.name}: ${err.message}`);
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request body.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The request body is too large.' });
  }
  if (err.expose && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: 'That request is not valid.' });
  }
  if (err instanceof DatabaseBusyError) {
    res.status(503).set('Retry-After', '2');
    if (wantsPage(req)) return res.type('html').send(htmlPage('Busy', err.message));
    return res.json({ error: err.message, code: err.name });
  }
  console.error(err);
  res.status(500);
  if (wantsPage(req)) return res.type('html').send(htmlPage('Error', 'Something went wrong. Please try again in a moment.'));
  return res.json({ error: 'Something went wrong.' });
}

// options.modelClient: tests pass a fake (or null for "no model"); otherwise the real client
// is used, which is null when GEMINI_API_KEY is not set.
// Sent with every answer (R5). The pages load their one stylesheet and their scripts from this site
// and have no inline code, so the policy can forbid everything else: other origins, inline scripts,
// plugins, being framed by another site (clickjacking) and forms posting elsewhere. HSTS tells
// browsers to use HTTPS only; they ignore it on plain http, so it does no harm locally.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=15552000',
};

function securityHeaders(req, res, next) {
  res.set(SECURITY_HEADERS);
  next();
}

function createApp(options = {}) {
  const modelClient = 'modelClient' in options ? options.modelClient : createGeminiClient();
  const recommendService = createRecommendService({ modelClient });
  // options.googleClient: tests pass one with a fake fetch, or null for "not configured".
  const googleClient = 'googleClient' in options ? options.googleClient : createGoogleClient();
  // options.mailer: tests pass a fake that records each email; otherwise Brevo, or null without a key.
  const mailer = 'mailer' in options ? options.mailer : createBrevoClient();

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);

  // Before everything else, so it answers without a session: 200 when the app and the
  // database work, 503 when the database does not.
  app.get('/health', async (req, res) => {
    const { healthy, body } = await healthService.check();
    res.status(healthy ? 200 : 503).set('Cache-Control', 'no-store').json(body);
  });

  // No body parser here: each router parses JSON after its own session check (src/routes/jsonBody.js).
  app.use(cookieParser());

  app.use('/api/auth/google', googleAuthRoutes(googleClient));
  app.use('/api/auth', authRoutes({ mailer }));
  app.use('/api/bookings', bookingRoutes);
  app.use('/api/labs', labRoutes);
  app.use('/api/recommendations', recommendationRoutes(recommendService));
  app.use(pageRoutes);
  // Only the stylesheet and the scripts are static. The HTML pages are served by pageRoutes alone,
  // behind their guards: serving the whole public folder let //admin.html or /%61dmin.html reach
  // a page around its guard (R12).
  const publicDir = path.join(__dirname, '..', 'public');
  app.use('/css', express.static(path.join(publicDir, 'css'), { index: false }));
  app.use('/js', express.static(path.join(publicDir, 'js'), { index: false }));

  // Nothing above answered: one line, JSON for the API, a small page for a browser.
  app.use((req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found.' });
    return res.status(404).type('html').send(htmlPage('Not found', 'This page does not exist.'));
  });

  app.use(errorHandler);
  return app;
}

module.exports = { createApp, errorHandler };
