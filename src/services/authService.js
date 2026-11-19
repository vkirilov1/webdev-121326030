'use strict';

const bcrypt = require('bcrypt');
const crypto = require('node:crypto');
const userData = require('../data/userData');
const sessionData = require('../data/sessionData');
const { ValidationError, InvalidCredentialsError } = require('./errors');

// A session stays alive while it is used: 7 days idle, and never more than 30 days in total.
const IDLE_DAYS = 7;
const MAX_DAYS = 30;
const SESSION_IDLE_MS = IDLE_DAYS * 24 * 60 * 60 * 1000;

const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_BYTES = 72; // bcrypt ignores everything after 72 bytes

// Compared against when the email is unknown, so "no such user" takes as long as "wrong password".
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function validateCredentials(email, password) {
  if (typeof email !== 'string' || typeof password !== 'string') {
    throw new ValidationError('Email and password are required.');
  }
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail === '' || normalizedEmail.length > MAX_EMAIL_LENGTH || !normalizedEmail.includes('@')) {
    throw new ValidationError('Enter a valid email address.');
  }
  if (password === '' || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) {
    throw new ValidationError('Enter your password (at most 72 bytes).');
  }
  return { email: normalizedEmail, password };
}

async function login(rawEmail, rawPassword) {
  const { email, password } = validateCredentials(rawEmail, rawPassword);
  const user = await userData.findByEmail(email);
  const passwordMatches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !passwordMatches) {
    throw new InvalidCredentialsError();
  }
  const token = crypto.randomBytes(32).toString('base64url');
  await sessionData.create({ id: hashToken(token), userId: user.id, idleDays: IDLE_DAYS, maxDays: MAX_DAYS });
  return { token, user: { id: user.id, email: user.email, role: user.role } };
}

// Returns the signed-in user for a cookie token, or null. A valid use extends the session.
async function authenticate(token) {
  if (!token) return null;
  const id = hashToken(token);
  const user = await sessionData.findUserByValidSession(id);
  if (!user) return null;
  await sessionData.extend(id, IDLE_DAYS);
  return user;
}

async function logout(token) {
  if (!token) return;
  await sessionData.remove(hashToken(token));
}

module.exports = { login, authenticate, logout, SESSION_IDLE_MS };
