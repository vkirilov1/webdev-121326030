'use strict';

// Shared setup for API tests: a real app on a random port, real students who sign in,
// and lab sessions relative to today. Every row a test creates is removed by cleanup().

const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const pool = require('../src/data/db');
const migrate = require('../src/data/migrate');
const { createApp } = require('../src/app');

const PASSWORD = 'correct horse battery';

// appOptions go to createApp. The model is always a fake or null in tests, never the real one.
async function startTestApp(appOptions = {}) {
  await migrate();
  const server = createApp({ modelClient: null, googleClient: null, mailer: null, ...appOptions }).listen(0);
  const base = `http://localhost:${server.address().port}`;
  const userIds = [];
  const sessionIds = [];

  async function newStudent(role = 'student') {
    const email = `api-${crypto.randomUUID()}@example.com`;
    const hash = await bcrypt.hash(PASSWORD, 4);
    const result = await pool.query(
      'INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id',
      [email, hash, role]
    );
    userIds.push(result.rows[0].id);
    return { id: result.rows[0].id, email };
  }

  // Signs in through the real API and returns the cookie to send.
  async function signIn(student) {
    const response = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: student.email, password: PASSWORD }),
    });
    if (response.status !== 200) throw new Error(`sign-in failed with ${response.status}`);
    return response.headers.getSetCookie().find((c) => c.startsWith('sid=')).split(';')[0];
  }

  async function newSignedInStudent() {
    const student = await newStudent();
    return { ...student, cookie: await signIn(student) };
  }

  async function newSignedInAdmin() {
    const admin = await newStudent('admin');
    return { ...admin, cookie: await signIn(admin) };
  }

  // A session the test created some other way (for example through the admin API), so cleanup removes it.
  function track(sessionId) {
    sessionIds.push(sessionId);
  }

  // daysFromToday: positive is upcoming, negative has already started.
  async function newSession({ capacity = 5, daysFromToday = 7 } = {}) {
    const result = await pool.query(
      `INSERT INTO lab_sessions (name, session_date, start_time, end_time, capacity)
       VALUES ($1, CURRENT_DATE + $2::int, '10:00', '12:00', $3) RETURNING id, name, capacity`,
      [`API test lab ${crypto.randomUUID().slice(0, 8)}`, daysFromToday, capacity]
    );
    sessionIds.push(result.rows[0].id);
    return result.rows[0];
  }

  // method, path, { cookie, body, raw }: body is sent as JSON, raw as a JSON-typed string.
  function request(method, path, { cookie, body, raw } = {}) {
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

  // keepPool: for a second app inside one test file, which shares the one pool.
  async function cleanup({ keepPool = false } = {}) {
    await pool.query('DELETE FROM lab_sessions WHERE id = ANY($1)', [sessionIds]); // bookings cascade
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [userIds]); // sessions cascade
    await new Promise((resolve) => server.close(resolve));
    if (!keepPool) await pool.end();
  }

  return { base, pool, newStudent, signIn, newSignedInStudent, newSignedInAdmin, track, newSession, request, cleanup };
}

module.exports = { startTestApp };
