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

module.exports = { ValidationError, InvalidCredentialsError };
