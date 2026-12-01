'use strict';

// API tests: real HTTP requests against the real app and database.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const { errorHandler } = require('../src/app');
const { DatabaseBusyError } = require('../src/data/errors');

let t;

before(async () => {
  t = await startTestApp();
});

after(async () => {
  await t.cleanup();
});

async function activeBookings({ userId, sessionId }) {
  const result = await t.pool.query(
    `SELECT count(*)::int AS n FROM bookings
      WHERE status = 'active' AND ($1::int IS NULL OR user_id = $1) AND ($2::int IS NULL OR lab_session_id = $2)`,
    [userId ?? null, sessionId ?? null]
  );
  return result.rows[0].n;
}

function book(student, labSessionId) {
  return t.request('POST', '/api/bookings', { cookie: student.cookie, body: { labSessionId } });
}

test('AC-27 booking without signing in is refused with 401 and nothing is saved', async () => {
  const session = await t.newSession();
  const response = await t.request('POST', '/api/bookings', { body: { labSessionId: session.id } });
  assert.equal(response.status, 401);
  assert.equal(await activeBookings({ sessionId: session.id }), 0);
});

test('AC-27 the 401 comes before any check: an invalid body without a session is still 401, not 400', async () => {
  const response = await t.request('POST', '/api/bookings', { body: { labSessionId: 'nonsense' } });
  assert.equal(response.status, 401);
});

test('AC-27 listing bookings without signing in is refused with 401', async () => {
  assert.equal((await t.request('GET', '/api/bookings')).status, 401);
});

test('AC-18 a signed-in student books an upcoming session: 201, the booking in the body, an active row saved', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession();

  const response = await book(student, session.id);

  assert.equal(response.status, 201);
  const { booking } = await response.json();
  assert.equal(booking.labSessionId, session.id);
  assert.equal(booking.labSessionName, session.name);
  assert.equal(booking.status, 'active');
  assert.equal(await activeBookings({ userId: student.id, sessionId: session.id }), 1);
});

test('AC-19 booking a session that does not exist is refused with 404', async () => {
  const student = await t.newSignedInStudent();
  const response = await book(student, 2147483647);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).code, 'NotFoundError');
  assert.equal(await activeBookings({ userId: student.id }), 0);
});

test('AC-20 booking a session that has already started is refused with 400', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession({ daysFromToday: -1 });
  const response = await book(student, session.id);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'SessionStartedError');
  assert.equal(await activeBookings({ userId: student.id }), 0);
});

test('AC-20 a missing or invalid lab session id is refused with 400', async () => {
  const student = await t.newSignedInStudent();
  for (const body of [{}, { labSessionId: '3' }, { labSessionId: -1 }, { labSessionId: 1.5 }]) {
    const response = await t.request('POST', '/api/bookings', { cookie: student.cookie, body });
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  const noBody = await t.request('POST', '/api/bookings', { cookie: student.cookie });
  assert.equal(noBody.status, 400, 'no body at all');
  const badJson = await t.request('POST', '/api/bookings', { cookie: student.cookie, raw: '{"labSessionId":' });
  assert.equal(badJson.status, 400, 'malformed JSON');
  assert.equal(await activeBookings({ userId: student.id }), 0);
});

test('AC-21 booking the same session twice is refused with 409 naming the session', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession();
  assert.equal((await book(student, session.id)).status, 201);

  const response = await book(student, session.id);

  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.code, 'AlreadyBookedError');
  assert.ok(body.error.includes(session.name), 'the error names the session');
  assert.equal(await activeBookings({ userId: student.id, sessionId: session.id }), 1);
});

test('AC-22 a fourth upcoming booking is refused with 409', async () => {
  const student = await t.newSignedInStudent();
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await book(student, (await t.newSession()).id)).status, 201);
  }
  const response = await book(student, (await t.newSession()).id);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'TooManyBookingsError');
  assert.equal(await activeBookings({ userId: student.id }), 3);
});

test('AC-23 booking a full session is refused with 409 saying it is full', async () => {
  const session = await t.newSession({ capacity: 1 });
  assert.equal((await book(await t.newSignedInStudent(), session.id)).status, 201);
  const late = await t.newSignedInStudent();

  const response = await book(late, session.id);

  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.code, 'SessionFullError');
  assert.match(body.error, /full/i);
  assert.equal(await activeBookings({ userId: late.id }), 0);
});

test('AC-8 AC-24 simultaneous HTTP bookings for the last places: exactly capacity succeed, the rest get 409', async () => {
  const session = await t.newSession({ capacity: 2 });
  const students = await Promise.all(Array.from({ length: 6 }, () => t.newSignedInStudent()));

  const statuses = (await Promise.all(students.map((s) => book(s, session.id)))).map((r) => r.status);

  assert.equal(statuses.filter((s) => s === 201).length, 2);
  assert.equal(statuses.filter((s) => s === 409).length, 4);
  assert.equal(await activeBookings({ sessionId: session.id }), 2);
});

test('AC-24 a database timeout reaches the client as 503 with Retry-After, not 500', () => {
  const sent = {};
  const res = {
    status(code) { sent.status = code; return this; },
    set(name, value) { sent[name] = value; return this; },
    json(body) { sent.body = body; return this; },
  };
  errorHandler(new DatabaseBusyError({ code: '55P03' }), {}, res, () => {});
  assert.equal(sent.status, 503);
  assert.equal(sent['Retry-After'], '2');
  assert.equal(sent.body.code, 'DatabaseBusyError');
});

test('AC-10 a student sees only their own bookings', async () => {
  const ana = await t.newSignedInStudent();
  const boris = await t.newSignedInStudent();
  const session = await t.newSession();
  const anaBooking = (await (await book(ana, session.id)).json()).booking;
  const borisBooking = (await (await book(boris, session.id)).json()).booking;

  const response = await t.request('GET', '/api/bookings', { cookie: ana.cookie });

  assert.equal(response.status, 200);
  const ids = (await response.json()).bookings.map((b) => b.id);
  assert.deepEqual(ids, [anaBooking.id]);
  assert.ok(!ids.includes(borisBooking.id));
});

test('AC-10 a student\'s list shows each booking with its session, date, time slot and status', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession();
  await book(student, session.id);

  const { bookings } = await (await t.request('GET', '/api/bookings', { cookie: student.cookie })).json();

  assert.equal(bookings.length, 1);
  assert.equal(bookings[0].labSessionName, session.name);
  assert.match(bookings[0].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(bookings[0].startTime, '10:00');
  assert.equal(bookings[0].endTime, '12:00');
  assert.equal(bookings[0].status, 'active');
});

test('AC-5 available places on /api/labs drop with each active booking and ignore cancelled ones', async () => {
  const session = await t.newSession({ capacity: 3 });
  const student = await t.newSignedInStudent();
  const placesNow = async () =>
    (await (await t.request('GET', '/api/labs', { cookie: student.cookie })).json()).labs.find((l) => l.id === session.id)
      .availablePlaces;

  assert.equal(await placesNow(), 3);
  await book(student, session.id);
  assert.equal(await placesNow(), 2);

  await t.pool.query(
    "UPDATE bookings SET status = 'cancelled', cancelled_at = now() WHERE user_id = $1 AND lab_session_id = $2",
    [student.id, session.id]
  );
  assert.equal(await placesNow(), 3, 'a cancelled booking gives its place back');
});

function cancel(student, bookingId) {
  return t.request('DELETE', `/api/bookings/${bookingId}`, { cookie: student?.cookie });
}

async function statusOf(bookingId) {
  return (await t.pool.query('SELECT status FROM bookings WHERE id = $1', [bookingId])).rows[0].status;
}

test('AC-27 cancelling without signing in is refused with 401 and the booking stays active', async () => {
  const student = await t.newSignedInStudent();
  const { booking } = await (await book(student, (await t.newSession()).id)).json();

  assert.equal((await cancel(null, booking.id)).status, 401);
  assert.equal((await cancel(null, 'nonsense')).status, 401, '401 before the id is even checked');
  assert.equal(await statusOf(booking.id), 'active');
});

test('AC-25 a student cancels their own booking: 204, marked cancelled, the place is available again', async () => {
  const session = await t.newSession({ capacity: 1 });
  const student = await t.newSignedInStudent();
  const { booking } = await (await book(student, session.id)).json();

  const response = await cancel(student, booking.id);

  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
  assert.equal(await statusOf(booking.id), 'cancelled');
  const mine = (await (await t.request('GET', '/api/bookings', { cookie: student.cookie })).json()).bookings;
  assert.equal(mine.find((b) => b.id === booking.id).status, 'cancelled', 'the list shows it as cancelled');
  assert.equal((await book(await t.newSignedInStudent(), session.id)).status, 201, 'someone else can take the place');
});

test('AC-25 cancelling the same booking twice is refused with 409', async () => {
  const student = await t.newSignedInStudent();
  const { booking } = await (await book(student, (await t.newSession()).id)).json();
  assert.equal((await cancel(student, booking.id)).status, 204);

  const response = await cancel(student, booking.id);

  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'AlreadyCancelledError');
});

test('AC-26 cancelling another student\'s booking is refused with 403 and that booking stays active', async () => {
  const owner = await t.newSignedInStudent();
  const other = await t.newSignedInStudent();
  const { booking } = await (await book(owner, (await t.newSession()).id)).json();

  const response = await cancel(other, booking.id);

  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, 'NotYourBookingError');
  assert.equal(await statusOf(booking.id), 'active');
});

test('AC-9 cancelling an unknown booking is 404, and an invalid booking id is 400', async () => {
  const student = await t.newSignedInStudent();
  const unknown = await cancel(student, 2147483647);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).code, 'NotFoundError');
  for (const id of ['abc', '1.5', '-1', '0', '99999999999']) {
    assert.equal((await cancel(student, id)).status, 400, id);
  }
});

test('AC-28 cancelling a booking for a session that has started is refused with 400 and it stays active', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession({ daysFromToday: -1 });
  const bookingId = (await t.pool.query(
    'INSERT INTO bookings (user_id, lab_session_id) VALUES ($1, $2) RETURNING id', [student.id, session.id]
  )).rows[0].id; // inserted directly: the API would refuse to book a started session

  const response = await cancel(student, bookingId);

  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.code, 'CancelAfterStartError');
  assert.match(body.error, /can no longer be cancelled/);
  assert.equal(await statusOf(bookingId), 'active');
});

test('AC-38 an administrator who tries to book is refused with 403 and nothing is saved', async () => {
  const admin = await t.newSignedInAdmin();
  const session = await t.newSession();

  const response = await book(admin, session.id);

  assert.equal(response.status, 403);
  const body = await response.json();
  assert.equal(body.code, 'StudentsOnlyError');
  assert.equal(body.error, 'Only students can book lab sessions.');
  assert.equal(await activeBookings({ sessionId: session.id }), 0);
});
