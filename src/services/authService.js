'use strict';

const bcrypt = require('bcrypt');
const crypto = require('node:crypto');
const userData = require('../data/userData');
const sessionData = require('../data/sessionData');
const confirmationData = require('../data/confirmationData');
const { DuplicateRowError } = require('../data/errors');
const { createRateLimiter } = require('./rateLimiter');
const {
  ValidationError,
  InvalidCredentialsError,
  GoogleSignInRefusedError,
  TooManyAttemptsError,
  EmailTakenError,
  EmailNotConfirmedError,
  ServiceUnavailableError,
} = require('./errors');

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
  // Only after the right password, so this answer tells a guesser nothing (AC-45).
  if (!user.email_verified) throw new EmailNotConfirmedError();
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
    // An account made by self-registration has an address nobody had proved: whoever registered
    // it may not be its owner. Google has just proved the owner, so that password goes (AC-44).
    const user = await userData.linkGoogle(existing.id, sub, { removePassword: !existing.email_verified });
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

// ---- registration and the confirmation email (AC-2, AC-45) --------------------------------------

// A new student registers with email and password and gets an email with a one-time link; until
// the link is opened the account cannot sign in. The role is always student, never taken from the
// request. mailer: { sendEmail({ to, subject, text }) } or null when email is not set up.
// baseUrl: the address the link points to. Only the address and the link go to the mail service.
const MIN_PASSWORD_LENGTH = 10;
const CONFIRMATION_HOURS = 24;
const resendRequests = createRateLimiter({ limit: 3, windowMs: 60 * 60 * 1000 });

// Creates a fresh link for the user (older ones stop working) and emails it. Resolves to whether
// the email went out; a failure is logged with its reason only, never the address or the link.
async function sendConfirmation(user, { mailer, baseUrl }) {
  await confirmationData.removeExpired(); // housekeeping, like expired sessions
  const token = crypto.randomBytes(32).toString('base64url');
  await confirmationData.replaceForUser(user.id, hashToken(token), CONFIRMATION_HOURS);
  const link = `${baseUrl.replace(/\/+$/, '')}/api/auth/confirm?token=${token}`;
  try {
    await mailer.sendEmail({
      to: user.email,
      subject: 'Confirm your email for Lab booking',
      text: `Open this link to confirm your email and finish creating your Lab booking account:\n\n${link}\n\n`
        + `The link works once and expires in ${CONFIRMATION_HOURS} hours. If you did not register, ignore this email.`,
    });
    return true;
  } catch (err) {
    console.warn(`confirmation email not sent: ${err.message}`);
    return false;
  }
}

async function register(rawEmail, rawPassword, { mailer, baseUrl }) {
  if (!mailer) throw new ServiceUnavailableError('Creating an account is not available right now: email is not set up.');
  const { email, password } = validateCredentials(rawEmail, rawPassword);
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new ValidationError(`Use at least ${MIN_PASSWORD_LENGTH} characters for the password.`);
  }
  const passwordHash = await bcrypt.hash(password, 10);
  let user;
  try {
    user = await userData.createPasswordUser(email, passwordHash);
  } catch (err) {
    if (err instanceof DuplicateRowError) throw new EmailTakenError();
    throw err;
  }
  const emailSent = await sendConfirmation(user, { mailer, baseUrl });
  return { user: { id: user.id, email: user.email, role: user.role }, emailSent };
}

// The link from the email. Resolves to the confirmed user, or null for an unknown, used or expired link.
async function confirmEmail(token) {
  if (typeof token !== 'string' || token === '') return null;
  return confirmationData.consume(hashToken(token));
}

// "Send the link again". The caller learns nothing about which accounts exist: the route gives the
// same answer whatever happens here. At most 3 requests per email an hour.
async function resendConfirmation(rawEmail, { mailer, baseUrl }) {
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!mailer || !email.includes('@') || email.length > MAX_EMAIL_LENGTH) return;
  if (resendRequests.isBlocked(email)) return;
  resendRequests.record(email);
  const user = await userData.findByEmail(email);
  if (!user || user.email_verified || !user.password_hash) return;
  await sendConfirmation(user, { mailer, baseUrl });
}

module.exports = {
  login,
  register,
  confirmEmail,
  resendConfirmation,
  loginWithGoogle,
  authenticate,
  logout,
  SESSION_IDLE_MS,
  MIN_PASSWORD_LENGTH,
};
