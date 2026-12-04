'use strict';

const pool = require('./db');

async function create({ id, userId, idleDays, maxDays }) {
  await pool.query(
    `INSERT INTO sessions (id, user_id, expires_at, absolute_expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3), now() + make_interval(days => $4))`,
    [id, userId, idleDays, maxDays]
  );
}

// Returns the user for a session that has not expired, or null.
async function findUserByValidSession(id) {
  const result = await pool.query(
    `SELECT u.id, u.email, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.id = $1
        AND s.expires_at > now()
        AND s.absolute_expires_at > now()`,
    [id]
  );
  return result.rows[0] || null;
}

// Sliding expiry: use pushes the idle deadline forward, never past the absolute one.
async function extend(id, idleDays) {
  await pool.query(
    `UPDATE sessions
        SET expires_at = LEAST(now() + make_interval(days => $2), absolute_expires_at)
      WHERE id = $1`,
    [id, idleDays]
  );
}

// Sessions past either deadline can never be used again (R8). Called on every sign-in, so the
// table only ever holds sessions that can still be used, and stays small.
async function removeExpired() {
  await pool.query('DELETE FROM sessions WHERE expires_at <= now() OR absolute_expires_at <= now()');
}

async function remove(id) {
  await pool.query('DELETE FROM sessions WHERE id = $1', [id]);
}

module.exports = { create, findUserByValidSession, extend, remove, removeExpired };
