'use strict';

const { withTransaction } = require('../data/transaction');
const { validateId } = require('./validate');
const bookingData = require('../data/bookingData');
const {
  NotFoundError,
  SessionStartedError,
  AlreadyBookedError,
  TooManyBookingsError,
  SessionFullError,
  CancelAfterStartError,
  NotYourBookingError,
  AlreadyCancelledError,
  StudentsOnlyError,
} = require('./errors');

const MAX_UPCOMING_BOOKINGS = 3;

// Books a lab session for a student. Every rule is checked inside one transaction that
// first locks the student's row and then the session's row (always in that order, so two
// transactions never wait for each other in a circle). While the locks are held, no other
// booking for the same student or the same session can run its checks, so the counts below
// cannot change between the check and the insert (AC-24).
async function createBooking(userId, labSessionId) {
  validateId(labSessionId, 'labSessionId');

  return withTransaction(async (client) => {
    const student = await bookingData.lockStudent(client, userId);
    if (!student) throw new NotFoundError('Your account no longer exists.');
    if (student.role !== 'student') throw new StudentsOnlyError(); // AC-38: admins manage, they do not book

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

// Cancels a student's own active booking (AC-25, AC-26, AC-28). The booking's row is locked
// first, so two cancellations of the same booking cannot both succeed. The order of the checks
// decides the status: unknown id 404, someone else's booking 403, already cancelled 409,
// session already started 400.
async function cancelBooking(userId, bookingId) {
  validateId(bookingId, 'bookingId');

  return withTransaction(async (client) => {
    const booking = await bookingData.lockBooking(client, bookingId);
    if (!booking) throw new NotFoundError(`There is no booking with id ${bookingId}.`);
    if (booking.user_id !== userId) throw new NotYourBookingError();
    if (booking.status === 'cancelled') throw new AlreadyCancelledError(booking.name);
    if (booking.has_started) throw new CancelAfterStartError(booking.name);
    await bookingData.markCancelled(client, bookingId);
  });
}

// Only the student's own bookings (AC-10): the user id comes from the session, never from the request.
async function listMyBookings(userId) {
  const rows = await bookingData.listForStudent(userId);
  return rows.map((row) => ({
    id: row.id,
    labSessionId: row.lab_session_id,
    labSessionName: row.name,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    hasStarted: row.has_started,
    hasEnded: row.has_ended, // the session is over: My bookings shows it under Previous
    status: row.status,
    createdAt: row.created_at,
    cancelledAt: row.cancelled_at,
  }));
}

module.exports = { createBooking, cancelBooking, listMyBookings, MAX_UPCOMING_BOOKINGS };
