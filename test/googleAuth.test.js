'use strict';

// Sign in with Google. The real client and routes run; only Google's token endpoint is a fake
// fetch, which answers with an ID token the test builds. No network, no real Google account.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startTestApp } = require('./helpers');
const authService = require('../src/services/authService');
const userData = require('../src/data/userData');
const { DuplicateRowError } = require('../src/data/errors');
const { GoogleSignInRefusedError } = require('../src/services/errors');
const { createGoogleClient, GoogleSignInError, TOKEN_ENDPOINT } = require('../src/clients/googleOAuthClient');

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const BASE = 'https://lab.example.org';

// What the fake Google answers next, and what it was sent.
const google = { claims: null, status: 200, calls: [] };

function idToken(claims) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
}

function claimsFor(overrides = {}) {
  return {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: `google-${crypto.randomUUID()}`,
    email: `g-${crypto.randomUUID()}@gmail.com`,
    email_verified: true,
    ...overrides,
  };
}

async function fakeGoogleFetch(url, init) {
  google.calls.push({ url, body: new URLSearchParams(init.body) });
  return new Response(JSON.stringify(google.status === 200 ? { id_token: idToken(google.claims) } : { error: 'invalid_grant' }), {
    status: google.status,
  });
}

const client = createGoogleClient({ clientId: CLIENT_ID, clientSecret: 'test-secret', baseUrl: `${BASE}/`, fetchImpl: fakeGoogleFetch });

let t;
const createdEmails = [];

before(async () => {
  t = await startTestApp({ googleClient: client });
});

after(async () => {
  await t.pool.query('DELETE FROM users WHERE email = ANY($1)', [createdEmails]);
  await t.cleanup();
});

// /start, as a browser: returns Google's URL and the attempt cookie.
async function start() {
  const response = await t.request('GET', '/api/auth/google/start');
  assert.equal(response.status, 302);
  const cookie = response.headers.getSetCookie().find((c) => c.startsWith('google_signin='));
  return { location: new URL(response.headers.get('location')), setCookie: cookie, cookie: cookie.split(';')[0] };
}

// The whole round trip: /start, "Google", then /callback with the code and Google's claims.
async function signInWithGoogle(claims, { stateOverride } = {}) {
  google.claims = claims;
  createdEmails.push(claims.email.toLowerCase());
  const { location, cookie } = await start();
  const state = stateOverride ?? location.searchParams.get('state');
  const response = await t.request('GET', `/api/auth/google/callback?code=the-code&state=${encodeURIComponent(state)}`, { cookie });
  const sid = response.headers.getSetCookie().find((c) => c.startsWith('sid='));
  return { response, location, sid: sid ? sid.split(';')[0] : null };
}

test('AC-39 /start sends the browser to Google with state, a PKCE S256 challenge and the exact redirect URI', async () => {
  const { location, setCookie } = await start();

  assert.equal(`${location.origin}${location.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
  const p = location.searchParams;
  assert.equal(p.get('client_id'), CLIENT_ID);
  assert.equal(p.get('redirect_uri'), 'https://lab.example.org/api/auth/google/callback', 'no double slash');
  assert.equal(p.get('response_type'), 'code');
  assert.equal(p.get('scope'), 'openid email');
  assert.equal(p.get('code_challenge_method'), 'S256');
  assert.match(p.get('state'), /^[A-Za-z0-9_-]{43}$/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Path=\/api\/auth\/google/);
  assert.ok(!location.toString().includes('test-secret'), 'the client secret never goes to the browser');

  const second = await start();
  assert.notEqual(second.location.searchParams.get('state'), p.get('state'), 'a fresh state every time');
});

test('AC-2 AC-39 a new Google user is signed in as a student, and the code is exchanged with the PKCE verifier', async () => {
  const claims = claimsFor();
  const { response, location, sid } = await signInWithGoogle(claims);

  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/labs');
  assert.ok(sid, 'a session cookie is set');
  const me = await (await t.request('GET', '/api/auth/me', { cookie: sid })).json();
  assert.equal(me.user.email, claims.email);
  assert.equal(me.user.role, 'student');

  const sent = google.calls.at(-1);
  assert.equal(sent.url, TOKEN_ENDPOINT);
  assert.equal(sent.body.get('grant_type'), 'authorization_code');
  assert.equal(sent.body.get('code'), 'the-code');
  assert.equal(sent.body.get('client_secret'), 'test-secret');
  const challenge = crypto.createHash('sha256').update(sent.body.get('code_verifier')).digest('base64url');
  assert.equal(challenge, location.searchParams.get('code_challenge'), 'the verifier matches the challenge sent to Google');

  const row = await t.pool.query('SELECT password_hash, google_sub FROM users WHERE email = $1', [claims.email]);
  assert.deepEqual(row.rows[0], { password_hash: null, google_sub: claims.sub });
});

test('AC-39 the attempt cookie is cleared after the callback, so a callback cannot be replayed', async () => {
  google.claims = claimsFor();
  createdEmails.push(google.claims.email);
  const { location, cookie } = await start();
  const url = `/api/auth/google/callback?code=c&state=${location.searchParams.get('state')}`;
  const first = await t.request('GET', url, { cookie });
  assert.match(first.headers.getSetCookie().find((c) => c.startsWith('google_signin=')), /Expires=Thu, 01 Jan 1970/);
  const replay = await t.request('GET', url); // the browser no longer has the cookie
  assert.equal(replay.headers.get('location'), '/login?error=google_state');
});

test('AC-40 a callback whose state does not match, or with no attempt cookie, is refused and the code is never exchanged', async () => {
  const before = google.calls.length;
  const forged = await signInWithGoogle(claimsFor(), { stateOverride: 'attacker-chosen-state' });
  assert.equal(forged.response.headers.get('location'), '/login?error=google_state');
  assert.equal(forged.sid, null);

  const noCookie = await t.request('GET', '/api/auth/google/callback?code=c&state=s');
  assert.equal(noCookie.headers.get('location'), '/login?error=google_state');
  const noCode = await t.request('GET', '/api/auth/google/callback?state=s', { cookie: (await start()).cookie });
  assert.equal(noCode.headers.get('location'), '/login?error=google_state');
  assert.equal(google.calls.length, before, 'Google was never asked to exchange those codes');
});

test('AC-40 a user who cancels at Google comes back to /login with a message, not signed in', async () => {
  const { cookie } = await start();
  const response = await t.request('GET', '/api/auth/google/callback?error=access_denied&state=x', { cookie });
  assert.equal(response.headers.get('location'), '/login?error=google_cancelled');
});

test('AC-41 an existing account with the same verified email is linked, not duplicated, and keeps its password', async () => {
  const local = await t.newStudent();
  const claims = claimsFor({ email: local.email.toUpperCase() });

  const { sid } = await signInWithGoogle(claims);

  const me = await (await t.request('GET', '/api/auth/me', { cookie: sid })).json();
  assert.equal(me.user.id, local.id, 'the same account');
  const count = await t.pool.query('SELECT count(*)::int AS n FROM users WHERE email = $1', [local.email]);
  assert.equal(count.rows[0].n, 1);
  assert.equal((await t.signIn(local)).startsWith('sid='), true, 'the password still works');

  const again = await signInWithGoogle({ ...claims, email: 'changed-at-google@example.com' });
  const meAgain = await (await t.request('GET', '/api/auth/me', { cookie: again.sid })).json();
  assert.equal(meAgain.user.id, local.id, 'recognised by the Google account id, not the email');
});

test('AC-41 an email Google has not verified is never linked or used to create an account', async () => {
  const local = await t.newStudent();
  const toExisting = await signInWithGoogle(claimsFor({ email: local.email, email_verified: false }));
  assert.equal(toExisting.response.headers.get('location'), '/login?error=google_unverified');
  const linked = await t.pool.query('SELECT google_sub FROM users WHERE id = $1', [local.id]);
  assert.equal(linked.rows[0].google_sub, null);

  const fresh = claimsFor({ email_verified: false });
  const toNew = await signInWithGoogle(fresh);
  assert.equal(toNew.response.headers.get('location'), '/login?error=google_unverified');
  assert.equal((await t.pool.query('SELECT 1 FROM users WHERE email = $1', [fresh.email])).rowCount, 0);
});

test('AC-41 an account already linked to one Google account is not taken over by another', async () => {
  const first = claimsFor();
  await signInWithGoogle(first);
  const intruder = await signInWithGoogle(claimsFor({ email: first.email }));
  assert.equal(intruder.response.headers.get('location'), '/login?error=google_conflict');
  const row = await t.pool.query('SELECT google_sub FROM users WHERE email = $1', [first.email]);
  assert.equal(row.rows[0].google_sub, first.sub);
});

test('AC-41 a Google-only account cannot sign in with a password, and gets the same answer as a wrong one', async () => {
  const claims = claimsFor();
  await signInWithGoogle(claims);
  const response = await t.request('POST', '/api/auth/login', { body: { email: claims.email, password: 'anything at all' } });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Incorrect email or password.' });
});

test('AC-40 when Google refuses the code or cannot be reached, the user is told and the reason is logged', async () => {
  google.status = 400;
  const warned = [];
  const original = console.warn;
  console.warn = (m) => warned.push(m);
  try {
    const { response, sid } = await signInWithGoogle(claimsFor());
    assert.equal(response.headers.get('location'), '/login?error=google_failed');
    assert.equal(sid, null);
  } finally {
    console.warn = original;
    google.status = 200;
  }
  assert.match(warned[0], /Google refused the code \(400: invalid_grant\)/);
});

test('AC-40 without a Google client configured, the button is replaced by a note and /start says so', async () => {
  const off = await startTestApp({ googleClient: null });
  try {
    assert.deepEqual(await (await off.request('GET', '/api/auth/google/enabled')).json(), { enabled: false });
    assert.equal((await off.request('GET', '/api/auth/google/start')).headers.get('location'), '/login?error=google_unavailable');
    assert.equal((await off.request('GET', '/api/auth/google/callback?code=c&state=s')).headers.get('location'), '/login?error=google_unavailable');
  } finally {
    await off.cleanup({ keepPool: true });
  }
  assert.deepEqual(await (await t.request('GET', '/api/auth/google/enabled')).json(), { enabled: true });
  assert.equal(createGoogleClient({ clientId: '', clientSecret: 's', baseUrl: BASE }), null);
  assert.equal(createGoogleClient({ clientId: 'x', clientSecret: 's', baseUrl: '' }), null);
});

test('AC-40 the login page offers the Google button and turns every callback reason into a sentence', async () => {
  const html = await (await t.request('GET', '/login')).text();
  assert.match(html, /<a id="google-signin" class="button-link google" href="\/api\/auth\/google\/start">Sign in with Google<\/a>/);
  const ui = require('../public/js/ui');
  for (const reason of ['google_unavailable', 'google_cancelled', 'google_state', 'google_failed', 'google_unverified', 'google_conflict']) {
    assert.ok(ui.googleErrorMessage(reason).length > 10, reason);
  }
  assert.equal(ui.googleErrorMessage('<script>'), '', 'anything else in the address is ignored');
  assert.equal(ui.googleErrorMessage('constructor'), '');
});

// ---- the client's checks on Google's answer -------------------------------------------

test('AC-40 an ID token with the wrong issuer, audience, an expired time or no account is rejected', async () => {
  const cases = [
    [{ iss: 'https://evil.example' }, /wrong issuer/],
    [{ aud: 'someone-elses-client' }, /another client/],
    [{ exp: Math.floor(Date.now() / 1000) - 10 }, /expired/],
    [{ exp: 'soon' }, /expired/],
    [{ sub: '' }, /no account id or email/],
    [{ email: undefined }, /no account id or email/],
  ];
  for (const [override, message] of cases) {
    google.claims = claimsFor(override);
    await assert.rejects(client.exchangeCode({ code: 'c', verifier: 'v' }), message, JSON.stringify(override));
  }
  const accepted = createGoogleClient({ clientId: CLIENT_ID, clientSecret: 's', baseUrl: BASE, fetchImpl: fakeGoogleFetch });
  google.claims = claimsFor({ iss: 'accounts.google.com', email_verified: 'true' });
  assert.equal((await accepted.exchangeCode({ code: 'c', verifier: 'v' })).emailVerified, false, 'only the boolean true counts');
});

test('AC-40 a missing or unreadable ID token, a timeout and a network failure all become GoogleSignInError', async () => {
  const answering = (body, status = 200) => createGoogleClient({
    clientId: CLIENT_ID, clientSecret: 's', baseUrl: BASE, fetchImpl: async () => new Response(body, { status }),
  });
  await assert.rejects(answering('{}').exchangeCode({ code: 'c', verifier: 'v' }), /no ID token/);
  await assert.rejects(answering(JSON.stringify({ id_token: 'a.%%%.c' })).exchangeCode({ code: 'c', verifier: 'v' }), /could not be read/);
  await assert.rejects(answering('not json', 500).exchangeCode({ code: 'c', verifier: 'v' }), /refused the code \(500\)/);

  const hanging = createGoogleClient({
    clientId: CLIENT_ID, clientSecret: 's', baseUrl: BASE, timeoutMs: 30,
    fetchImpl: (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))),
  });
  const keepAlive = setTimeout(() => {}, 2000);
  const err = await hanging.exchangeCode({ code: 'c', verifier: 'v' }).catch((e) => e);
  clearTimeout(keepAlive);
  assert.ok(err instanceof GoogleSignInError);
  assert.match(err.message, /no answer within 30 ms/);

  const offline = createGoogleClient({
    clientId: CLIENT_ID, clientSecret: 's', baseUrl: BASE, fetchImpl: async () => { throw new TypeError('fetch failed'); },
  });
  await assert.rejects(offline.exchangeCode({ code: 'c', verifier: 'v' }), /could not be reached \(fetch failed\)/);
});

// ---- the service's rare paths -----------------------------------------------------------

test('AC-41 two parallel first sign-ins with one Google account end up as one account', async () => {
  const claims = claimsFor();
  createdEmails.push(claims.email);
  const identity = { sub: claims.sub, email: claims.email, emailVerified: true };
  const results = await Promise.allSettled([authService.loginWithGoogle(identity), authService.loginWithGoogle(identity)]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'fulfilled']);
  assert.equal(results[0].value.user.id, results[1].value.user.id);
});

test('AC-41 a duplicate that is not this Google account is a conflict; other database errors pass through', async () => {
  const original = userData.createGoogleUser;
  try {
    // Another request creates this very account first, then this one hits the unique index.
    const raced = claimsFor();
    createdEmails.push(raced.email);
    userData.createGoogleUser = async (email, sub) => {
      await original(email, sub);
      throw new DuplicateRowError({ code: '23505' });
    };
    const winner = await authService.loginWithGoogle({ sub: raced.sub, email: raced.email, emailVerified: true });
    const row = await t.pool.query('SELECT id FROM users WHERE google_sub = $1', [raced.sub]);
    assert.equal(winner.user.id, row.rows[0].id, 'signed in to the account the other request created');

    userData.createGoogleUser = async () => { throw new DuplicateRowError({ code: '23505' }); };
    const err = await authService.loginWithGoogle({ sub: `nobody-${crypto.randomUUID()}`, email: `x-${crypto.randomUUID()}@gmail.com`, emailVerified: true }).catch((e) => e);
    assert.ok(err instanceof GoogleSignInRefusedError);
    assert.equal(err.reason, 'google_conflict');

    userData.createGoogleUser = async () => { throw new Error('connection lost'); };
    await assert.rejects(
      authService.loginWithGoogle({ sub: `n-${crypto.randomUUID()}`, email: `y-${crypto.randomUUID()}@gmail.com`, emailVerified: true }),
      /connection lost/
    );
  } finally {
    userData.createGoogleUser = original;
  }
});
