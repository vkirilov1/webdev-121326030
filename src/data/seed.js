'use strict';

// Inserts the three demo laboratory sessions and one demo student. Safe to run more than once.
// The student's password is SEED_STUDENT_PASSWORD if set, otherwise a random one printed once.

const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const pool = require('./db');

const SESSIONS = [
  ['Chemistry Lab A', '2026-12-01', '09:00', '11:00', 12],
  ['Physics Lab B', '2026-12-02', '13:00', '15:00', 8],
  ['Computer Lab C', '2026-12-03', '10:00', '12:00', 20],
  ['Computer Lab D', '2026-12-04', '10:00', '12:00', 30],
  ['Computer Lab E', '2026-12-05', '10:00', '12:00', 20],
];

const STUDENT_EMAIL = 'student@example.com';

async function seedSessions() {
  for (const row of SESSIONS) {
    await pool.query(
      `INSERT INTO lab_sessions (name, session_date, start_time, end_time, capacity)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (name, session_date, start_time) DO NOTHING`,
      row
    );
  }
}

async function seed() {
  await seedSessions();

  const password = process.env.SEED_STUDENT_PASSWORD || crypto.randomBytes(9).toString('base64url');
  const hash = await bcrypt.hash(password, 10);
  const inserted = await pool.query(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, 'student')
     ON CONFLICT (email) DO NOTHING`,
    [STUDENT_EMAIL, hash]
  );
  if (inserted.rowCount > 0 && !process.env.SEED_STUDENT_PASSWORD) {
    console.log(`Seeded student ${STUDENT_EMAIL} with password: ${password}`);
  }
}

if (require.main === module) {
  seed()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = seed;
module.exports.seedSessions = seedSessions;
module.exports.SESSIONS = SESSIONS;
