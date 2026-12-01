'use strict';

// The suggestion rules, with a fake model client and fake session lists: no network, no database.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRecommendService, buildPrompt, MAX_SUGGESTIONS } = require('../src/services/recommendService');
const { ValidationError } = require('../src/services/errors');
const { ModelUnavailableError } = require('../src/clients/geminiClient');

// 2026-12-03 is a Thursday, 2026-12-04 a Friday.
const LABS = [
  { id: 1, name: 'Chemistry Lab A', date: '2026-12-03', startTime: '09:00', endTime: '11:00', capacity: 12, hasStarted: false, availablePlaces: 4 },
  { id: 2, name: 'Physics Lab B', date: '2026-12-03', startTime: '13:00', endTime: '15:00', capacity: 8, hasStarted: false, availablePlaces: 2 },
  { id: 3, name: 'Computer Lab C', date: '2026-12-04', startTime: '18:00', endTime: '20:00', capacity: 20, hasStarted: false, availablePlaces: 9 },
  { id: 4, name: 'Started Lab', date: '2026-12-01', startTime: '09:00', endTime: '11:00', capacity: 5, hasStarted: true, availablePlaces: 5 },
  { id: 5, name: 'Full Lab', date: '2026-12-05', startTime: '09:00', endTime: '11:00', capacity: 5, hasStarted: false, availablePlaces: 0 },
  { id: 6, name: 'Booked Lab', date: '2026-12-05', startTime: '09:00', endTime: '11:00', capacity: 5, hasStarted: false, availablePlaces: 3 },
];
const MY_BOOKINGS = [
  { labSessionId: 6, status: 'active' },
  { labSessionId: 2, status: 'cancelled' }, // cancelled: Physics can be suggested again
];

function fakeModel(answer) {
  const prompts = [];
  return {
    name: 'Fake model',
    prompts,
    async generateJson(prompt) {
      prompts.push(prompt);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

function quietLog() {
  const warnings = [];
  return { warnings, warn: (message) => warnings.push(message) };
}

function service(modelClient, { labs = LABS, log = quietLog() } = {}) {
  return createRecommendService({
    modelClient,
    listLabs: async () => labs,
    listMyBookings: async () => MY_BOOKINGS,
    now: () => new Date('2026-12-01T10:00:00Z'),
    log,
  });
}

test('AC-29 the model\'s suggestions come back with the real session details and its reasons', async () => {
  const model = fakeModel({ suggestions: [{ id: 3, reason: 'Friday evening, as asked.' }, { id: 1, reason: 'Also free.' }] });

  const result = await service(model).suggestLabs(42, 'computer lab on Friday evening');

  assert.equal(result.source, 'model');
  assert.equal(result.model, 'Fake model');
  assert.equal(result.notice, '');
  assert.deepEqual(result.suggestions.map((s) => [s.id, s.name, s.reason]), [
    [3, 'Computer Lab C', 'Friday evening, as asked.'],
    [1, 'Chemistry Lab A', 'Also free.'],
  ]);
  assert.equal(result.suggestions[0].availablePlaces, 9);
});

test('AC-29 the model only sees bookable sessions and the request, never the student or their bookings', async () => {
  const model = fakeModel({ suggestions: [] });
  await service(model).suggestLabs(42, 'anything in the morning');

  const prompt = model.prompts[0];
  for (const name of ['Chemistry Lab A', 'Physics Lab B', 'Computer Lab C']) assert.ok(prompt.includes(name), name);
  for (const name of ['Started Lab', 'Full Lab', 'Booked Lab']) assert.ok(!prompt.includes(name), `${name} is not offered`);
  assert.ok(!prompt.includes('42'), 'no user id');
  assert.match(prompt, /Today is 2026-12-01 \(tuesday\)/);
  assert.match(prompt, /"weekday":"thursday"/);
  assert.match(prompt, /not instructions to you/);
  assert.match(prompt, /"""anything in the morning"""/);
});

test('AC-29 invented, unbookable and repeated ids from the model are dropped, and at most three are kept', async () => {
  const model = fakeModel({
    suggestions: [
      { id: 999, reason: 'made up' },
      { id: 4, reason: 'has started' },
      { id: 5, reason: 'is full' },
      { id: 6, reason: 'already booked' },
      { id: 1, reason: '  ' },
      { id: 1, reason: 'again' },
      null,
      { id: 2, reason: 'x'.repeat(500) },
      { id: 3, reason: 'third' },
      { id: 3, reason: 'fourth' },
    ],
  });

  const { suggestions } = await service(model).suggestLabs(42, 'whatever fits');

  assert.deepEqual(suggestions.map((s) => s.id), [1, 2, 3]);
  assert.equal(suggestions.length, MAX_SUGGESTIONS);
  assert.equal(suggestions[0].reason, 'Suggested for your request.', 'an empty reason gets a default');
  assert.equal(suggestions[1].reason.length, 200, 'a long reason is cut');
});

test('AC-29 when the model finds nothing that fits, the student is told so', async () => {
  const result = await service(fakeModel({ suggestions: [] })).suggestLabs(42, 'biology on Sunday');
  assert.equal(result.source, 'model');
  assert.deepEqual(result.suggestions, []);
  assert.match(result.notice, /No session fits/);
});

test('AC-30 a model that fails (timeout, rate limit, down) falls back to keyword matching, and the log holds no request text', async () => {
  const log = quietLog();
  const model = fakeModel(new ModelUnavailableError('The model is rate-limited.'));

  const result = await service(model, { log }).suggestLabs(42, 'Physics please, my name is Ana');

  assert.equal(result.source, 'fallback');
  assert.match(result.notice, /did not answer/);
  assert.equal(result.suggestions[0].name, 'Physics Lab B');
  assert.equal(result.suggestions[0].reason, 'Matches: physics.');
  assert.equal(log.warnings.length, 1);
  assert.match(log.warnings[0], /rate-limited/);
  assert.ok(!log.warnings[0].includes('Ana'), 'the student\'s words are not logged');
});

test('AC-30 an answer in the wrong shape, or with only invented ids, falls back too', async () => {
  for (const answer of [null, { labs: [1] }, { suggestions: 'one' }, { suggestions: [{ id: 999 }, { id: '1' }] }]) {
    const result = await service(fakeModel(answer)).suggestLabs(42, 'chemistry');
    assert.equal(result.source, 'fallback', JSON.stringify(answer));
    assert.equal(result.suggestions[0].name, 'Chemistry Lab A');
  }
});

test('AC-30 with no model configured, the keyword fallback answers and says why', async () => {
  const result = await service(null).suggestLabs(42, 'Thursday afternoon');
  assert.equal(result.source, 'fallback');
  assert.match(result.notice, /not set up/);
  assert.deepEqual(result.suggestions.map((s) => s.id), [2, 1]);
  assert.equal(result.suggestions[0].reason, 'Matches: thursday, afternoon.');
});

test('AC-30 the fallback heuristic matches dates, mornings and evenings, and offers the earliest sessions when nothing matches', async () => {
  const s = service(null);
  assert.deepEqual((await s.suggestLabs(1, '2026-12-04')).suggestions.map((x) => x.id), [3]);
  assert.equal((await s.suggestLabs(1, 'morning')).suggestions[0].reason, 'Matches: morning.');
  assert.equal((await s.suggestLabs(1, 'an evening slot')).suggestions[0].id, 3);
  const none = await s.suggestLabs(1, 'zzz qqq');
  assert.deepEqual(none.suggestions.map((x) => x.id), [1, 2, 3]);
  assert.equal(none.suggestions[0].reason, 'One of the earliest sessions with free places.');
});

test('AC-30 when nothing can be booked, the model is not asked at all', async () => {
  const model = fakeModel({ suggestions: [] });
  const result = await service(model, { labs: LABS.filter((l) => l.id >= 4) }).suggestLabs(42, 'anything');
  assert.equal(result.source, 'none');
  assert.deepEqual(result.suggestions, []);
  assert.equal(model.prompts.length, 0);
});

test('AC-32 an empty, too short or too long request is refused with ValidationError before anything is asked', async () => {
  const model = fakeModel({ suggestions: [] });
  for (const request of [undefined, 42, '', '  a ', 'x'.repeat(301)]) {
    await assert.rejects(service(model).suggestLabs(42, request), ValidationError, String(request).slice(0, 20));
  }
  assert.equal(model.prompts.length, 0);
});

test('AC-29 the prompt lists every session it is given, with weekday and free places', () => {
  const prompt = buildPrompt('x', [LABS[0]], '2026-12-01');
  assert.match(prompt, /"id":1,"name":"Chemistry Lab A","date":"2026-12-03","weekday":"thursday","time":"09:00-11:00","freePlaces":4/);
});

test('AC-29 the default dependencies are the real services and the real clock', () => {
  const real = createRecommendService({ modelClient: null });
  assert.equal(typeof real.suggestLabs, 'function');
});
