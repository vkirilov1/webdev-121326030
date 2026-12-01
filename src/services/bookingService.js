'use strict';

const { withTransaction } = require('../data/transaction');
const bookingData = require('../data/bookingData');
const {
  ValidationError,
  NotFoundError,
  SessionStartedError,
  AlreadyBookedError,
  TooManyBookingsError,
  SessionFullError,
} = require('./errors');

const MAX_UPCOMING_BOOKINGS = 3;
const MAX_ID = 2147483647; // PostgreSQL INTEGER

function validateId(value) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_ID) {
    throw new ValidationError('labSessionId must be a positive whole number.');
  }
}

// Books a lab session for a student. Every rule is checked inside one transaction that
// first locks the student's row and then the session's row (always in that order, so two
// transactions never wait for each other in a circle). While the locks are held, no other
// booking for the same student or the same session can run its checks, so the counts below
// cannot change between the check and the insert (AC-24).
async function createBooking(userId, labSessionId) {
  validateId(labSessionId);

  return withTransaction(async (client) => {
    const student = await bookingData.lockStudent(client, userId);
    if (!student) throw new NotFoundError('Your account no longer exists.');

    const session = await bookingData.lockSession(client, labSessionId);
    if (!session) throw new NotFoundError(`There is no lab session with id ${labSessionId}.`);
    if (session.has_started) throw new SessionStartedError(session.name);

    if (await bookingData.hasActiveBooking(client, userId, labSessionId)) {
      throw new AlreadyBookedError(session.name);
    }
    if ((await bookingData.countUpcomingForStudent(client, userId)) >= MAX_UPCOMING_BOOKINGS) {
      throw new TooManyBookingsError(MAX_UPCOMING_BOOKINGS);
    }
    if ((await bookingData.countActiveForSession(client, labSessionId)) >= session.capacity) {
      throw new SessionFullError(session.name);
    }

    const row = await bookingData.insert(client, userId, labSessionId);
    return {
      id: row.id,
      labSessionId: row.lab_session_id,
      labSessionName: session.name,
      status: row.status,
      createdAt: row.created_at,
    };
  });
}

module.exports = { createBooking, MAX_UPCOMING_BOOKINGS };
