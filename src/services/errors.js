'use strict';

// Errors a service throws. They carry no HTTP status: the route decides that.

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

class InvalidCredentialsError extends Error {
  constructor() {
    super('Incorrect email or password.');
    this.name = 'InvalidCredentialsError';
  }
}

// Google confirmed who the person is, but the app will not sign them in that way.
// reason: google_unverified (Google has not verified the email, so it cannot be trusted to link
// or create an account) or google_conflict (the account is linked to another Google account).
class GoogleSignInRefusedError extends Error {
  constructor(reason) {
    super(`Google sign-in refused: ${reason}`);
    this.name = 'GoogleSignInRefusedError';
    this.reason = reason;
  }
}

// Too many attempts in a short time (R2, R4). retryAfter: seconds until the next attempt is allowed.
class TooManyAttemptsError extends Error {
  constructor(message, retryAfter) {
    super(message);
    this.name = 'TooManyAttemptsError';
    this.retryAfter = retryAfter;
  }
}

// The request is well formed but asks for something that is not there.
class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
  }
}

// A lab session that has started can no longer be booked; it is invalid input, like a bad id.
class SessionStartedError extends ValidationError {
  constructor(sessionName) {
    super(`${sessionName} has already started and can no longer be booked.`);
    this.name = 'SessionStartedError';
  }
}

// A booking for a lab session that has started can no longer be cancelled.
class CancelAfterStartError extends ValidationError {
  constructor(sessionName) {
    super(`${sessionName} has already started, so this booking can no longer be cancelled.`);
    this.name = 'CancelAfterStartError';
  }
}

// The request is valid, but the signed-in user may not do it to this record.
class ForbiddenError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

class NotYourBookingError extends ForbiddenError {
  constructor() {
    super('You can only cancel your own bookings.');
    this.name = 'NotYourBookingError';
  }
}

// Booking is what students do; an administrator manages sessions and does not take places.
class StudentsOnlyError extends ForbiddenError {
  constructor() {
    super('Only students can book lab sessions.');
    this.name = 'StudentsOnlyError';
  }
}

// Creating, editing and deleting lab sessions is for administrators only (R20).
class AdminOnlyError extends ForbiddenError {
  constructor() {
    super('Only administrators can manage lab sessions.');
    this.name = 'AdminOnlyError';
  }
}

// The right password for an account whose email address has not been confirmed yet (AC-45).
class EmailNotConfirmedError extends ForbiddenError {
  constructor() {
    super('Confirm your email address first: open the link we sent you, or ask for a new one.');
    this.name = 'EmailNotConfirmedError';
  }
}

// Something the app needs is not set up, such as the email service for registering (AC-45).
class ServiceUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ServiceUnavailableError';
  }
}

// The request clashes with the current state of the data.
class ConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConflictError';
  }
}

// Registration with an email that already has an account (AC-2).
class EmailTakenError extends ConflictError {
  constructor() {
    super('An account with this email already exists. Sign in instead.');
    this.name = 'EmailTakenError';
  }
}

class AlreadyBookedError extends ConflictError {
  constructor(sessionName) {
    super(`You have already booked ${sessionName}.`);
    this.name = 'AlreadyBookedError';
  }
}

class TooManyBookingsError extends ConflictError {
  constructor(limit) {
    super(`You already have ${limit} upcoming bookings. Cancel one before booking another.`);
    this.name = 'TooManyBookingsError';
  }
}

class SessionFullError extends ConflictError {
  constructor(sessionName) {
    super(`${sessionName} is full.`);
    this.name = 'SessionFullError';
  }
}

class AlreadyCancelledError extends ConflictError {
  constructor(sessionName) {
    super(`Your booking for ${sessionName} is already cancelled.`);
    this.name = 'AlreadyCancelledError';
  }
}

class DuplicateSessionError extends ConflictError {
  constructor(name, date, startTime) {
    super(`There is already a session called ${name} on ${date} at ${startTime}.`);
    this.name = 'DuplicateSessionError';
  }
}

class CapacityBelowBookingsError extends ConflictError {
  constructor(sessionName, active) {
    super(`${sessionName} already has ${active} active bookings, so its capacity cannot be lower than ${active}.`);
    this.name = 'CapacityBelowBookingsError';
  }
}

module.exports = {
  ValidationError,
  InvalidCredentialsError,
  GoogleSignInRefusedError,
  TooManyAttemptsError,
  EmailTakenError,
  NotFoundError,
  SessionStartedError,
  CancelAfterStartError,
  ForbiddenError,
  NotYourBookingError,
  StudentsOnlyError,
  AdminOnlyError,
  EmailNotConfirmedError,
  ServiceUnavailableError,
  ConflictError,
  AlreadyBookedError,
  TooManyBookingsError,
  SessionFullError,
  AlreadyCancelledError,
  DuplicateSessionError,
  CapacityBelowBookingsError,
};
