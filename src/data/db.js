'use strict';

const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. See .env.example.');
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: '-c timezone=Europe/Sofia' });

module.exports = pool;
