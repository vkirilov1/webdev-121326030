'use strict';

// Applies every file in src/data/migrations/ that has not run yet, in name order.
// A migration that has run is never edited: add a new file instead.

const fs = require('node:fs');
const path = require('node:path');
const pool = require('./db');

// Any fixed number: the lock every migrating process takes, so two app containers starting at
// the same time (Render runs the old and the new one side by side during a deploy) never apply
// the same file twice. A transaction-level lock, which also works through Neon's pooler.
const MIGRATION_LOCK = 4041;

let ready = false;

// True once this process has brought the schema up to date. /health answers 503 until then.
function isReady() {
  return ready;
}

async function migrate() {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())'
  );
  const dir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const done = await pool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
    if (done.rowCount > 0) continue;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
      // Another process may have applied it while this one waited for the lock.
      const appliedMeanwhile = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
      if (appliedMeanwhile.rowCount > 0) {
        await client.query('ROLLBACK');
        continue;
      }
      await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`applied ${file}`);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  ready = true;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// For the server at start-up: keeps trying until the migrations succeed. The database may be
// asleep (Neon scales to zero), unreachable for a moment, or not reachable at all from where
// the app runs; the app keeps answering meanwhile, and /health says it is not ready.
async function migrateUntilDone({ run = migrate, log = console, delays = [1000, 2000, 5000, 10000, 30000] } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await run();
      ready = true;
      log.log('database: migrations up to date');
      return;
    } catch (err) {
      const wait = delays[Math.min(attempt - 1, delays.length - 1)];
      // A connection timeout arrives as an AggregateError with an empty message (one inner error
      // per address tried, IPv4 and IPv6), so fall back to the inner messages.
      const reason = err.message || (err.errors || []).map((e) => e.message).join('; ') || 'no details';
      log.error(`database: migrations failed (attempt ${attempt}: ${err.code || err.name}: ${reason}), retrying in ${wait / 1000} s`);
      await sleep(wait);
    }
  }
}

if (require.main === module) {
  migrate()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = migrate;
module.exports.migrateUntilDone = migrateUntilDone;
module.exports.isReady = isReady;
