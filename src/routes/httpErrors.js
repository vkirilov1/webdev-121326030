'use strict';

const {
  ValidationError,
  NotFoundError,
  ForbiddenError,
  ConflictError,
  TooManyAttemptsError,
  ServiceUnavailableError,
} = require('../services/errors');

// The one place that turns a service error into an HTTP status. Services know nothing about HTTP.
function statusFor(err) {
  if (err instanceof ValidationError) return 400;
  if (err instanceof ForbiddenError) return 403;
  if (err instanceof NotFoundError) return 404;
  if (err instanceof ConflictError) return 409;
  if (err instanceof TooManyAttemptsError) return 429;
  if (err instanceof ServiceUnavailableError) return 503;
  return null;
}

// Answers a known service error with its status; anything else goes to the app's error handler.
// `code` is the error's class name, so a client can tell refusals apart without reading the text.
function sendServiceError(res, err, next) {
  const status = statusFor(err);
  if (status === null) return next(err);
  if (status === 429) res.set('Retry-After', String(err.retryAfter));
  return res.status(status).json({ error: err.message, code: err.name });
}

module.exports = { statusFor, sendServiceError };
