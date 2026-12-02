'use strict';

// Sign in with Google: the OAuth 2.0 authorization-code flow with PKCE, over Google's endpoints,
// with fetch and no SDK. The only file that knows Google's URLs and formats.
//
// The two guards:
// - state: a random value the app sends to Google and gets back on the callback. It must match the
//   one kept in the browser's cookie, so a callback the user did not start (a forged link) fails.
// - PKCE: the app sends Google only a hash of a random "verifier" and proves it knows the verifier
//   when it exchanges the code, so a code someone intercepted is useless to them.

const crypto = require('node:crypto');

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const DEFAULT_TIMEOUT_MS = 10000;

// Google did not complete the sign-in: unreachable, refused the code, or sent an answer that
// does not check out. The message goes to the log; the user is told sign-in did not work.
class GoogleSignInError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'GoogleSignInError';
  }
}

function randomToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// A fresh state, PKCE verifier, and the verifier's SHA-256 challenge, for one sign-in attempt.
function newSignInAttempt() {
  const verifier = randomToken();
  return {
    state: randomToken(),
    verifier,
    challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
  };
}

// Returns null when Google sign-in is not configured: the button then says so.
function createGoogleClient({
  clientId = process.env.GOOGLE_CLIENT_ID,
  clientSecret = process.env.GOOGLE_CLIENT_SECRET,
  baseUrl = process.env.PUBLIC_BASE_URL,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = () => Date.now(),
} = {}) {
  if (!clientId || !clientSecret || !baseUrl) return null;

  // Must match an "Authorized redirect URI" in the Google Cloud console, character for character.
  const redirectUri = `${baseUrl.replace(/\/+$/, '')}/api/auth/google/callback`;

  function authorizationUrl({ state, challenge }) {
    const url = new URL(AUTH_ENDPOINT);
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return url.toString();
  }

  // The ID token comes straight from Google's token endpoint over HTTPS, so (OpenID Connect Core
  // 3.1.3.7) the TLS connection vouches for who sent it; its claims are still checked here.
  function readIdToken(idToken) {
    const parts = typeof idToken === 'string' ? idToken.split('.') : [];
    if (parts.length !== 3) throw new GoogleSignInError('Google sent no ID token');
    let claims;
    try {
      claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      throw new GoogleSignInError('the ID token could not be read');
    }
    if (!ISSUERS.has(claims.iss)) throw new GoogleSignInError('the ID token has the wrong issuer');
    if (claims.aud !== clientId) throw new GoogleSignInError('the ID token is for another client');
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now()) throw new GoogleSignInError('the ID token has expired');
    if (typeof claims.sub !== 'string' || !claims.sub || typeof claims.email !== 'string' || !claims.email) {
      throw new GoogleSignInError('the ID token has no account id or email');
    }
    return { sub: claims.sub, email: claims.email, emailVerified: claims.email_verified === true };
  }

  // Exchanges the code from the callback (with the PKCE verifier and the client secret, from the
  // server, never the browser) and returns { sub, email, emailVerified }.
  async function exchangeCode({ code, verifier }) {
    let body;
    try {
      const response = await fetchImpl(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        }).toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new GoogleSignInError(`Google refused the code (${response.status}${body.error ? `: ${body.error}` : ''})`);
      }
    } catch (err) {
      if (err instanceof GoogleSignInError) throw err;
      const reason = err.name === 'TimeoutError' ? `no answer within ${timeoutMs} ms` : err.message;
      throw new GoogleSignInError(`Google could not be reached (${reason})`, { cause: err });
    }
    return readIdToken(body.id_token);
  }

  return { redirectUri, authorizationUrl, exchangeCode };
}

module.exports = { createGoogleClient, newSignInAttempt, GoogleSignInError, AUTH_ENDPOINT, TOKEN_ENDPOINT };
