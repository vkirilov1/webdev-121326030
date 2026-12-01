'use strict';

const { ValidationError } = require('./errors');

const MAX_ID = 2147483647; // PostgreSQL INTEGER

// Ids arrive from JSON, a URL or an MCP tool call; only a positive whole number in range is accepted.
function validateId(value, field) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_ID) {
    throw new ValidationError(`${field} must be a positive whole number.`);
  }
}

module.exports = { validateId };
