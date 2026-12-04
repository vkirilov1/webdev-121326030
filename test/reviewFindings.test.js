'use strict';

// Regression tests for the findings in REVIEW.md. Each test is named after its finding (R12, ...).

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startTestApp } = require('./helpers');

let t;

before(async () => {
  t = await startTestApp();
});

after(async () => {
  await t.cleanup();
});

// A GET with the path sent exactly as written: fetch would normalise //, /./ and /../ away.
function rawGet(path, headers = {}) {
  const { port } = new URL(t.base);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: 'localhost', port, path, method: 'GET', headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('R12 a guarded page cannot be fetched without a session through an encoded or dotted path', async () => {
  const tricks = [
    '//admin.html', '/./admin.html', '/css/../admin.html', '/%61dmin.html', '/admin%2Ehtml',
    '//bookings.html', '/%62ookings.html', '//labs.html', '/l%61bs.html',
  ];
  for (const path of tricks) {
    const res = await rawGet(path);
    assert.notEqual(res.status, 200, `${path} answered 200`);
    assert.doesNotMatch(res.body, /Manage lab sessions|My bookings|Available laboratories/, `${path} leaked the page`);
  }
  // The normal paths still behave: a redirect to /login without a session.
  assert.equal((await rawGet('/admin.html')).headers.location, '/login');
  assert.equal((await rawGet('/labs')).headers.location, '/login');
});

test('R12 the stylesheet and the scripts are still served', async () => {
  for (const path of ['/css/styles.css', '/js/ui.js', '/js/labs.js', '/js/login.js']) {
    assert.equal((await rawGet(path)).status, 200, path);
  }
});

test('R13 a session cookie that is not a string (sid=j:{...}) is treated as no session: 401, never 500', async () => {
  for (const cookie of ['sid=j:{"a":1}', 'sid=j:[1,2]', 'sid=j:42']) {
    const api = await rawGet('/api/auth/me', { Cookie: cookie });
    assert.equal(api.status, 401, `${cookie} on the API`);
    const page = await rawGet('/labs', { Cookie: cookie });
    assert.equal(page.status, 302, `${cookie} on a page`);
    assert.equal(page.headers.location, '/login');
  }
});

// ---- R2: sign-in rate limit ------------------------------------------------------------

function login(email, password) {
  return t.request('POST', '/api/auth/login', { body: { email, password } });
}

test('R2 after 10 wrong passwords for one email, the next sign-in is refused with 429, even with the right password', async () => {
  const victim = await t.newStudent();
  for (let i = 1; i <= 10; i += 1) {
    assert.equal((await login(victim.email, `wrong-${i}`)).status, 401, `attempt ${i}`);
  }
  const blocked = await login(victim.email, 'correct horse battery');
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0, 'Retry-After says when to try again');
  assert.match((await blocked.json()).error, /Too many/);
  assert.equal(blocked.headers.getSetCookie().length, 0, 'no session is created');

  const other = await t.newStudent();
  assert.equal((await login(other.email, 'correct horse battery')).status, 200, 'another account is not affected');
});

test('R2 a successful sign-in clears the count of failures', async () => {
  const student = await t.newStudent();
  for (let i = 0; i < 9; i += 1) await login(student.email, 'wrong');
  assert.equal((await login(student.email, 'correct horse battery')).status, 200);
  for (let i = 0; i < 9; i += 1) assert.equal((await login(student.email, 'wrong')).status, 401);
});

test('R2 the limiter forgets failures once its window has passed', () => {
  const { createRateLimiter } = require('../src/services/rateLimiter');
  let clock = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => clock });
  assert.equal(limiter.isBlocked('k'), false);
  limiter.record('k');
  limiter.record('k');
  assert.equal(limiter.isBlocked('k'), true);
  assert.equal(limiter.retryAfterSeconds('k'), 1);
  clock = 1001;
  assert.equal(limiter.isBlocked('k'), false, 'the window has passed');
  assert.equal(limiter.retryAfterSeconds('k'), 0);
  limiter.record('k');
  limiter.clear('k');
  assert.equal(limiter.isBlocked('k'), false);
});

// ---- R4: suggestion rate limit -------------------------------------------------------------

function suggest(student) {
  return t.request('POST', '/api/recommendations', { cookie: student.cookie, body: { request: 'morning lab' } });
}

test('R4 one user gets at most 10 suggestions a minute; the 11th is refused with 429 and others are not affected', async () => {
  const busy = await t.newSignedInStudent();
  for (let i = 1; i <= 10; i += 1) {
    assert.equal((await suggest(busy)).status, 200, `request ${i}`);
  }
  const refused = await suggest(busy);
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get('retry-after')) > 0);
  assert.match((await refused.json()).error, /Too many suggestions/);

  const other = await t.newSignedInStudent();
  assert.equal((await suggest(other)).status, 200, 'another user still gets suggestions');
});

// ---- R20: the admin rule belongs to the lab service ------------------------------------------

test('R20 the lab service itself refuses to create, edit or delete a session for anyone but an admin', async () => {
  const labService = require('../src/services/labService');
  const { ForbiddenError } = require('../src/services/errors');
  const session = await t.newSession();
  const input = { name: `R20 lab ${session.id}`, date: '2099-01-01', startTime: '10:00', endTime: '11:00', capacity: 3 };

  for (const caller of [undefined, null, { id: 1, role: 'student' }]) {
    await assert.rejects(labService.deleteLab(session.id, { caller }), ForbiddenError, `delete as ${JSON.stringify(caller)}`);
    await assert.rejects(labService.updateLab(session.id, input, { caller }), ForbiddenError, `edit as ${JSON.stringify(caller)}`);
    await assert.rejects(labService.createLab(input, { caller }), ForbiddenError, `create as ${JSON.stringify(caller)}`);
  }
  await assert.rejects(labService.deleteLab(session.id), ForbiddenError, 'no options at all');

  const row = await t.pool.query('SELECT name, capacity FROM lab_sessions WHERE id = $1', [session.id]);
  assert.equal(row.rowCount, 1, 'the session still exists');
  assert.notEqual(row.rows[0].name, input.name, 'and was not edited');
  const made = await t.pool.query('SELECT 1 FROM lab_sessions WHERE name = $1', [input.name]);
  assert.equal(made.rowCount, 0, 'nothing was created');
});

// ---- R5: security headers -----------------------------------------------------------------

test('R5 pages and API answers carry security headers and do not name the framework', async () => {
  for (const path of ['/login', '/api/labs', '/health']) {
    const res = await rawGet(path);
    const h = res.headers;
    assert.equal(h['x-powered-by'], undefined, `${path}: X-Powered-By is gone`);
    assert.equal(h['x-content-type-options'], 'nosniff', path);
    assert.equal(h['x-frame-options'], 'DENY', path);
    assert.equal(h['referrer-policy'], 'same-origin', path);
    assert.match(h['strict-transport-security'] || '', /max-age=\d{7,}/, `${path}: HSTS for at least ~4 months`);
    const csp = h['content-security-policy'] || '';
    for (const directive of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) {
      assert.ok(csp.includes(directive), `${path}: CSP has ${directive}`);
    }
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/, `${path}: no inline code allowed`);
  }
});

// ---- R17: an error on a page request is a page, not JSON ---------------------------------

test('R17 when the database fails, a page request gets a readable HTML page and the API still gets JSON', async () => {
  const authService = require('../src/services/authService');
  const original = authService.authenticate;
  authService.authenticate = async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); };
  const consoleError = console.error;
  console.error = () => {}; // the handler logs the error; keep the test output clean
  try {
    const page = await rawGet('/labs', { Cookie: 'sid=whatever' });
    assert.equal(page.status, 500);
    assert.match(page.headers['content-type'], /text\/html/);
    assert.match(page.body, /<title>[^<]+<\/title>/);
    assert.match(page.body, /Something went wrong/);
    assert.doesNotMatch(page.body, /^\s*\{/, 'not a JSON body');
    assert.doesNotMatch(page.body, /ECONNREFUSED|\/app\/src|at .*\.js/, 'no error details');

    const api = await rawGet('/api/labs', { Cookie: 'sid=whatever' });
    assert.equal(api.status, 500);
    assert.match(api.headers['content-type'], /application\/json/);
  } finally {
    authService.authenticate = original;
    console.error = consoleError;
  }
});

// ---- R24: 401 comes before reading the body ------------------------------------------------

test('R24 a malformed body without a session gets 401 on every protected route, before the body is read', async () => {
  const routes = [['POST', '/api/bookings'], ['POST', '/api/labs'], ['PUT', '/api/labs/1'], ['POST', '/api/recommendations']];
  for (const [method, path] of routes) {
    const res = await t.request(method, path, { raw: '{not json' });
    assert.equal(res.status, 401, `${method} ${path}`);
  }
  // Signed in, the same body is still refused as unreadable.
  const student = await t.newSignedInStudent();
  const res = await t.request('POST', '/api/bookings', { cookie: student.cookie, raw: '{not json' });
  assert.equal(res.status, 400);
});

// ---- R23: the example environment must not switch production off -------------------------

test('R23 .env.example does not set NODE_ENV, so `docker run --env-file` keeps the image in production (Secure cookie)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const example = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
  assert.doesNotMatch(example, /^\s*NODE_ENV\s*=/m, 'an active NODE_ENV line would override the Dockerfile');
  const dockerfile = fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^ENV NODE_ENV=production$/m, 'the image itself runs in production');
});

// ---- R18: the sign-in screen shows that it is working ----------------------------------------

test('R18 the sign-in button is disabled and says "Signing in…" while the request runs, and comes back after a failure', async () => {
  const script = (await rawGet('/js/login.js')).body;
  const submitAt = script.indexOf("addEventListener('submit'");
  const fetchAt = script.indexOf("fetch('/api/auth/login'");
  assert.ok(submitAt > 0 && fetchAt > submitAt, 'the sign-in request is sent from the submit handler');
  const beforeFetch = script.slice(submitAt, fetchAt);
  assert.match(beforeFetch, /\.disabled = true/, 'the button is disabled before the request');
  assert.match(beforeFetch, /Signing in…/, 'and says what is happening');
  const afterFetch = script.slice(fetchAt);
  assert.match(afterFetch, /\.disabled = false/, 'the button is given back if signing in fails');
});

// ---- R19: the My bookings tabs follow the keyboard pattern for tabs ----------------------------

test('R19 arrow keys, Home and End move between the My bookings tabs, wrapping around', () => {
  const ui = require('../public/js/ui');
  const tabs = ['upcoming', 'previous'];
  assert.equal(ui.nextTab('upcoming', 'ArrowRight', tabs), 'previous');
  assert.equal(ui.nextTab('previous', 'ArrowRight', tabs), 'upcoming', 'wraps at the end');
  assert.equal(ui.nextTab('upcoming', 'ArrowLeft', tabs), 'previous', 'wraps at the start');
  assert.equal(ui.nextTab('previous', 'Home', tabs), 'upcoming');
  assert.equal(ui.nextTab('upcoming', 'End', tabs), 'previous');
  assert.equal(ui.nextTab('upcoming', 'Enter', tabs), null, 'other keys are left alone');
});

test('R19 only the selected tab is in the Tab order, and the page listens for the keys', async () => {
  const html = (await rawGet('/js/bookings.js')).body;
  assert.match(html, /addEventListener\('keydown'/, 'a keydown handler on the tabs');
  assert.match(html, /nextTab\(/, 'which uses nextTab');
  assert.match(html, /tabIndex = name === tab \? 0 : -1/, 'roving tabindex');
  assert.match(html, /\.focus\(\)/, 'the newly selected tab gets the focus');
});

// ---- R8: expired sessions are cleaned up -----------------------------------------------------

test('R8 signing in removes sessions that have expired, and keeps the ones still valid', async () => {
  const crypto = require('node:crypto');
  const owner = await t.newStudent();
  const insert = (expires, absolute) => t.pool.query(
    `INSERT INTO sessions (id, user_id, expires_at, absolute_expires_at)
     VALUES ($1, $2, now() + $3::interval, now() + $4::interval) RETURNING id`,
    [crypto.randomBytes(32).toString('hex'), owner.id, expires, absolute]
  ).then((r) => r.rows[0].id);
  const idleExpired = await insert('-1 minute', '10 days');
  const absoluteExpired = await insert('1 day', '-1 minute');
  const valid = await insert('1 day', '10 days');

  await t.signIn(await t.newStudent()); // anybody signing in

  const left = await t.pool.query('SELECT id FROM sessions WHERE id = ANY($1)', [[idleExpired, absoluteExpired, valid]]);
  assert.deepEqual(left.rows.map((r) => r.id), [valid]);
});
