'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const pool = require('../src/data/db');
const migrate = require('../src/data/migrate');
const seed = require('../src/data/seed');
const { createApp } = require('../src/app');

const EMAIL = `labs-test-${crypto.randomUUID()}@example.com`;
const PASSWORD = 'correct horse battery';

let server;
let base;
let userId;

before(async () => {
  await migrate();
  await seed.seedSessions();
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
  await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

function get(path, cookie) {
  return fetch(base + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' });
}

function post(path, cookie) {
  return fetch(base + path, { method: 'POST', headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' });
}

async function signIn() {
  const response = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert.equal(response.status, 200);
  return response.headers.getSetCookie().find((c) => c.startsWith('sid=')).split(';')[0];
}

async function labs(cookie) {
  const response = await get('/api/labs', cookie);
  assert.equal(response.status, 200);
  return (await response.json()).labs;
}

test('AC-14 a visitor who opens /labs without signing in is redirected to /login', async () => {
  for (const path of ['/labs', '/labs.html']) {
    const response = await get(path);
    assert.equal(response.status, 302, path);
    assert.equal(response.headers.get('location'), '/login', path);
    assert.doesNotMatch(await response.text(), /Available places/, 'no lab information in the redirect');
  }
});

test('AC-14 the lab data API refuses a visitor who is not signed in', async () => {
  const response = await get('/api/labs');
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Please sign in.' });
});

test('AC-14 a signed-in student gets the /labs page, and it is not cacheable', async () => {
  const cookie = await signIn();
  const response = await get('/labs', cookie);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(await response.text(), /Available laboratories/);
});

test('AC-15 after signing in, /labs lists the three seeded sessions with name, date, time slot and available places', async () => {
  const list = await labs(await signIn());
  for (const [name, date, start, end, capacity] of seed.SESSIONS) {
    const lab = list.find((l) => l.name === name);
    assert.ok(lab, `${name} is listed`);
    assert.equal(lab.date, date);
    assert.equal(lab.startTime, start);
    assert.equal(lab.endTime, end);
    // Since Slice 2, places are capacity minus active bookings, so anyone may have booked a seeded session.
    const taken = await pool.query(
      "SELECT count(*)::int AS n FROM bookings WHERE lab_session_id = $1 AND status = 'active'",
      [lab.id]
    );
    assert.equal(lab.availablePlaces, capacity - taken.rows[0].n);
  }
});

test('AC-15 the /labs page script shows those four facts for every session', async () => {
  const cookie = await signIn();
  const script = await (await get('/js/labs.js', cookie)).text();
  for (const fact of ['lab.name', 'lab.date', 'lab.startTime', 'lab.availablePlaces']) {
    assert.ok(script.includes(fact), `labs.js renders ${fact}`);
  }
});

test('AC-16 a session deleted from the database is gone from /labs on the next load', async () => {
  const cookie = await signIn();
  const name = `AC-16 temporary lab ${crypto.randomUUID()}`;
  const inserted = await pool.query(
    `INSERT INTO lab_sessions (name, session_date, start_time, end_time, capacity)
     VALUES ($1, '2026-12-10', '08:00', '09:00', 5) RETURNING id`,
    [name]
  );

  assert.ok((await labs(cookie)).some((l) => l.name === name), 'listed while it exists');
  await pool.query('DELETE FROM lab_sessions WHERE id = $1', [inserted.rows[0].id]);
  assert.ok(!(await labs(cookie)).some((l) => l.name === name), 'gone after the delete');
});

test('AC-17 after signing out, the student is sent to /login and cannot open /labs or its data', async () => {
  const cookie = await signIn();
  assert.equal((await get('/labs', cookie)).status, 200);

  assert.equal((await post('/api/auth/logout', cookie)).status, 204);

  const page = await get('/labs', cookie);
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/login');
  assert.equal((await get('/api/labs', cookie)).status, 401);
});

test('AC-17 the sign-out button on /labs signs out and returns to /login', async () => {
  const html = await (await get('/labs', await signIn())).text();
  assert.match(html, /id="sign-out"/);
  const script = await (await get('/js/labs.js')).text();
  assert.match(script, /\/api\/auth\/logout/);
  assert.match(script, /window\.location\.href = '\/login'/);
});
