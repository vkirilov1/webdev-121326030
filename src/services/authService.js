'use strict';

const bcrypt = require('bcrypt');
const crypto = require('node:crypto');
const userData = require('../data/userData');
const sessionData = require('../data/sessionData');
const { DuplicateRowError } = require('../data/errors');
const { createRateLimiter } = require('./rateLimiter');
const { ValidationError, InvalidCredentialsError, GoogleSignInRefusedError, TooManyAttemptsError } = require('./errors');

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

// One session for a user who has proved who they are, by password or by Google.
async function startSession(user) {
  await sessionData.removeExpired(); // housekeeping on every sign-in (R8)
  const token = crypto.randomBytes(32).toString('base64url');
  await sessionData.create({ id: hashToken(token), userId: user.id, idleDays: IDLE_DAYS, maxDays: MAX_DAYS });
  return { token, user: { id: user.id, email: user.email, role: user.role } };
}

// Password guessing (R2): after 10 failures for one email in 15 minutes, every attempt for that
// email is refused until the window ends, the right password included. Checked before bcrypt, so a
// locked account costs no hashing. Unknown emails are counted the same way, so the answer does not
// reveal which accounts exist.
const MAX_FAILED_LOGINS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const failedLogins = createRateLimiter({ limit: MAX_FAILED_LOGINS, windowMs: LOGIN_WINDOW_MS });

async function login(rawEmail, rawPassword) {
  const { email, password } = validateCredentials(rawEmail, rawPassword);
  if (failedLogins.isBlocked(email)) {
    throw new TooManyAttemptsError(
      'Too many failed sign-ins for this email. Try again later.',
      failedLogins.retryAfterSeconds(email)
    );
  }
  const user = await userData.findByEmail(email);
  // A user who only signs in with Google has no password: same answer, same bcrypt work.
  const hash = user && user.password_hash ? user.password_hash : DUMMY_HASH;
  const passwordMatches = await bcrypt.compare(password, hash);
  if (!user || !user.password_hash || !passwordMatches) {
    failedLogins.record(email);
    throw new InvalidCredentialsError();
  }
  failedLogins.clear(email);
  return startSession(user);
}

// Signs in with an identity Google has confirmed: { sub, email, emailVerified }.
// One person stays one account (SPEC.md, Auth):
// 1. A Google account already linked: that user, whatever its email at Google is now.
// 2. Otherwise only an email Google says is verified is trusted, because linking hands over an
//    existing account: an existing user with that email gets this Google account linked;
// 3. otherwise a new student account is created, with no password.
async function loginWithGoogle({ sub, email, emailVerified }) {
  const linked = await userData.findByGoogleSub(sub);
  if (linked) return startSession(linked);

  if (!emailVerified) throw new GoogleSignInRefusedError('google_unverified');
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await userData.findByEmail(normalizedEmail);
  if (existing) {
    const user = await userData.linkGoogle(existing.id, sub);
    // The account is already linked to a different Google account: never replace that link.
    if (!user) throw new GoogleSignInRefusedError('google_conflict');
    return startSession(user);
  }

  try {
    return startSession(await userData.createGoogleUser(normalizedEmail, sub));
  } catch (err) {
    // A parallel sign-in created the same account a moment ago: try once more, as a returning user.
    if (err instanceof DuplicateRowError) {
      const created = await userData.findByGoogleSub(sub);
      if (created) return startSession(created);
      throw new GoogleSignInRefusedError('google_conflict');
    }
    throw err;
  }
}

// Returns the signed-in user for a cookie token, or null. A valid use extends the session.
async function authenticate(token) {
  // Only a non-empty string can be a token. cookie-parser turns a cookie like sid=j:{...} into an
  // object, which must count as no session rather than crash the hashing (R13).
  if (typeof token !== 'string' || token === '') return null;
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

module.exports = { login, loginWithGoogle, authenticate, logout, SESSION_IDLE_MS };
