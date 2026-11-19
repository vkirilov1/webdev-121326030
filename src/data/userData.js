'use strict';

const pool = require('./db');

async function findByEmail(email) {
  const result = await pool.query(
    'SELECT id, email, password_hash, role FROM users WHERE email = $1',
    [email]
  );
  return result.rows[0] || null;
}

module.exports = { findByEmail };
