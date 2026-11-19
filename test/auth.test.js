'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const pool = require('../src/data/db');
const migrate = require('../src/data/migrate');
const { createApp } = require('../src/app');
const authService = require('../src/services/authService');
const { ValidationError, InvalidCredentialsError } = require('../src/services/errors');

const EMAIL = `auth-test-${crypto.randomUUID()}@example.com`;
const PASSWORD = 'correct horse battery';

let server;
let base;
let userId;

before(async () => {
  await migrate();
  const hash = await bcrypt.hash(PASSWORD, 4);
  const result = await pool.query(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'student') RETURNING id",
    [EMAIL, hash]
  );
  userId = result.rows[0].id;
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  await pool.query('DELETE FROM users WHERE id = $1', [userId]); // sessions cascade
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

function request(method, path, { body, cookie, raw } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(base + path, {
    method,
    headers,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
}

function cookieFrom(response) {
  const header = response.headers.getSetCookie().find((c) => c.startsWith('sid='));
  return header ? header.split(';')[0] : null;
}

async function signIn() {
  const response = await request('POST', '/api/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  assert.equal(response.status, 200);
  return cookieFrom(response);
}

async function sessionCount() {
  const result = await pool.query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [userId]);
  return result.rows[0].n;
}

function tokenOf(cookie) {
  return cookie.slice('sid='.length);
}

function sessionIdOf(cookie) {
  return crypto.createHash('sha256').update(tokenOf(cookie)).digest('hex');
}

test('AC-3 valid credentials sign the student in with a persistent HttpOnly cookie and no password hash in the reply', async () => {
  const before = await sessionCount();
  const response = await request('POST', '/api/auth/login', { body: { email: ` ${EMAIL.toUpperCase()} `, password: PASSWORD } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body.user).sort(), ['email', 'id', 'role']);
  assert.equal(body.user.email, EMAIL);
  const setCookie = response.headers.getSetCookie().find((c) => c.startsWith('sid='));
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Max-Age=\d+/i, 'cookie must outlive the browser session');
  assert.equal(await sessionCount(), before + 1);
});

test('AC-3 the cookie from sign-in opens /api/auth/me', async () => {
  const cookie = await signIn();
  const response = await request('GET', '/api/auth/me', { cookie });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.email, EMAIL);
});

test('AC-3 the browser never holds the stored session id, only a token that hashes to it', async () => {
  const cookie = await signIn();
  const stored = await pool.query('SELECT 1 FROM sessions WHERE id = $1', [tokenOf(cookie)]);
  assert.equal(stored.rowCount, 0);
  const hashed = await pool.query('SELECT 1 FROM sessions WHERE id = $1', [sessionIdOf(cookie)]);
  assert.equal(hashed.rowCount, 1);
});

test('AC-4 a wrong password gets 401, no cookie and no new session', async () => {
  const before = await sessionCount();
  const response = await request('POST', '/api/auth/login', { body: { email: EMAIL, password: 'wrong password' } });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'Incorrect email or password.');
  assert.equal(cookieFrom(response), null);
  assert.equal(await sessionCount(), before);
});

test('AC-4 an unknown email gets the same 401 as a wrong password', async () => {
  const response = await request('POST', '/api/auth/login', { body: { email: 'nobody@example.com', password: PASSWORD } });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'Incorrect email or password.');
  assert.equal(cookieFrom(response), null);
});

test('AC-4 invalid input is rejected with 400 by the backend', async () => {
  for (const body of [{}, { email: EMAIL }, { email: 42, password: PASSWORD }, { email: 'not-an-email', password: PASSWORD }]) {
    const response = await request('POST', '/api/auth/login', { body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(cookieFrom(response), null);
  }
});

test('AC-4 a missing request body is rejected with 400', async () => {
  const response = await request('POST', '/api/auth/login');
  assert.equal(response.status, 400);
});

test('AC-4 a malformed JSON body is rejected with 400', async () => {
  const response = await request('POST', '/api/auth/login', { raw: '{not json' });
  assert.equal(response.status, 400);
});

test('AC-4 the service names the rule each bad input breaks', async () => {
  await assert.rejects(authService.login(undefined, PASSWORD), ValidationError);
  await assert.rejects(authService.login(EMAIL, undefined), ValidationError);
  await assert.rejects(authService.login('   ', PASSWORD), ValidationError);
  await assert.rejects(authService.login(`${'a'.repeat(250)}@x.com`, PASSWORD), ValidationError);
  await assert.rejects(authService.login('no-at-sign', PASSWORD), ValidationError);
  await assert.rejects(authService.login(EMAIL, ''), ValidationError);
  await assert.rejects(authService.login(EMAIL, 'p'.repeat(73)), ValidationError);
  await assert.rejects(authService.login(EMAIL, 'wrong'), InvalidCredentialsError);
});

test('AC-17 signing out deletes the session, clears the cookie, and the old cookie stops working', async () => {
  const cookie = await signIn();
  assert.equal((await request('GET', '/api/auth/me', { cookie })).status, 200);

  const logout = await request('POST', '/api/auth/logout', { cookie });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.getSetCookie().find((c) => c.startsWith('sid=')), /sid=;/);

  const replay = await request('GET', '/api/auth/me', { cookie });
  assert.equal(replay.status, 401, 'a copied cookie must not survive sign-out');
  const row = await pool.query('SELECT 1 FROM sessions WHERE id = $1', [sessionIdOf(cookie)]);
  assert.equal(row.rowCount, 0);
});

test('AC-17 signing out without a session is harmless', async () => {
  const response = await request('POST', '/api/auth/logout');
  assert.equal(response.status, 204);
});

test('AC-1 a visitor without a cookie, or with a garbage cookie, is refused with 401', async () => {
  assert.equal((await request('GET', '/api/auth/me')).status, 401);
  assert.equal((await request('GET', '/api/auth/me', { cookie: 'sid=garbage' })).status, 401);
});

test('AC-3 a session idle past its expiry is refused', async () => {
  const cookie = await signIn();
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE id = $1", [sessionIdOf(cookie)]);
  assert.equal((await request('GET', '/api/auth/me', { cookie })).status, 401);
});

test('AC-3 a session past its absolute limit is refused even if it was just used', async () => {
  const cookie = await signIn();
  await pool.query(
    "UPDATE sessions SET absolute_expires_at = now() - interval '1 minute' WHERE id = $1",
    [sessionIdOf(cookie)]
  );
  assert.equal((await request('GET', '/api/auth/me', { cookie })).status, 401);
});

test('AC-3 using a session extends it, but never past the absolute limit', async () => {
  const cookie = await signIn();
  const id = sessionIdOf(cookie);

  await pool.query("UPDATE sessions SET expires_at = now() + interval '1 hour' WHERE id = $1", [id]);
  const refreshed = await request('GET', '/api/auth/me', { cookie });
  assert.equal(refreshed.status, 200);
  assert.match(refreshed.headers.getSetCookie().find((c) => c.startsWith('sid=')), /Max-Age=\d+/i);
  const extended = await pool.query("SELECT expires_at > now() + interval '6 days' AS ok FROM sessions WHERE id = $1", [id]);
  assert.equal(extended.rows[0].ok, true);

  await pool.query("UPDATE sessions SET absolute_expires_at = now() + interval '1 day' WHERE id = $1", [id]);
  await request('GET', '/api/auth/me', { cookie });
  const capped = await pool.query('SELECT expires_at <= absolute_expires_at AS ok FROM sessions WHERE id = $1', [id]);
  assert.equal(capped.rows[0].ok, true);
});

test('AC-3 /login serves the sign-in page', async () => {
  const response = await request('GET', '/login');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<form id="login-form"/);
});
