'use strict';

// The booking screens. Pages are fetched over HTTP like a browser would; what the student is
// shown comes from public/js/ui.js, which is run here on real replies from the real API.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startTestApp } = require('./helpers');
const ui = require('../public/js/ui');
const { SOFIA_NOW } = require('../src/data/clock');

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

// A session from `startsAgo` minutes ago (negative: in the future) to `endsIn` minutes from now,
// in Sofia time, with a booking inserted directly (the API refuses to book a started session).
async function bookingAround(student, startsAgo, endsIn) {
  const session = await t.pool.query(
    `INSERT INTO lab_sessions (name, session_date, start_time, end_time, capacity)
     SELECT $1, (${SOFIA_NOW} - make_interval(mins => $2))::date,
            (${SOFIA_NOW} - make_interval(mins => $2))::time, (${SOFIA_NOW} + make_interval(mins => $3))::time, 5
     RETURNING id`,
    [`Around-now lab ${crypto.randomUUID().slice(0, 8)}`, startsAgo, endsIn]
  );
  t.track(session.rows[0].id);
  await t.pool.query('INSERT INTO bookings (user_id, lab_session_id) VALUES ($1, $2)', [student.id, session.rows[0].id]);
  return session.rows[0].id;
}

test('AC-28 a booking whose session is in progress shows no Cancel button but says why, under Upcoming', async () => {
  const student = await t.newSignedInStudent();
  const sessionId = await bookingAround(student, 1, 1); // started a minute ago, ends in a minute
  const booking = (await myBookings(student)).find((b) => b.labSessionId === sessionId);
  assert.deepEqual([booking.hasStarted, booking.hasEnded], [true, false]);
  assert.deepEqual(ui.cancelAction(booking), { canCancel: false, note: 'In progress, can no longer be cancelled' });
  assert.deepEqual(ui.splitBookings([booking]).upcoming, [booking], 'still under Upcoming while it runs');
});

test('AC-42 a booking whose session has ended moves to Previous, marked Finished or Cancelled', async () => {
  const student = await t.newSignedInStudent();
  const ended = await t.newSession({ daysFromToday: -1 });
  const endedCancelled = await t.newSession({ daysFromToday: -2 });
  const upcoming = await t.newSession({ daysFromToday: 3 });
  const upcomingCancelled = await t.newSession({ daysFromToday: 4 });
  const insert = (sessionId, status) => t.pool.query(
    `INSERT INTO bookings (user_id, lab_session_id, status, cancelled_at)
     VALUES ($1, $2, $3, CASE WHEN $3 = 'cancelled' THEN now() END)`,
    [student.id, sessionId, status]
  );
  await insert(ended.id, 'active');
  await insert(endedCancelled.id, 'cancelled');
  await insert(upcoming.id, 'active');
  await insert(upcomingCancelled.id, 'cancelled');

  const { upcoming: first, previous } = ui.splitBookings(await myBookings(student));

  assert.deepEqual(first.map((b) => b.labSessionId), [upcoming.id, upcomingCancelled.id], 'soonest first');
  assert.deepEqual(previous.map((b) => b.labSessionId), [ended.id, endedCancelled.id], 'most recent first');
  assert.deepEqual(previous.map((b) => ui.cancelAction(b).note), ['Finished', 'Cancelled']);
  assert.ok(previous.every((b) => !ui.cancelAction(b).canCancel), 'nothing under Previous can be cancelled');
});

test('AC-42 a session that ended a minute ago is Previous; one that ends in a minute is not', async () => {
  const student = await t.newSignedInStudent();
  const justEnded = await bookingAround(student, 3, -1); // the end is one minute in the past
  const nearlyOver = await bookingAround(student, 3, 1); // short windows: no crossing midnight except in its first minutes
  const mine = await myBookings(student);
  assert.equal(mine.find((b) => b.labSessionId === justEnded).hasEnded, true);
  assert.equal(mine.find((b) => b.labSessionId === nearlyOver).hasEnded, false);
});

test('AC-42 My bookings has Upcoming and Previous tabs, and each says something when it is empty', async () => {
  const student = await t.newSignedInStudent();
  const html = await (await t.request('GET', '/bookings', { cookie: student.cookie })).text();
  assert.match(html, /role="tablist"/);
  assert.match(html, /id="tab-upcoming"[^>]*role="tab"[^>]*aria-selected="true"/);
  assert.match(html, /id="tab-previous"[^>]*role="tab"[^>]*aria-selected="false"/);
  const script = await (await t.request('GET', '/js/bookings.js')).text();
  assert.match(script, /const groups = splitBookings\(lastBookings\)/);
  assert.match(script, /window\.location\.hash === '#previous'/);

  assert.equal(ui.emptyTabMessage('upcoming', 0), 'You have no bookings yet.');
  assert.equal(ui.emptyTabMessage('upcoming', 3), 'You have no upcoming bookings.');
  assert.match(ui.emptyTabMessage('previous', 3), /moves here once its session has ended/);
});

test('AC-24 a busy database is shown as a readable message, and unknown failures as a general one', () => {
  assert.equal(ui.describeFailure(503, { error: 'x', code: 'DatabaseBusyError' }), ui.BUSY_MESSAGE);
  assert.equal(ui.describeFailure(500, { error: 'stack trace' }), 'Something went wrong. Please try again.');
  assert.equal(ui.describeFailure(400, null), 'Something went wrong. Please try again.');
  assert.equal(ui.describeFailure(403, { error: 'You can only cancel your own bookings.' }), 'You can only cancel your own bookings.');
});

test('AC-43 a session that has ended leaves /labs for everyone and is under Previous for each student who booked it', async () => {
  const ana = await t.newSignedInStudent();
  const boris = await t.newSignedInStudent();
  const other = await t.newSignedInStudent();
  const ended = await t.newSession({ daysFromToday: -1 });
  const upcoming = await t.newSession({ daysFromToday: 2 });
  for (const s of [ana, boris]) {
    await t.pool.query('INSERT INTO bookings (user_id, lab_session_id) VALUES ($1, $2)', [s.id, ended.id]);
  }

  const { labs } = await (await t.request('GET', '/api/labs', { cookie: other.cookie })).json();
  assert.equal(labs.find((l) => l.id === ended.id).hasEnded, true, 'the API still knows the session, marked ended');
  const shown = ui.availableLabs(labs).map((l) => l.id);
  assert.ok(!shown.includes(ended.id), 'gone from /labs');
  assert.ok(shown.includes(upcoming.id), 'the upcoming one is still offered');

  for (const s of [ana, boris]) {
    const { previous, upcoming: first } = ui.splitBookings(await myBookings(s));
    assert.deepEqual(previous.map((b) => b.labSessionId), [ended.id], 'under their own Previous');
    assert.equal(first.length, 0);
  }
  assert.equal((await myBookings(other)).length, 0, 'a student who did not book it sees it nowhere');
});

test('AC-43 a session in progress stays on /labs, can no longer be booked, and tells its students they hold a place', async () => {
  const student = await t.newSignedInStudent();
  const sessionId = await bookingAround(student, 1, 1); // started a minute ago, ends in a minute
  const { labs } = await (await t.request('GET', '/api/labs', { cookie: student.cookie })).json();
  const lab = labs.find((l) => l.id === sessionId);
  assert.deepEqual([lab.hasStarted, lab.hasEnded], [true, false]);
  assert.ok(ui.availableLabs(labs).some((l) => l.id === sessionId), 'still listed while it runs');

  assert.deepEqual(ui.bookAction(lab, new Set([sessionId])), { label: 'Booked, in progress', disabled: true });
  assert.deepEqual(ui.bookAction(lab, new Set()), { label: 'Started', disabled: true });
  assert.deepEqual(ui.bookAction({ ...lab, hasStarted: false }, new Set([sessionId])), { label: 'Booked', disabled: true });
});

test('AC-43 the /labs script lists only available sessions; the admin page lists all, with where each stands', async () => {
  const labsScript = await (await t.request('GET', '/js/labs.js')).text();
  assert.match(labsScript, /const labs = availableLabs\(labsResult\.data\.labs\)/);
  const adminScript = await (await t.request('GET', '/js/admin.js')).text();
  assert.match(adminScript, /detail\('Status', sessionPhase\(lab\)\)/);
  assert.equal(ui.sessionPhase({ hasStarted: false, hasEnded: false }), 'Upcoming');
  assert.equal(ui.sessionPhase({ hasStarted: true, hasEnded: false }), 'In progress');
  assert.equal(ui.sessionPhase({ hasStarted: true, hasEnded: true }), 'Ended');
});
