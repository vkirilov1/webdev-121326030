'use strict';

const pool = require('./db');

// The cheapest query that proves the database answers.
async function ping() {
  await pool.query('SELECT 1');
}

module.exports = { ping };
