'use strict';

const pool = require('./db');
const { SOFIA_NOW } = require('./clock');
const { guardUnique } = require('./errors');

// Dates and times come back as text so no timezone conversion can shift them.
// taken = active bookings; cancelled ones give their place back.
// has_started uses the database clock in Sofia time (clock.js), the same one the booking rules use.
const SESSION_COLUMNS = `s.id,
            s.name,
            to_char(s.session_date, 'YYYY-MM-DD') AS date,
            to_char(s.start_time, 'HH24:MI') AS start_time,
            to_char(s.end_time, 'HH24:MI') AS end_time,
            s.capacity,
            (s.session_date + s.start_time) <= ${SOFIA_NOW} AS has_started,
            (s.session_date + s.end_time) <= ${SOFIA_NOW} AS has_ended,
            (SELECT count(*)::int
               FROM bookings b
              WHERE b.lab_session_id = s.id AND b.status = 'active') AS taken`;

async function listSessions() {
  const result = await pool.query(
    `SELECT ${SESSION_COLUMNS} FROM lab_sessions s ORDER BY s.session_date, s.start_time, s.id`
  );
  return result.rows;
}

async function findSession(id) {
  const result = await pool.query(`SELECT ${SESSION_COLUMNS} FROM lab_sessions s WHERE s.id = $1`, [id]);
  return result.rows[0] || null;
}

// ---- administration ----------------------------------------------------------
// input: { name, date, startTime, endTime, capacity }, already validated by the service.

async function createSession(input) {
  const result = await guardUnique(() =>
    pool.query(
      `INSERT INTO lab_sessions (name, session_date, start_time, end_time, capacity)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [input.name, input.date, input.startTime, input.endTime, input.capacity]
    )
  );
  return result.rows[0].id;
}

// Locks the session row inside the caller's transaction, so no booking can be added between
// counting the active bookings and changing the capacity (bookings lock the same row).
async function lockSessionWithBookings(client, id) {
  const result = await client.query(
    `SELECT s.id, s.name,
            (SELECT count(*)::int FROM bookings b WHERE b.lab_session_id = s.id AND b.status = 'active') AS active
       FROM lab_sessions s
      WHERE s.id = $1
        FOR UPDATE OF s`,
    [id]
  );
  return result.rows[0] || null;
}

async function updateSession(client, id, input) {
  await guardUnique(() =>
    client.query(
      `UPDATE lab_sessions
          SET name = $2, session_date = $3, start_time = $4, end_time = $5, capacity = $6
        WHERE id = $1`,
      [id, input.name, input.date, input.startTime, input.endTime, input.capacity]
    )
  );
}

// Its bookings go with it (ON DELETE CASCADE in 004_bookings.sql).
async function deleteSession(client, id) {
  await client.query('DELETE FROM lab_sessions WHERE id = $1', [id]);
}

module.exports = { listSessions, findSession, createSession, lockSessionWithBookings, updateSession, deleteSession };
