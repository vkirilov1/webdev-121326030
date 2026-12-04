'use strict';

const pool = require('./db');
const { guardUnique } = require('./errors');

const COLUMNS = 'id, email, password_hash, role, google_sub, email_verified';

async function findByEmail(email) {
  const result = await pool.query(`SELECT ${COLUMNS} FROM users WHERE email = $1`, [email]);
  return result.rows[0] || null;
}

async function findByGoogleSub(sub) {
  const result = await pool.query(`SELECT ${COLUMNS} FROM users WHERE google_sub = $1`, [sub]);
  return result.rows[0] || null;
}

// Links a Google account to an existing user who has none yet. Returns the user, or null when
// the user meanwhile got a different Google account (the WHERE makes that impossible to overwrite).
// Links a Google account to an existing user who has none yet; the address is now proved, so the
// account counts as verified. removePassword: drop the password too (the service decides when).
// Returns the user, or null when the user meanwhile got a different Google account (the WHERE
// makes that impossible to overwrite).
async function linkGoogle(userId, sub, { removePassword = false } = {}) {
  const result = await pool.query(
    `UPDATE users
        SET google_sub = $2,
            email_verified = true,
            password_hash = CASE WHEN $3 THEN NULL ELSE password_hash END
      WHERE id = $1 AND (google_sub IS NULL OR google_sub = $2)
      RETURNING ${COLUMNS}`,
    [userId, sub, removePassword]
  );
  return result.rows[0] || null;
}

// A new student who signs in with Google only: no password. A unique violation (the same email
// or Google account created by a parallel sign-in) becomes DuplicateRowError.
async function createGoogleUser(email, sub) {
  const result = await guardUnique(() =>
    pool.query(
      `INSERT INTO users (email, google_sub, role) VALUES ($1, $2, 'student') RETURNING ${COLUMNS}`,
      [email, sub]
    )
  );
  return result.rows[0];
}

// A student who registered with email and password (AC-2). Nobody has proved the address yet.
// A unique violation (the email already has an account) becomes DuplicateRowError.
async function createPasswordUser(email, passwordHash) {
  const result = await guardUnique(() =>
    pool.query(
      `INSERT INTO users (email, password_hash, role, email_verified) VALUES ($1, $2, 'student', false) RETURNING ${COLUMNS}`,
      [email, passwordHash]
    )
  );
  return result.rows[0];
}

module.exports = { findByEmail, findByGoogleSub, linkGoogle, createGoogleUser, createPasswordUser };
