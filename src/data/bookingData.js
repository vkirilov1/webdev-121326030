'use strict';

// Every function takes the transaction's client, so the locks taken here hold
// until the service's transaction commits or rolls back.

// Locks the student's row, so two bookings by the same student run one after the other.
async function lockStudent(client, userId) {
  const result = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
  return result.rows[0] || null;
}

// Locks the lab session's row, so two bookings for the same session run one after the other.
// "Started" uses the database clock, the same clock every other booking query uses.
async function lockSession(client, labSessionId) {
  const result = await client.query(
    `SELECT id, name, capacity, (session_date + start_time) <= LOCALTIMESTAMP AS has_started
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
        AND (s.session_date + s.start_time) > LOCALTIMESTAMP`,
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

module.exports = {
  lockStudent,
  lockSession,
  countActiveForSession,
  hasActiveBooking,
  countUpcomingForStudent,
  insert,
};
