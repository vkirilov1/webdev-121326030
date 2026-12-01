'use strict';

// POST /api/recommendations over real HTTP and a real database, with a fake model client.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');

// The fake model picks whatever session the test tells it to, plus one id that does not exist.
const fakeModel = {
  name: 'Fake model',
  pick: [],
  prompts: [],
  async generateJson(prompt) {
    this.prompts.push(prompt);
    return { suggestions: [{ id: 2147483647, reason: 'invented' }, ...this.pick.map((id) => ({ id, reason: 'fits' }))] };
  },
};

let t;

before(async () => {
  t = await startTestApp({ modelClient: fakeModel });
});

after(async () => {
  await t.cleanup();
});

function suggest(student, request) {
  return t.request('POST', '/api/recommendations', { cookie: student?.cookie, body: { request } });
}

test('AC-32 asking for suggestions without signing in is refused with 401', async () => {
  const response = await suggest(null, 'anything');
  assert.equal(response.status, 401);
});

test('AC-32 an empty or too long request is refused with 400', async () => {
  const student = await t.newSignedInStudent();
  for (const request of ['', 'x'.repeat(301), undefined]) {
    const response = await suggest(student, request);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'ValidationError');
  }
});

test('AC-29 a signed-in student gets the model\'s suggestions, only real bookable sessions, with reasons', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession({ capacity: 4 });
  fakeModel.pick = [session.id];

  const response = await suggest(student, 'an API test lab next week');

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.source, 'model');
  assert.deepEqual(body.suggestions.map((s) => s.id), [session.id], 'the invented id is gone');
  assert.equal(body.suggestions[0].name, session.name);
  assert.equal(body.suggestions[0].availablePlaces, 4);
  assert.equal(body.suggestions[0].reason, 'fits');
  assert.ok(fakeModel.prompts.at(-1).includes(session.name), 'the model saw the real session list');
});

test('AC-31 asking for suggestions never creates a booking; booking a suggestion goes through the booking rules', async () => {
  const student = await t.newSignedInStudent();
  const session = await t.newSession({ capacity: 1 });
  fakeModel.pick = [session.id];

  await suggest(student, 'the API test lab');
  const count = async () =>
    (await t.pool.query('SELECT count(*)::int AS n FROM bookings WHERE lab_session_id = $1', [session.id])).rows[0].n;
  assert.equal(await count(), 0, 'no booking from a suggestion');

  const booked = await t.request('POST', '/api/bookings', { cookie: student.cookie, body: { labSessionId: session.id } });
  assert.equal(booked.status, 201);
  const other = await t.newSignedInStudent();
  const full = await t.request('POST', '/api/bookings', { cookie: other.cookie, body: { labSessionId: session.id } });
  assert.equal(full.status, 409, 'the capacity rule still applies');
});

test('AC-30 with no model configured the app still answers, from the fallback', async () => {
  const noModel = await startTestApp({ modelClient: null });
  try {
    const student = await noModel.newSignedInStudent();
    await noModel.newSession();
    const response = await noModel.request('POST', '/api/recommendations', {
      cookie: student.cookie,
      body: { request: 'API test lab' },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.source, 'fallback');
    assert.ok(body.suggestions.length > 0);
    assert.match(body.notice, /not set up/);
  } finally {
    await noModel.cleanup({ keepPool: true });
  }
});

test('AC-29 the /labs page offers the suggestion box and shows who made the suggestions', async () => {
  const student = await t.newSignedInStudent();
  const html = await (await t.request('GET', '/labs', { cookie: student.cookie })).text();
  assert.match(html, /id="suggest-form"/);
  assert.match(html, /maxlength="300"/);
  const script = await (await t.request('GET', '/js/labs.js')).text();
  assert.match(script, /callApi\('POST', '\/api\/recommendations'/);
  assert.match(script, /reason\.textContent = lab\.reason/, 'model text is shown as text, never as HTML');

  const ui = require('../public/js/ui');
  assert.equal(ui.suggestionSource({ source: 'model', model: 'Gemini x', notice: '' }), 'Suggested by AI (Gemini x). Check the details before you book.');
  assert.equal(ui.suggestionSource({ source: 'fallback', notice: 'Simple matches.' }), 'Simple matches.');
  assert.equal(ui.validateSuggestRequest('  '), 'Describe what you are looking for in at least 3 characters.');
  assert.equal(ui.validateSuggestRequest('x'.repeat(301)), 'Keep the description under 300 characters.');
  assert.equal(ui.validateSuggestRequest('chemistry'), '');
});
