'use strict';

const pool = require('./db');

// Dates and times come back as text so no timezone conversion can shift them.
// taken = active bookings; cancelled ones give their place back.
async function listSessions() {
  const result = await pool.query(
    `SELECT s.id,
            s.name,
            to_char(s.session_date, 'YYYY-MM-DD') AS date,
            to_char(s.start_time, 'HH24:MI') AS start_time,
            to_char(s.end_time, 'HH24:MI') AS end_time,
            s.capacity,
            (SELECT count(*)::int
               FROM bookings b
              WHERE b.lab_session_id = s.id AND b.status = 'active') AS taken
       FROM lab_sessions s
      ORDER BY s.session_date, s.start_time, s.id`
  );
  return result.rows;
}

module.exports = { listSessions };
