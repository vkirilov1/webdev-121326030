'use strict';

// Proves that withTransaction never leaves a row locked, whatever goes wrong.
// Not tied to an acceptance criterion directly: AC-24's locking depends on it.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const pool = require('../src/data/db');
const migrate = require('../src/data/migrate');
const { withTransaction } = require('../src/data/transaction');

let sessionId;

before(async () => {
  await migrate();
  const result = await pool.query(
    `INSERT INTO lab_sessions (name, session_date, start_time, end_time, capacity)
     VALUES ($1, CURRENT_DATE + 30, '10:00', '12:00', 1) RETURNING id`,
    [`Transaction test lab ${crypto.randomUUID()}`]
  );
  sessionId = result.rows[0].id;
});

after(async () => {
  await pool.query('DELETE FROM lab_sessions WHERE id = $1', [sessionId]);
  await pool.end();
});

// Succeeds only if nobody holds the row lock right now: NOWAIT fails at once instead of waiting.
async function rowIsUnlocked() {
  const probe = await pool.connect();
  try {
    await probe.query('BEGIN');
    await probe.query('SELECT 1 FROM lab_sessions WHERE id = $1 FOR UPDATE NOWAIT', [sessionId]);
    return true;
  } catch (err) {
    if (err.code === '55P03') return false; // lock_not_available
    throw err;
  } finally {
    await probe.query('ROLLBACK');
    probe.release();
  }
}

function lockRow(client) {
  return client.query('SELECT id FROM lab_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
}

test('the probe sees a lock that is held (control for the tests below)', async () => {
  let seenWhileHeld;
  await withTransaction(async (client) => {
    await lockRow(client);
    seenWhileHeld = await rowIsUnlocked();
  });
  assert.equal(seenWhileHeld, false);
  assert.equal(await rowIsUnlocked(), true, 'released after COMMIT');
});

test('AC-24 a lock taken before an exception is released by the rollback', async () => {
  await assert.rejects(
    withTransaction(async (client) => {
      await lockRow(client);
      throw new Error('a rule said no');
    }),
    /a rule said no/
  );
  assert.equal(await rowIsUnlocked(), true);
});

test('AC-24 a booking that waits too long for a lock fails with 55P03 instead of hanging', async () => {
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await lockRow(holder);
    const started = Date.now();
    await assert.rejects(withTransaction(lockRow, { lockTimeoutMs: 200 }), { code: '55P03' });
    assert.ok(Date.now() - started < 3000, 'gave up after the lock timeout');
  } finally {
    await holder.query('ROLLBACK');
    holder.release();
  }
  assert.equal(await rowIsUnlocked(), true);
});

test('AC-24 a query that runs too long is cancelled with 57014 and its locks are released', async () => {
  await assert.rejects(
    withTransaction(
      async (client) => {
        await lockRow(client);
        await client.query('SELECT pg_sleep(5)');
      },
      { statementTimeoutMs: 200 }
    ),
    { code: '57014' }
  );
  assert.equal(await rowIsUnlocked(), true);
});

test('AC-24 when the rollback itself fails, the original error is kept and the connection is destroyed', async () => {
  const pidsBefore = new Set();
  let brokenPid;

  await assert.rejects(
    withTransaction(async (client) => {
      await lockRow(client);
      brokenPid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      client.on('error', () => {}); // the server closing this connection is expected here
      await pool.query('SELECT pg_terminate_backend($1)', [brokenPid]); // ROLLBACK will now fail
      await new Promise((resolve) => setTimeout(resolve, 100));
      throw new Error('the original failure');
    }),
    /the original failure/
  );

  assert.equal(await rowIsUnlocked(), true, 'the closed connection released its locks');
  // The broken connection must not be handed to the next request.
  for (let i = 0; i < 3; i += 1) {
    const { rows } = await pool.query('SELECT pg_backend_pid() AS pid');
    pidsBefore.add(rows[0].pid);
  }
  assert.ok(!pidsBefore.has(brokenPid), 'the pool never reuses the broken connection');
});
