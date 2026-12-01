'use strict';

// Errors the data layer raises instead of leaking PostgreSQL error codes upwards.

// The database could not do the work in time: a lock wait (55P03) or a query (57014) timed out.
// Nothing was saved. Trying again a moment later usually works.
class DatabaseBusyError extends Error {
  constructor(cause) {
    super('The system is busy right now. Please try again in a moment.', { cause });
    this.name = 'DatabaseBusyError';
    this.code = cause.code;
  }
}

const BUSY_CODES = new Set(['55P03', '57014']);

function translate(err) {
  return BUSY_CODES.has(err.code) ? new DatabaseBusyError(err) : err;
}

module.exports = { DatabaseBusyError, translate };
