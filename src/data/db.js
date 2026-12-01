'use strict';

const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. See .env.example.');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  options: '-c timezone=Europe/Sofia',
  // A database that does not answer fails a request after 5 s (and /health with 503)
  // instead of leaving it waiting forever.
  connectionTimeoutMillis: 5000,
});

// An idle connection that breaks (the database restarts, Neon scales to zero) emits 'error'.
// Without a listener that would crash the whole app; the pool replaces the connection itself.
pool.on('error', (err) => console.error('database:', err.message));

module.exports = pool;
