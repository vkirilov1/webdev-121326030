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

// A row would break a UNIQUE constraint (23505), for example two lab sessions with the same
// name, date and start time. constraint names which one.
class DuplicateRowError extends Error {
  constructor(cause) {
    super('A row with the same unique values already exists.', { cause });
    this.name = 'DuplicateRowError';
    this.constraint = cause.constraint;
  }
}

// Runs a query and turns a unique violation into DuplicateRowError.
async function guardUnique(run) {
  try {
    return await run();
  } catch (err) {
    if (err.code === '23505') throw new DuplicateRowError(err);
    throw err;
  }
}

const BUSY_CODES = new Set(['55P03', '57014']);

function translate(err) {
  return BUSY_CODES.has(err.code) ? new DatabaseBusyError(err) : err;
}

module.exports = { DatabaseBusyError, DuplicateRowError, guardUnique, translate };
