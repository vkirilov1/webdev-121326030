'use strict';

const pool = require('./db');
const { translate } = require('./errors');

// Row locks (SELECT ... FOR UPDATE) belong to the transaction and are released only when it
// ends: COMMIT, ROLLBACK, or the connection closing. This helper makes sure every path ends it.
//
// Runs fn(client) inside one transaction: COMMIT when it resolves, ROLLBACK when it throws.
// Every query that must see the same locked rows has to use the client passed in.
//
// lockTimeoutMs:      how long a query may wait for another transaction's lock before it fails
//                     (PostgreSQL 55P03), instead of waiting forever.
// statementTimeoutMs: how long any single query may run before it is cancelled (57014).
// Both timeouts reach the caller as DatabaseBusyError (src/data/errors.js), keeping .code.
async function withTransaction(fn, { lockTimeoutMs = 5000, statementTimeoutMs = 10000 } = {}) {
  const client = await pool.connect();
  let brokenConnection; // set when ROLLBACK fails: the connection must not go back to the pool
  try {
    await client.query('BEGIN');
    // SET LOCAL lasts only until this transaction ends. Values are integers, so they are safe to inline.
    await client.query(`SET LOCAL lock_timeout = ${Math.trunc(lockTimeoutMs)}`);
    await client.query(`SET LOCAL statement_timeout = ${Math.trunc(statementTimeoutMs)}`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      // The connection is unusable. Destroying it closes it, and PostgreSQL then ends the
      // transaction and releases its locks by itself.
      brokenConnection = rollbackErr;
    }
    throw translate(err); // the original error (a timeout becomes DatabaseBusyError), never the rollback's
  } finally {
    // release(error) destroys the connection; release() returns it to the pool for reuse.
    client.release(brokenConnection);
  }
}

module.exports = { withTransaction };
