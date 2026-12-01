'use strict';

const healthData = require('../data/healthData');

// For GET /health: is the app up, and does the database answer? The reason for a failure goes
// to the server log only; the answer says no more than "down".
async function check({ log = console } = {}) {
  try {
    await healthData.ping();
    return { healthy: true, body: { status: 'ok', db: 'ok' } };
  } catch (err) {
    log.error(`health: database did not answer (${err.message})`);
    return { healthy: false, body: { status: 'error', db: 'down' } };
  }
}

module.exports = { check };
