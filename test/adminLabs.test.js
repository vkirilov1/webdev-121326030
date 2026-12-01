'use strict';

// Administrators manage lab sessions: real HTTP, real database, real sign-in for each role.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startTestApp } = require('./helpers');

let t;
let admin;
let student;

before(async () => {
  t = await startTestApp();
  admin = await t.newSignedInAdmin();
  student = await t.newSignedInStudent();
});

after(async () => {
  await t.cleanup();
});

// A date n days from today, as YYYY-MM-DD.
function inDays(n) {
  return new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
}

function newInput(overrides = {}) {
  return {
    name: `Admin test lab ${crypto.randomUUID().slice(0, 8)}`,
    date: inDays(14),
    startTime: '14:00',
    endTime: '16:00',
    capacity: 10,
    ...overrides,
  };
}

async function create(input, who = admin) {
  const response = await t.request('POST', '/api/labs', { cookie: who?.cookie, body: input });
  const body = await response.json();
  if (response.status === 201) t.track(body.lab.id);
  return { status: response.status, body };
}

async function listedAs(who, id) {
  const { labs } = await (await t.request('GET', '/api/labs', { cookie: who.cookie })).json();
  return labs.find((l) => l.id === id);
}

async function row(id) {
  return (await t.pool.query(
    `SELECT name, to_char(session_date, 'YYYY-MM-DD') AS date, to_char(start_time, 'HH24:MI') AS start,
            to_char(end_time, 'HH24:MI') AS "end", capacity
       FROM lab_sessions WHERE id = $1`,
    [id]
  )).rows[0];
}

test('AC-11 an administrator creates a lab session: 201, students see it in the list, the row is stored', async () => {
  const input = newInput({ name: '  Biology Lab F  ' });

  const { status, body } = await create(input);

  assert.equal(status, 201);
  assert.equal(body.lab.name, 'Biology Lab F', 'the name is trimmed');
  assert.equal(body.lab.availablePlaces, 10);
  const listed = await listedAs(student, body.lab.id);
  assert.deepEqual(
    [listed.name, listed.date, listed.startTime, listed.endTime, listed.availablePlaces],
    ['Biology Lab F', input.date, '14:00', '16:00', 10]
  );
  assert.deepEqual(await row(body.lab.id), { name: 'Biology Lab F', date: input.date, start: '14:00', end: '16:00', capacity: 10 });
});

test('AC-12 an administrator edits a session: 200, the booking page shows the new details, the change is stored', async () => {
  const { body } = await create(newInput());
  const id = body.lab.id;
  const changed = newInput({ name: `Renamed lab ${id}`, date: inDays(20), startTime: '08:30', endTime: '10:00', capacity: 3 });

  const response = await t.request('PUT', `/api/labs/${id}`, { cookie: admin.cookie, body: changed });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).lab.name, changed.name);
  const listed = await listedAs(student, id);
  assert.deepEqual([listed.name, listed.date, listed.startTime, listed.capacity], [changed.name, changed.date, '08:30', 3]);
  assert.deepEqual(await row(id), { name: changed.name, date: changed.date, start: '08:30', end: '10:00', capacity: 3 });
});

test('AC-13 an administrator deletes a session: it is gone from the list and the database, with its bookings', async () => {
  const { body } = await create(newInput());
  const id = body.lab.id;
  assert.equal((await t.request('POST', '/api/bookings', { cookie: student.cookie, body: { labSessionId: id } })).status, 201);

  const response = await t.request('DELETE', `/api/labs/${id}`, { cookie: admin.cookie });

  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).deleted, { id, name: body.lab.name, removedBookings: 1 });
  assert.equal(await listedAs(student, id), undefined);
  assert.equal(await row(id), undefined);
  const bookings = await t.pool.query('SELECT count(*)::int AS n FROM bookings WHERE lab_session_id = $1', [id]);
  assert.equal(bookings.rows[0].n, 0);
  assert.equal((await t.request('DELETE', `/api/labs/${id}`, { cookie: admin.cookie })).status, 404, 'a second delete finds nothing');
});

test('AC-35 a student is refused with 403 for create, edit and delete, and nothing changes', async () => {
  const { body } = await create(newInput());
  const id = body.lab.id;
  const before = await row(id);

  const created = await create(newInput({ name: 'Student-made lab' }), student);
  const edited = await t.request('PUT', `/api/labs/${id}`, { cookie: student.cookie, body: newInput({ capacity: 1 }) });
  const deleted = await t.request('DELETE', `/api/labs/${id}`, { cookie: student.cookie });

  assert.deepEqual([created.status, edited.status, deleted.status], [403, 403, 403]);
  assert.equal(created.body.error, 'Only administrators can manage lab sessions.');
  assert.deepEqual(await row(id), before);
  const made = await t.pool.query("SELECT count(*)::int AS n FROM lab_sessions WHERE name = 'Student-made lab'");
  assert.equal(made.rows[0].n, 0);
});

test('AC-35 without signing in, create, edit and delete are refused with 401 before anything is checked', async () => {
  for (const [method, path] of [['POST', '/api/labs'], ['PUT', '/api/labs/1'], ['DELETE', '/api/labs/1'], ['PUT', '/api/labs/abc']]) {
    assert.equal((await t.request(method, path, { body: { name: 'x' } })).status, 401, `${method} ${path}`);
  }
});

test('AC-36 invalid session details are refused with 400 naming the problem, and nothing is stored', async () => {
  const cases = [
    [{ name: '' }, /name/],
    [{ name: 'x'.repeat(101) }, /name/],
    [{ date: '2026-02-30' }, /date/],
    [{ date: '14.12.2026' }, /date/],
    [{ date: inDays(-2) }, /past/],
    [{ startTime: '25:00' }, /startTime/],
    [{ endTime: 'noon' }, /endTime/],
    [{ startTime: '16:00', endTime: '15:00' }, /after startTime/],
    [{ startTime: '16:00', endTime: '16:00' }, /after startTime/],
    [{ capacity: 0 }, /capacity/],
    [{ capacity: 501 }, /capacity/],
    [{ capacity: '10' }, /capacity/],
    [{ capacity: 2.5 }, /capacity/],
  ];
  for (const [override, message] of cases) {
    const input = newInput(override);
    const { status, body } = await create(input);
    assert.equal(status, 400, JSON.stringify(override));
    assert.match(body.error, message, JSON.stringify(override));
  }
  const noBody = await t.request('POST', '/api/labs', { cookie: admin.cookie });
  assert.equal(noBody.status, 400);
  const badId = await t.request('PUT', '/api/labs/abc', { cookie: admin.cookie, body: newInput() });
  assert.equal(badId.status, 400);
  const leftovers = await t.pool.query("SELECT count(*)::int AS n FROM lab_sessions WHERE name LIKE 'Admin test lab %' AND capacity IN (0, 501)");
  assert.equal(leftovers.rows[0].n, 0);
});

test('AC-37 a second session with the same name, date and start time is refused with 409, on create and on edit', async () => {
  const first = newInput();
  await create(first);
  const again = await create({ ...first, endTime: '17:00' });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'DuplicateSessionError');

  const { body } = await create(newInput());
  const clash = await t.request('PUT', `/api/labs/${body.lab.id}`, { cookie: admin.cookie, body: first });
  assert.equal(clash.status, 409);
});

test('AC-37 capacity cannot be lowered below the active bookings (409); down to exactly that many is fine', async () => {
  const { body } = await create(newInput({ capacity: 5 }));
  const id = body.lab.id;
  for (let i = 0; i < 2; i += 1) {
    const s = await t.newSignedInStudent();
    assert.equal((await t.request('POST', '/api/bookings', { cookie: s.cookie, body: { labSessionId: id } })).status, 201);
  }
  const input = { name: body.lab.name, date: body.lab.date, startTime: '14:00', endTime: '16:00' };

  const tooLow = await t.request('PUT', `/api/labs/${id}`, { cookie: admin.cookie, body: { ...input, capacity: 1 } });
  assert.equal(tooLow.status, 409);
  assert.equal((await tooLow.json()).code, 'CapacityBelowBookingsError');
  assert.equal((await row(id)).capacity, 5);

  const exact = await t.request('PUT', `/api/labs/${id}`, { cookie: admin.cookie, body: { ...input, capacity: 2 } });
  assert.equal(exact.status, 200);
  assert.equal((await exact.json()).lab.availablePlaces, 0);
});

test('AC-12 editing or deleting a session that does not exist is 404', async () => {
  assert.equal((await t.request('PUT', '/api/labs/2147483647', { cookie: admin.cookie, body: newInput() })).status, 404);
  assert.equal((await t.request('DELETE', '/api/labs/2147483647', { cookie: admin.cookie })).status, 404);
});

test('AC-35 the /admin page: visitors go to /login, students back to /labs, admins get the page', async () => {
  const visitor = await t.request('GET', '/admin');
  assert.equal(visitor.status, 302);
  assert.equal(visitor.headers.get('location'), '/login');

  const asStudent = await t.request('GET', '/admin.html', { cookie: student.cookie });
  assert.equal(asStudent.status, 302);
  assert.equal(asStudent.headers.get('location'), '/labs');

  const asAdmin = await t.request('GET', '/admin', { cookie: admin.cookie });
  assert.equal(asAdmin.status, 200);
  assert.equal(asAdmin.headers.get('cache-control'), 'no-store');
  assert.match(await asAdmin.text(), /Manage lab sessions/);
});

test('AC-11 AC-12 AC-13 the admin page script creates, edits and deletes through the API and confirms each', async () => {
  const script = await (await t.request('GET', '/js/admin.js')).text();
  assert.match(script, /callApi\('POST', '\/api\/labs', input\)/);
  assert.match(script, /callApi\('PUT', `\/api\/labs\/\$\{editing\.id\}`, input\)/);
  assert.match(script, /callApi\('DELETE', `\/api\/labs\/\$\{lab\.id\}`\)/);
  assert.match(script, /window\.confirm\(deleteQuestion\(lab\)\)/);

  const ui = require('../public/js/ui');
  const lab = { name: 'Physics Lab B', date: '2026-12-09', startTime: '13:00', endTime: '15:00', capacity: 8, availablePlaces: 6 };
  assert.equal(ui.sessionSavedMessage(lab, false), 'Created Physics Lab B on 2026-12-09, 13:00–15:00 with 8 places.');
  assert.equal(ui.sessionSavedMessage(lab, true), 'Saved Physics Lab B on 2026-12-09, 13:00–15:00 with 8 places.');
  assert.match(ui.deleteQuestion(lab), /Its 2 active bookings will be removed too/);
  assert.doesNotMatch(ui.deleteQuestion({ ...lab, availablePlaces: 8 }), /bookings/);
  assert.match(ui.deleteQuestion({ ...lab, availablePlaces: 7 }), /Its 1 active booking will/);
  assert.equal(ui.deletedMessage({ name: 'X', removedBookings: 0 }), 'Deleted X.');
  assert.equal(ui.deletedMessage({ name: 'X', removedBookings: 1 }), 'Deleted X and its 1 active booking.');
  assert.equal(ui.deletedMessage({ name: 'X', removedBookings: 3 }), 'Deleted X and its 3 active bookings.');

  const ok = { name: 'Lab', date: '2026-12-09', startTime: '10:00', endTime: '12:00', capacity: 5 };
  assert.equal(ui.validateSessionForm(ok), '');
  assert.equal(ui.validateSessionForm({ ...ok, name: ' ' }), 'Enter a name.');
  assert.equal(ui.validateSessionForm({ ...ok, name: 'x'.repeat(101) }), 'Keep the name under 100 characters.');
  assert.equal(ui.validateSessionForm({ ...ok, date: '' }), 'Choose a date.');
  assert.equal(ui.validateSessionForm({ ...ok, endTime: '' }), 'Choose a start and an end time.');
  assert.equal(ui.validateSessionForm({ ...ok, endTime: '09:00' }), 'The end time must be after the start time.');
  assert.equal(ui.validateSessionForm({ ...ok, capacity: NaN }), 'Places must be a whole number from 1 to 500.');
});

test('AC-11 the Admin link is in the nav of the student pages, hidden until the user is known to be an admin', async () => {
  for (const page of ['/labs', '/bookings']) {
    const html = await (await t.request('GET', page, { cookie: student.cookie })).text();
    assert.match(html, /<a id="admin-link" href="\/admin" hidden>Admin<\/a>/, page);
  }
  const me = await (await t.request('GET', '/api/auth/me', { cookie: admin.cookie })).json();
  assert.equal(me.user.role, 'admin');
});

test('AC-38 an administrator is sent from My bookings back to /labs; students still get the page', async () => {
  for (const path of ['/bookings', '/bookings.html']) {
    const response = await t.request('GET', path, { cookie: admin.cookie });
    assert.equal(response.status, 302, path);
    assert.equal(response.headers.get('location'), '/labs', path);
  }
  assert.equal((await t.request('GET', '/bookings', { cookie: student.cookie })).status, 200);
});

test('AC-38 an administrator\'s screens offer no booking: no Book buttons, no suggestion box, no My bookings link', async () => {
  const ui = require('../public/js/ui');
  assert.equal(ui.canBook({ role: 'admin' }), false);
  assert.equal(ui.canBook({ role: 'student' }), true);
  assert.equal(ui.canBook(null), true, 'unknown user: the student view; the server still refuses an admin');

  const labs = await (await t.request('GET', '/js/labs.js')).text();
  assert.match(labs, /bookingAllowed = canBook\(user\)/);
  assert.match(labs, /if \(bookingAllowed\) item\.append\(button\)/);
  assert.match(labs, /getElementById\('suggest'\)\.hidden = !bookingAllowed/);
  const uiScript = await (await t.request('GET', '/js/ui.js')).text();
  assert.match(uiScript, /bookingsLink\.hidden = admin/);

  const labsPage = await (await t.request('GET', '/labs', { cookie: admin.cookie })).text();
  assert.match(labsPage, /<a id="my-bookings-link" href="\/bookings">My bookings<\/a>/);
  const adminPage = await (await t.request('GET', '/admin', { cookie: admin.cookie })).text();
  assert.doesNotMatch(adminPage, /My bookings/);
});
