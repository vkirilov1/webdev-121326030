'use strict';

// The booking screens. Pages are fetched over HTTP like a browser would; what the student is
// shown comes from public/js/ui.js, which is run here on real replies from the real API.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const ui = require('../public/js/ui');

let t;

before(async () => {
  t = await startTestApp();
});

after(async () => {
  await t.cleanup();
});

async function json(response) {
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}

function book(student, labSessionId) {
  return t.request('POST', '/api/bookings', { cookie: student.cookie, body: { labSessionId } });
}

async function labOnList(student, sessionId) {
  const { labs } = await (await t.request('GET', '/api/labs', { cookie: student.cookie })).json();
  return labs.find((l) => l.id === sessionId);
}

async function myBookings(student) {
  return (await (await t.request('GET', '/api/bookings', { cookie: student.cookie })).json()).bookings;
}

test('AC-1 a visitor who opens My bookings without signing in is redirected to /login with no booking information', async () => {
  for (const path of ['/bookings', '/bookings.html']) {
    const response = await t.request('GET', path);
    assert.equal(response.status, 302, path);
    assert.equal(response.headers.get('location'), '/login', path);
    assert.doesNotMatch(await response.text(), /My bookings/, path);
  }
});

test('AC-10 a signed-in student gets the My bookings page, and it is not cacheable', async () => {
  const student = await t.newSignedInStudent();
  const response = await t.request('GET', '/bookings', { cookie: student.cookie });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const html = await response.text();
  assert.match(html, /<h2>My bookings<\/h2>/);
  assert.match(html, /src="\/js\/ui\.js"[\s\S]*src="\/js\/bookings\.js"/, 'ui.js loads before the page script');
});

test('AC-6 booking from /labs: the Book button is offered, the student sees a confirmation naming the session, a row is saved', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession();
  const lab = await labOnList(student, session.id);
  assert.deepEqual(ui.bookAction(lab, new Set()), { label: 'Book', disabled: false });

  const reply = await json(await book(student, session.id));

  assert.equal(reply.status, 201);
  const message = ui.bookedMessage(lab);
  assert.ok(message.startsWith(`Booked ${session.name} on `), message);
  assert.match(message, /10:00–12:00/);
  const mine = await myBookings(student);
  assert.equal(mine.length, 1);
  const bookedIds = new Set(mine.filter((b) => b.status === 'active').map((b) => b.labSessionId));
  assert.deepEqual(ui.bookAction(lab, bookedIds), { label: 'Booked', disabled: true }, 'cannot book it again');
});

test('AC-6 the /labs script books through the API and shows the confirmation', async () => {
  const script = await (await t.request('GET', '/js/labs.js')).text();
  assert.match(script, /callApi\('POST', '\/api\/bookings', \{ labSessionId: lab\.id \}\)/);
  assert.match(script, /showMessage\(notice, bookedMessage\(lab\), 'success'\)/);
  assert.match(script, /showMessage\(notice, result\.message, 'error'\)/);
});

test('AC-7 a full session shows a disabled Full button, and booking it anyway shows a message saying it is full', async () => {
  const session = await t.newSession({ capacity: 1 });
  assert.equal((await book(await t.newSignedInStudent(), session.id)).status, 201);
  const late = await t.newSignedInStudent();
  const lab = await labOnList(late, session.id);
  assert.deepEqual(ui.bookAction(lab, new Set()), { label: 'Full', disabled: true });

  const reply = await json(await book(late, session.id)); // e.g. a page loaded before it filled up

  assert.equal(reply.status, 409);
  const shown = ui.describeFailure(reply.status, reply.body);
  assert.equal(shown, `${session.name} is full.`);
  assert.equal((await myBookings(late)).length, 0, 'no booking record is created');
});

test('AC-20 a session that has started shows a disabled Started button', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession({ daysFromToday: -1 });
  const lab = await labOnList(student, session.id);
  assert.equal(lab.hasStarted, true);
  assert.deepEqual(ui.bookAction(lab, new Set()), { label: 'Started', disabled: true });
  assert.equal((await labOnList(student, (await t.newSession()).id)).hasStarted, false);
});

test('AC-9 cancelling from My bookings: Cancel is offered, the student sees a cancellation message, the row is marked cancelled', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession();
  await book(student, session.id);
  const [booking] = await myBookings(student);
  assert.equal(ui.cancelAction(booking).canCancel, true);

  const reply = await json(await t.request('DELETE', `/api/bookings/${booking.id}`, { cookie: student.cookie }));

  assert.equal(reply.status, 204);
  assert.equal(ui.cancelledMessage(booking), `Your booking for ${session.name} on ${booking.date}, 10:00–12:00 is cancelled.`);
  const [after] = await myBookings(student);
  assert.equal(after.status, 'cancelled');
  assert.deepEqual(ui.cancelAction(after), { canCancel: false, note: 'Cancelled' });
});

test('AC-9 the My bookings script cancels through the API, after asking, and shows the message', async () => {
  const script = await (await t.request('GET', '/js/bookings.js')).text();
  assert.match(script, /window\.confirm\(/);
  assert.match(script, /callApi\('DELETE', `\/api\/bookings\/\$\{booking\.id\}`\)/);
  assert.match(script, /showMessage\(notice, cancelledMessage\(booking\), 'success'\)/);
});

test('AC-28 a booking whose session has started shows no Cancel button but says why', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession({ daysFromToday: -1 });
  await t.pool.query('INSERT INTO bookings (user_id, lab_session_id) VALUES ($1, $2)', [student.id, session.id]);
  const [booking] = await myBookings(student);
  assert.equal(booking.hasStarted, true);
  assert.deepEqual(ui.cancelAction(booking), { canCancel: false, note: 'Started, can no longer be cancelled' });
});

test('AC-24 a busy database is shown as a readable message, and unknown failures as a general one', () => {
  assert.equal(ui.describeFailure(503, { error: 'x', code: 'DatabaseBusyError' }), ui.BUSY_MESSAGE);
  assert.equal(ui.describeFailure(500, { error: 'stack trace' }), 'Something went wrong. Please try again.');
  assert.equal(ui.describeFailure(400, null), 'Something went wrong. Please try again.');
  assert.equal(ui.describeFailure(403, { error: 'You can only cancel your own bookings.' }), 'You can only cancel your own bookings.');
});
