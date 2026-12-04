'use strict';

// Rule tests for lab administration: the service directly, real database, no HTTP.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const pool = require('../src/data/db');
const migrate = require('../src/data/migrate');
const labService = require('../src/services/labService');
const labData = require('../src/data/labData');
const { ValidationError, DuplicateSessionError } = require('../src/services/errors');

const created = [];
// These tests call the service directly, as the admin routes do: with the signed-in admin as caller.
const ADMIN = { id: 0, role: 'admin' };

before(async () => {
  await migrate();
});

after(async () => {
  await pool.query('DELETE FROM lab_sessions WHERE id = ANY($1)', [created]);
  await pool.end();
});

function input(overrides = {}) {
  return {
    name: `Service lab ${crypto.randomUUID().slice(0, 8)}`,
    date: '2026-12-20',
    startTime: '09:00',
    endTime: '11:00',
    capacity: 4,
    ...overrides,
  };
}

const NOW = new Date('2026-12-10T10:00:00Z');

test('AC-36 a session dated before today (in Sofia) is refused; today itself is allowed', async () => {
  await assert.rejects(labService.createLab(input({ date: '2026-12-09' }), { now: NOW, caller: ADMIN }), /cannot be in the past/);
  const today = await labService.createLab(input({ date: '2026-12-10' }), { now: NOW, caller: ADMIN });
  created.push(today.id);
  assert.equal(today.date, '2026-12-10');
});

test('AC-36 a body that is not an object is refused with ValidationError', async () => {
  for (const body of [undefined, null, 'lab', 42]) {
    await assert.rejects(labService.createLab(body, { now: NOW, caller: ADMIN }), ValidationError, String(body));
  }
  await assert.rejects(labService.updateLab(1, null, { caller: ADMIN }), ValidationError);
  await assert.rejects(labService.updateLab('1', input(), { caller: ADMIN }), ValidationError, 'an id that is not a number');
  await assert.rejects(labService.deleteLab(0, { caller: ADMIN }), ValidationError);
});

test('AC-37 a duplicate is reported as DuplicateSessionError naming the session; other database errors pass through', async () => {
  const first = await labService.createLab(input(), { now: NOW, caller: ADMIN });
  created.push(first.id);
  const err = await labService.createLab(input({ name: first.name }), { now: NOW, caller: ADMIN }).catch((e) => e);
  assert.ok(err instanceof DuplicateSessionError);
  assert.match(err.message, new RegExp(`${first.name} on 2026-12-20 at 09:00`));

  const original = labData.createSession;
  labData.createSession = async () => { throw new Error('connection lost'); };
  try {
    await assert.rejects(labService.createLab(input(), { now: NOW, caller: ADMIN }), /connection lost/);
  } finally {
    labData.createSession = original;
  }
});

test('AC-11 without an explicit clock, createLab uses the real date', async () => {
  const lab = await labService.createLab(input({ date: '2099-01-01' }), { caller: ADMIN });
  created.push(lab.id);
  assert.equal(lab.date, '2099-01-01');
});
