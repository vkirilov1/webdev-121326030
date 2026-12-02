'use strict';

const healthData = require('../data/healthData');
const migrate = require('../data/migrate');

// For GET /health: is the app up, does the database answer, and are its tables in place? The reason for a failure goes
// to the server log only; the answer says no more than "down".
async function check({ log = console } = {}) {
  try {
    await healthData.ping();
    // The database answers, but the tables may not exist yet: not ready for traffic.
    if (!migrate.isReady()) return { healthy: false, body: { status: 'starting', db: 'ok' } };
    return { healthy: true, body: { status: 'ok', db: 'ok' } };
  } catch (err) {
    log.error(`health: database did not answer (${err.message})`);
    return { healthy: false, body: { status: 'error', db: 'down' } };
  }
}

module.exports = { check };
