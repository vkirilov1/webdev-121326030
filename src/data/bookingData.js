'use strict';

const pool = require('./db');
const { SOFIA_NOW } = require('./clock');

// The functions that take a client run inside the service's transaction, so the locks
// taken here hold until that transaction commits or rolls back.

// Locks the student's row, so two bookings by the same student run one after the other.
async function lockStudent(client, userId) {
  const result = await client.query('SELECT id, role FROM users WHERE id = $1 FOR UPDATE', [userId]);
  return result.rows[0] || null;
}

// Locks the lab session's row, so two bookings for the same session run one after the other.
// "Started" uses the database clock in Sofia time (clock.js), like every other booking query.
async function lockSession(client, labSessionId) {
  const result = await client.query(
    `SELECT id, name, capacity, (session_date + start_time) <= ${SOFIA_NOW} AS has_started
       FROM lab_sessions
      WHERE id = $1
        FOR UPDATE`,
    [labSessionId]
  );
  return result.rows[0] || null;
}

async function countActiveForSession(client, labSessionId) {
  const result = await client.query(
    "SELECT count(*)::int AS n FROM bookings WHERE lab_session_id = $1 AND status = 'active'",
    [labSessionId]
  );
  return result.rows[0].n;
}

async function hasActiveBooking(client, userId, labSessionId) {
  const result = await client.query(
    "SELECT 1 FROM bookings WHERE user_id = $1 AND lab_session_id = $2 AND status = 'active'",
    [userId, labSessionId]
  );
  return result.rowCount > 0;
}

// Active bookings of sessions that have not started yet.
async function countUpcomingForStudent(client, userId) {
  const result = await client.query(
    `SELECT count(*)::int AS n
       FROM bookings b
       JOIN lab_sessions s ON s.id = b.lab_session_id
      WHERE b.user_id = $1
        AND b.status = 'active'
        AND (s.session_date + s.start_time) > ${SOFIA_NOW}`,
    [userId]
  );
  return result.rows[0].n;
}

async function insert(client, userId, labSessionId) {
  const result = await client.query(
    `INSERT INTO bookings (user_id, lab_session_id)
     VALUES ($1, $2)
     RETURNING id, lab_session_id, status, created_at`,
    [userId, labSessionId]
  );
  return result.rows[0];
}

// Locks one booking's row, so two cancellations of the same booking run one after the other.
// FOR UPDATE OF b locks only the booking, not its lab session. "Started" uses the database clock.
async function lockBooking(client, bookingId) {
  const result = await client.query(
    `SELECT b.id, b.user_id, b.status, s.name,
            (s.session_date + s.start_time) <= ${SOFIA_NOW} AS has_started
       FROM bookings b
       JOIN lab_sessions s ON s.id = b.lab_session_id
      WHERE b.id = $1
        FOR UPDATE OF b`,
    [bookingId]
  );
  return result.rows[0] || null;
}

// The row is kept and marked cancelled, so the student's history stays; its place is free
// because every place count only counts active bookings.
async function markCancelled(client, bookingId) {
  await client.query(
    "UPDATE bookings SET status = 'cancelled', cancelled_at = now() WHERE id = $1",
    [bookingId]
  );
}

// A student's own bookings, active and cancelled, with the session they belong to.
// Read-only, so it needs no transaction.
async function listForStudent(userId) {
  const result = await pool.query(
    `SELECT b.id,
            b.lab_session_id,
            s.name,
            to_char(s.session_date, 'YYYY-MM-DD') AS date,
            to_char(s.start_time, 'HH24:MI') AS start_time,
            to_char(s.end_time, 'HH24:MI') AS end_time,
            (s.session_date + s.start_time) <= ${SOFIA_NOW} AS has_started,
            (s.session_date + s.end_time) <= ${SOFIA_NOW} AS has_ended,
            b.status,
            b.created_at,
            b.cancelled_at
       FROM bookings b
       JOIN lab_sessions s ON s.id = b.lab_session_id
      WHERE b.user_id = $1
      ORDER BY s.session_date, s.start_time, b.id`,
    [userId]
  );
  return result.rows;
}

module.exports = {
  listForStudent,
  lockStudent,
  lockSession,
  countActiveForSession,
  hasActiveBooking,
  countUpcomingForStudent,
  insert,
  lockBooking,
  markCancelled,
};
