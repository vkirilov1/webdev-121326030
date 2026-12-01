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

// The request clashes with the current state of the data.
class ConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConflictError';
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

module.exports = {
  ValidationError,
  InvalidCredentialsError,
  NotFoundError,
  SessionStartedError,
  ConflictError,
  AlreadyBookedError,
  TooManyBookingsError,
  SessionFullError,
};
