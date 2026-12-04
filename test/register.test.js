'use strict';

// Registration with email and password (AC-2), the confirmation email (AC-45), and the guard
// against account pre-hijacking when Google proves an address (AC-44). Email goes to a fake
// mailer that records each message: no real email is sent.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { startTestApp } = require('./helpers');
const authService = require('../src/services/authService');

const mailer = {
  sent: [],
  failNext: false,
  async sendEmail(message) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('Brevo could not be reached (test)');
    }
    this.sent.push(message);
  },
};

let t;
const emails = [];

before(async () => {
  t = await startTestApp({ mailer });
});

after(async () => {
  await t.pool.query('DELETE FROM users WHERE email = ANY($1)', [emails]);
  await t.cleanup();
});

const PASSWORD = 'a long enough password';

function newEmail() {
  const email = `reg-${crypto.randomUUID()}@example.com`;
  emails.push(email);
  return email;
}

function register(body) {
  return t.request('POST', '/api/auth/register', { body });
}

function login(email, password = PASSWORD) {
  return t.request('POST', '/api/auth/login', { body: { email, password } });
}

async function userRow(email) {
  const result = await t.pool.query('SELECT id, role, password_hash, email_verified, google_sub FROM users WHERE email = $1', [email]);
  return result.rows[0];
}

// The link in the last email sent to this address.
function linkSentTo(email) {
  const message = [...mailer.sent].reverse().find((m) => m.to === email);
  assert.ok(message, `an email was sent to ${email}`);
  const match = message.text.match(/(\S+\/api\/auth\/confirm\?token=([A-Za-z0-9_-]{43}))/);
  assert.ok(match, 'the email holds a confirmation link');
  return { url: new URL(match[1]), token: match[2], message };
}

function open(url) {
  return t.request('GET', `${url.pathname}${url.search}`);
}

// ---- AC-2: registration ---------------------------------------------------------------------

test('AC-2 a visitor who registers gets 201 and a message to check their email; a student row with a bcrypt hash is stored', async () => {
  const email = newEmail();

  const response = await register({ email: `  ${email.toUpperCase()} `, password: PASSWORD });

  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.emailSent, true);
  assert.match(body.message, /confirmation link/);
  assert.equal(response.headers.getSetCookie().length, 0, 'not signed in before confirming');

  const row = await userRow(email);
  assert.equal(row.role, 'student');
  assert.notEqual(row.password_hash, PASSWORD, 'never stored as text');
  assert.match(row.password_hash, /^\$2[aby]\$10\$/, 'a bcrypt hash, cost 10');
  assert.ok(await bcrypt.compare(PASSWORD, row.password_hash));
  assert.equal(row.email_verified, false);
});

test('AC-2 the role cannot be chosen: a registration that asks for admin still creates a student', async () => {
  const email = newEmail();
  assert.equal((await register({ email, password: PASSWORD, role: 'admin' })).status, 201);
  assert.equal((await userRow(email)).role, 'student');
});

test('AC-2 an email that already has an account is refused with 409, nothing changes and no email is sent', async () => {
  const existing = await t.newStudent();
  const before = await userRow(existing.email);
  const sentBefore = mailer.sent.length;
  const response = await register({ email: existing.email, password: 'another long password' });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, 'An account with this email already exists. Sign in instead.');
  assert.deepEqual(await userRow(existing.email), before);
  assert.equal(mailer.sent.length, sentBefore);
});

test('AC-2 invalid details are refused with 400 naming the problem, and no row is stored', async () => {
  const email = newEmail();
  const cases = [
    [{}, /required/],
    [{ email: 'not-an-email', password: PASSWORD }, /valid email/],
    [{ email, password: 'short' }, /at least 10/],
    [{ email, password: 'x'.repeat(73) }, /72 bytes/],
    [{ email, password: 42 }, /required/],
  ];
  for (const [body, message] of cases) {
    const response = await register(body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.match((await response.json()).error, message, JSON.stringify(body));
  }
  assert.equal(await userRow(email), undefined);
});

test('AC-2 the register page is public, has labelled fields, and is linked from the sign-in page', async () => {
  const page = await t.request('GET', '/register');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<title>Create an account - Lab booking<\/title>/);
  for (const id of ['email', 'password', 'confirm']) assert.match(html, new RegExp(`<label for="${id}">`), id);
  assert.match(html, /autocomplete="new-password"/);
  assert.match(await (await t.request('GET', '/login')).text(), /href="\/register"/);
  const script = await (await t.request('GET', '/js/register.js')).text();
  assert.match(script, /fetch\('\/api\/auth\/register'/);
  assert.match(script, /Creating your account…/, 'a loading state');
  assert.match(script, /successBox\.textContent = body\.message/, 'the server says what happens next');
});

test('AC-2 the browser checks the form before sending it: matching passwords, length, email', () => {
  const ui = require('../public/js/ui');
  const ok = { email: 'a@b.c', password: PASSWORD, confirm: PASSWORD };
  assert.equal(ui.validateRegistration(ok), '');
  assert.equal(ui.validateRegistration({ ...ok, email: 'nope' }), 'Enter a valid email address.');
  assert.equal(ui.validateRegistration({ ...ok, password: 'short', confirm: 'short' }), 'Use at least 10 characters for the password.');
  assert.equal(ui.validateRegistration({ ...ok, password: 'é'.repeat(37), confirm: 'é'.repeat(37) }), 'Keep the password to at most 72 bytes.');
  assert.equal(ui.validateRegistration({ ...ok, confirm: 'something else' }), 'The two passwords do not match.');
});

test('AC-2 a database failure while registering is passed on, not reported as "email taken"', async () => {
  const userData = require('../src/data/userData');
  const original = userData.createPasswordUser;
  userData.createPasswordUser = async () => { throw new Error('connection lost'); };
  try {
    await assert.rejects(authService.register(newEmail(), PASSWORD, { mailer, baseUrl: 'http://x' }), /connection lost/);
  } finally {
    userData.createPasswordUser = original;
  }
});

// ---- AC-45: the confirmation email ------------------------------------------------------------

test('AC-45 signing in before confirming is refused with 403; the link confirms the address once, then sign-in works', async () => {
  const email = newEmail();
  await register({ email, password: PASSWORD });

  const early = await login(email);
  assert.equal(early.status, 403);
  assert.equal((await early.json()).code, 'EmailNotConfirmedError');
  assert.equal(early.headers.getSetCookie().length, 0);

  const { url, token, message } = linkSentTo(email);
  assert.equal(message.subject, 'Confirm your email for Lab booking');
  const stored = await t.pool.query('SELECT token_hash FROM email_confirmations WHERE user_id = $1', [(await userRow(email)).id]);
  assert.equal(stored.rows[0].token_hash, crypto.createHash('sha256').update(token).digest('hex'), 'only the hash is stored');

  const confirmed = await open(url);
  assert.equal(confirmed.status, 302);
  assert.equal(confirmed.headers.get('location'), '/login?confirmed=1');
  assert.equal((await userRow(email)).email_verified, true);
  assert.equal((await login(email)).status, 200);

  const again = await open(url);
  assert.equal(again.headers.get('location'), '/login?error=confirm_invalid', 'a link works once');
});

test('AC-45 an expired, unknown or missing link confirms nothing', async () => {
  const email = newEmail();
  await register({ email, password: PASSWORD });
  const { url } = linkSentTo(email);
  await t.pool.query("UPDATE email_confirmations SET expires_at = now() - interval '1 minute'");

  for (const path of [`${url.pathname}${url.search}`, '/api/auth/confirm?token=made-up', '/api/auth/confirm']) {
    const response = await t.request('GET', path);
    assert.equal(response.headers.get('location'), '/login?error=confirm_invalid', path);
  }
  assert.equal((await userRow(email)).email_verified, false);
});

test('AC-45 asking for a new link answers the same whatever the email, sends only to unconfirmed accounts, and replaces the old link', async () => {
  const email = newEmail();
  await register({ email, password: PASSWORD });
  const first = linkSentTo(email).url;
  const confirmedStudent = await t.newStudent();
  const answers = [];
  const sentBefore = mailer.sent.length;

  for (const who of [email, confirmedStudent.email, 'nobody-at-all@example.com', 'not an email']) {
    const response = await t.request('POST', '/api/auth/resend-confirmation', { body: { email: who } });
    answers.push([response.status, (await response.json()).message]);
  }

  assert.equal(new Set(answers.map(JSON.stringify)).size, 1, 'one answer for every email: nothing about which accounts exist');
  assert.equal(answers[0][0], 202);
  assert.equal(mailer.sent.length, sentBefore + 1, 'only the unconfirmed account gets a new email');
  const second = linkSentTo(email).url;
  assert.notEqual(second.search, first.search);
  assert.equal((await open(first)).headers.get('location'), '/login?error=confirm_invalid', 'the old link no longer works');
  assert.equal((await open(second)).headers.get('location'), '/login?confirmed=1');
});

test('AC-45 at most 3 new links per email an hour; further requests get the same answer and send nothing', async () => {
  const email = newEmail();
  await register({ email, password: PASSWORD });
  const sentBefore = mailer.sent.length;
  for (let i = 0; i < 5; i += 1) {
    const response = await t.request('POST', '/api/auth/resend-confirmation', { body: { email } });
    assert.equal(response.status, 202);
  }
  assert.equal(mailer.sent.length, sentBefore + 3);
});

test('AC-45 if the email cannot be sent, the account still exists and the answer says to ask for a new link', async () => {
  const email = newEmail();
  mailer.failNext = true;
  const warned = [];
  const original = console.warn;
  console.warn = (m) => warned.push(m);
  try {
    const response = await register({ email, password: PASSWORD });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.emailSent, false);
    assert.match(body.message, /could not be sent/);
  } finally {
    console.warn = original;
  }
  assert.ok(await userRow(email));
  assert.match(warned.join('\n'), /confirmation email not sent: Brevo could not be reached/);
  assert.doesNotMatch(warned.join('\n'), new RegExp(email), 'the address is not logged');
});

test('AC-45 without an email service configured, registering is refused with 503 and creates nothing', async () => {
  const off = await startTestApp({ mailer: null });
  try {
    const email = newEmail();
    const response = await off.request('POST', '/api/auth/register', { body: { email, password: PASSWORD } });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /not available/);
    assert.equal(await userRow(email), undefined);
  } finally {
    await off.cleanup({ keepPool: true });
  }
});

test('AC-45 the sign-in page offers a new link after a 403 and tells the user when the address is confirmed', async () => {
  const html = await (await t.request('GET', '/login')).text();
  assert.match(html, /id="resend" [^>]*hidden/);
  const script = await (await t.request('GET', '/js/login.js')).text();
  assert.match(script, /EmailNotConfirmedError/);
  assert.match(script, /\/api\/auth\/resend-confirmation/);
  assert.match(script, /Enter your email above, then ask for a new link\./, 'no request with an empty email field');
  const ui = require('../public/js/ui');
  assert.match(ui.loginNotice('confirmed'), /confirmed/);
  assert.match(ui.googleErrorMessage('confirm_invalid'), /expired|used/);
});

// ---- AC-44: Google proves an address ------------------------------------------------------

test('AC-44 an unconfirmed registered account loses its password when the real owner signs in with Google', async () => {
  const email = newEmail();
  const impostorPassword = 'the impostor knows this';
  await register({ email, password: impostorPassword });
  const { id } = await userRow(email);

  const session = await authService.loginWithGoogle({ sub: `google-${crypto.randomUUID()}`, email, emailVerified: true });

  assert.equal(session.user.id, id, 'still one account');
  const row = await userRow(email);
  assert.equal(row.password_hash, null, 'the unconfirmed password is gone');
  assert.equal(row.email_verified, true);
  assert.equal((await login(email, impostorPassword)).status, 401, 'the impostor can no longer sign in');
});

test('AC-44 a confirmed account keeps its password when Google is linked', async () => {
  const email = newEmail();
  await register({ email, password: PASSWORD });
  await open(linkSentTo(email).url);
  await authService.loginWithGoogle({ sub: `google-${crypto.randomUUID()}`, email, emailVerified: true });
  assert.equal((await login(email)).status, 200);

  const seeded = await t.newStudent(); // made by the app, not by self-registration
  await authService.loginWithGoogle({ sub: `google-${crypto.randomUUID()}`, email: seeded.email, emailVerified: true });
  assert.equal((await login(seeded.email, 'correct horse battery')).status, 200);
});

// ---- the Brevo client ------------------------------------------------------------------

test('AC-45 the Brevo client sends one message with the key in a header, and turns every failure into MailUnavailableError', async () => {
  const { createBrevoClient, MailUnavailableError, ENDPOINT } = require('../src/clients/brevoClient');
  assert.equal(createBrevoClient({ apiKey: '', sender: 'a@b.c' }), null);
  assert.equal(createBrevoClient({ apiKey: 'k', sender: '' }), null);

  const calls = [];
  const ok = createBrevoClient({ apiKey: 'test-key', sender: 'labs@example.com', fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response('{}', { status: 201 }); } });
  await ok.sendEmail({ to: 'student@example.com', subject: 'S', text: 'T' });
  assert.equal(calls[0].url, ENDPOINT);
  assert.equal(calls[0].init.headers['api-key'], 'test-key');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    sender: { email: 'labs@example.com', name: 'Lab booking' }, to: [{ email: 'student@example.com' }], subject: 'S', textContent: 'T',
  });

  const refused = createBrevoClient({ apiKey: 'k', sender: 's@x.y', fetchImpl: async () => new Response(JSON.stringify({ code: 'unauthorized' }), { status: 401 }) });
  await assert.rejects(refused.sendEmail({ to: 'a@b.c', subject: 'S', text: 'T' }), /refused the message \(401: unauthorized\)/);
  const plain = createBrevoClient({ apiKey: 'k', sender: 's@x.y', fetchImpl: async () => new Response('down', { status: 503 }) });
  await assert.rejects(plain.sendEmail({ to: 'a@b.c', subject: 'S', text: 'T' }), /refused the message \(503\)/);
  const offline = createBrevoClient({ apiKey: 'k', sender: 's@x.y', fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(offline.sendEmail({ to: 'a@b.c', subject: 'S', text: 'T' }), MailUnavailableError);

  const hanging = createBrevoClient({
    apiKey: 'k', sender: 's@x.y', timeoutMs: 30,
    fetchImpl: (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))),
  });
  const keepAlive = setTimeout(() => {}, 2000);
  await assert.rejects(hanging.sendEmail({ to: 'a@b.c', subject: 'S', text: 'T' }), /no answer within 30 ms/);
  clearTimeout(keepAlive);
});

test('AC-45 a new link is never sent without a mail service, for a malformed email, or to a Google-only account', async () => {
  const sentBefore = mailer.sent.length;
  const googleOnly = newEmail();
  await authService.loginWithGoogle({ sub: `google-${crypto.randomUUID()}`, email: googleOnly, emailVerified: true });
  const unconfirmed = newEmail();
  await register({ email: unconfirmed, password: PASSWORD });
  const afterRegister = mailer.sent.length;

  await authService.resendConfirmation(unconfirmed, { mailer: null, baseUrl: 'http://x' });
  for (const email of [undefined, 42, `${'x'.repeat(250)}@example.com`, googleOnly]) {
    await authService.resendConfirmation(email, { mailer, baseUrl: 'http://x' });
  }

  assert.equal(afterRegister, sentBefore + 1, 'only the registration email');
  assert.equal(mailer.sent.length, afterRegister, 'none of these sent anything');
});
