'use strict';

const pool = require('./db');
const { withTransaction } = require('./transaction');

// A new link for a user replaces any older ones.
async function replaceForUser(userId, tokenHash, hours) {
  await withTransaction(async (client) => {
    await client.query('DELETE FROM email_confirmations WHERE user_id = $1', [userId]);
    await client.query(
      `INSERT INTO email_confirmations (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + make_interval(hours => $3))`,
      [tokenHash, userId, hours]
    );
  });
}

// Uses a link: if it exists and has not expired, it is deleted, the user is marked verified and
// returned; otherwise null. One transaction, so a link works exactly once.
async function consume(tokenHash) {
  return withTransaction(async (client) => {
    const used = await client.query(
      'DELETE FROM email_confirmations WHERE token_hash = $1 AND expires_at > now() RETURNING user_id',
      [tokenHash]
    );
    if (used.rowCount === 0) return null;
    const userId = used.rows[0].user_id;
    await client.query('DELETE FROM email_confirmations WHERE user_id = $1', [userId]);
    const user = await client.query(
      'UPDATE users SET email_verified = true WHERE id = $1 RETURNING id, email, role',
      [userId]
    );
    return user.rows[0];
  });
}

async function removeExpired() {
  await pool.query('DELETE FROM email_confirmations WHERE expires_at <= now()');
}

module.exports = { replaceForUser, consume, removeExpired };
