'use strict';

const pool = require('./db');

// Dates and times come back as text so no timezone conversion can shift them.
async function listSessions() {
  const result = await pool.query(
    `SELECT id,
            name,
            to_char(session_date, 'YYYY-MM-DD') AS date,
            to_char(start_time, 'HH24:MI') AS start_time,
            to_char(end_time, 'HH24:MI') AS end_time,
            capacity
       FROM lab_sessions
      ORDER BY session_date, start_time, id`
  );
  return result.rows;
}

module.exports = { listSessions };
