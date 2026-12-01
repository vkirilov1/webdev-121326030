'use strict';

// Rule tests: they call the booking service directly, with a real database and no HTTP.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const pool = require('../src/data/db');
const migrate = require('../src/data/migrate');
const bookingService = require('../src/services/bookingService');
const {
  ValidationError,
  NotFoundError,
  SessionStartedError,
  ConflictError,
  AlreadyBookedError,
  TooManyBookingsError,
  SessionFullError,
} = require('../src/services/errors');

const RUN = crypto.randomUUID().slice(0, 8);
const userIds = [];
const sessionIds = [];

before(async () => {
  await migrate();
});

after(async () => {
  await pool.query('DELETE FROM lab_sessions WHERE id = ANY($1)', [sessionIds]); // bookings cascade
  await pool.query('DELETE FROM users WHERE id = ANY($1)', [userIds]);
  await pool.end();
});

async function newStudent() {
  const result = await pool.query(
    "INSERT INTO users (email, password_hash) VALUES ($1, 'not-used') RETURNING id",
    [`booking-${RUN}-${crypto.randomUUID()}@example.com`] // unique even when created in parallel
  );
  userIds.push(result.rows[0].id);
  return result.rows[0].id;
}

// daysFromToday: positive is upcoming, negative has already started.
async function newSession({ capacity = 5, daysFromToday = 7, name } = {}) {
  const result = await pool.query(
    `INSERT INTO lab_sessions (name, session_date, start_time, end_time, capacity)
     VALUES ($1, CURRENT_DATE + $2::int, '10:00', '12:00', $3) RETURNING id, name`,
    [name || `Booking test lab ${RUN} ${sessionIds.length}`, daysFromToday, capacity]
  );
  sessionIds.push(result.rows[0].id);
  return result.rows[0];
}

async function activeBookings({ userId, sessionId }) {
  const result = await pool.query(
    `SELECT count(*)::int AS n FROM bookings
      WHERE status = 'active' AND ($1::int IS NULL OR user_id = $1) AND ($2::int IS NULL OR lab_session_id = $2)`,
    [userId ?? null, sessionId ?? null]
  );
  return result.rows[0].n;
}

async function insertBookingDirectly(userId, sessionId, status = 'active') {
  await pool.query(
    `INSERT INTO bookings (user_id, lab_session_id, status, cancelled_at)
     VALUES ($1, $2, $3, CASE WHEN $3 = 'cancelled' THEN now() END)`,
    [userId, sessionId, status]
  );
}

test('AC-18 a student books an upcoming session and an active booking is saved', async () => {
  const student = await newStudent();
  const session = await newSession();

  const booking = await bookingService.createBooking(student, session.id);

  assert.equal(booking.labSessionId, session.id);
  assert.equal(booking.labSessionName, session.name);
  assert.equal(booking.status, 'active');
  assert.equal(await activeBookings({ userId: student, sessionId: session.id }), 1);
});

test('AC-19 booking a session that does not exist is refused with NotFoundError', async () => {
  const student = await newStudent();
  await assert.rejects(bookingService.createBooking(student, 2147483647), NotFoundError);
  assert.equal(await activeBookings({ userId: student }), 0);
});

test('AC-19 a student account that no longer exists cannot book', async () => {
  const session = await newSession();
  await assert.rejects(bookingService.createBooking(2147483647, session.id), NotFoundError);
  assert.equal(await activeBookings({ sessionId: session.id }), 0);
});

test('AC-20 booking a session that has already started is refused with SessionStartedError', async () => {
  const student = await newStudent();
  const session = await newSession({ daysFromToday: -1 });
  const refusal = bookingService.createBooking(student, session.id);
  await assert.rejects(refusal, SessionStartedError);
  await assert.rejects(refusal, ValidationError, 'a started session is invalid input, so it maps to 400');
  assert.equal(await activeBookings({ userId: student }), 0);
});

test('AC-20 a lab session id that is not a positive whole number is refused with ValidationError', async () => {
  const student = await newStudent();
  for (const bad of [undefined, null, 0, -1, 1.5, '3', 'abc', 2147483648]) {
    await assert.rejects(bookingService.createBooking(student, bad), ValidationError, String(bad));
  }
  assert.equal(await activeBookings({ userId: student }), 0);
});

test('AC-21 booking the same session twice is refused with AlreadyBookedError naming the session', async () => {
  const student = await newStudent();
  const session = await newSession();
  await bookingService.createBooking(student, session.id);

  await assert.rejects(bookingService.createBooking(student, session.id), (err) => {
    assert.ok(err instanceof AlreadyBookedError);
    assert.ok(err instanceof ConflictError, 'a duplicate is a conflict, so it maps to 409');
    assert.ok(err.message.includes(session.name), 'the message names the session');
    return true;
  });
  assert.equal(await activeBookings({ userId: student, sessionId: session.id }), 1);
});

test('AC-21 a cancelled booking does not block booking the same session again', async () => {
  const student = await newStudent();
  const session = await newSession();
  await insertBookingDirectly(student, session.id, 'cancelled');

  await bookingService.createBooking(student, session.id);
  assert.equal(await activeBookings({ userId: student, sessionId: session.id }), 1);
});

test('AC-22 a fourth upcoming booking is refused with TooManyBookingsError', async () => {
  const student = await newStudent();
  for (let i = 0; i < 3; i += 1) {
    await bookingService.createBooking(student, (await newSession()).id);
  }
  const fourth = await newSession();

  await assert.rejects(bookingService.createBooking(student, fourth.id), (err) => {
    assert.ok(err instanceof TooManyBookingsError);
    assert.ok(err instanceof ConflictError);
    return true;
  });
  assert.equal(await activeBookings({ userId: student }), 3);
});

test('AC-22 past and cancelled bookings do not count towards the three upcoming', async () => {
  const student = await newStudent();
  await insertBookingDirectly(student, (await newSession({ daysFromToday: -3 })).id);
  await insertBookingDirectly(student, (await newSession()).id, 'cancelled');
  await insertBookingDirectly(student, (await newSession()).id);
  await insertBookingDirectly(student, (await newSession()).id);

  await bookingService.createBooking(student, (await newSession()).id);
  assert.equal(await activeBookings({ userId: student }), 4, 'one past + three upcoming');
});

test('AC-23 booking a full session is refused with SessionFullError and nothing is saved', async () => {
  const session = await newSession({ capacity: 1 });
  await bookingService.createBooking(await newStudent(), session.id);
  const late = await newStudent();

  await assert.rejects(bookingService.createBooking(late, session.id), (err) => {
    assert.ok(err instanceof SessionFullError);
    assert.ok(err instanceof ConflictError);
    assert.ok(/full/i.test(err.message), 'the message says the session is full');
    return true;
  });
  assert.equal(await activeBookings({ userId: late }), 0);
  assert.equal(await activeBookings({ sessionId: session.id }), 1);
});

test('AC-23 cancelled bookings do not take a place', async () => {
  const session = await newSession({ capacity: 1 });
  await insertBookingDirectly(await newStudent(), session.id, 'cancelled');

  await bookingService.createBooking(await newStudent(), session.id);
  assert.equal(await activeBookings({ sessionId: session.id }), 1);
});

test('AC-24 simultaneous bookings for the last places never exceed capacity', async () => {
  const session = await newSession({ capacity: 2 });
  const students = await Promise.all(Array.from({ length: 6 }, () => newStudent()));

  const results = await Promise.allSettled(students.map((s) => bookingService.createBooking(s, session.id)));

  const succeeded = results.filter((r) => r.status === 'fulfilled');
  const refused = results.filter((r) => r.status === 'rejected');
  assert.equal(succeeded.length, 2);
  assert.equal(refused.length, 4);
  for (const r of refused) assert.ok(r.reason instanceof SessionFullError, String(r.reason));
  assert.equal(await activeBookings({ sessionId: session.id }), 2);
});

test('AC-24 one student booking two sessions at the same moment cannot pass the limit of three', async () => {
  const student = await newStudent();
  await insertBookingDirectly(student, (await newSession()).id);
  await insertBookingDirectly(student, (await newSession()).id);
  const [a, b] = [await newSession(), await newSession()];

  const results = await Promise.allSettled([
    bookingService.createBooking(student, a.id),
    bookingService.createBooking(student, b.id),
  ]);

  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.find((r) => r.status === 'rejected').reason instanceof TooManyBookingsError);
  assert.equal(await activeBookings({ userId: student }), 3);
});
