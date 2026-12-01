'use strict';

// The provider client, tested with a fake fetch: no network, no key, no cost.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGeminiClient, ModelUnavailableError, DEFAULT_MODEL } = require('../src/clients/geminiClient');

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { impl, calls };
}

function reply(status, body) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

function geminiText(text) {
  return reply(200, { candidates: [{ content: { parts: [{ text }] } }] });
}

test('AC-30 without an API key there is no client, so the feature uses its fallback', () => {
  assert.equal(createGeminiClient({ apiKey: '' }), null);
  assert.equal(createGeminiClient({ apiKey: null }), null); // not undefined: that would read GEMINI_API_KEY from .env
});

test('AC-29 the client asks Gemini for JSON, sends the key in a header and not in the URL, and parses the answer', async () => {
  const fake = fakeFetch(() => geminiText('{"suggestions":[{"id":7,"reason":"fits"}]}'));
  const client = createGeminiClient({ apiKey: 'test-key', model: DEFAULT_MODEL, fetchImpl: fake.impl });

  const answer = await client.generateJson('the prompt');

  assert.deepEqual(answer, { suggestions: [{ id: 7, reason: 'fits' }] });
  assert.equal(client.name, `Gemini ${DEFAULT_MODEL}`);
  const { url, init } = fake.calls[0];
  assert.match(url, new RegExp(`/models/${DEFAULT_MODEL}:generateContent$`));
  assert.ok(!url.includes('test-key'), 'the key is not in the URL');
  assert.equal(init.headers['x-goog-api-key'], 'test-key');
  const sent = JSON.parse(init.body);
  assert.equal(sent.contents[0].parts[0].text, 'the prompt');
  assert.equal(sent.generationConfig.responseMimeType, 'application/json');
  assert.ok(init.signal instanceof AbortSignal, 'every call has a timeout signal');
});

test('AC-30 a model that never answers is abandoned after the timeout', async () => {
  // The fake waits until the client's own timeout aborts it, like a provider that hangs.
  const fake = fakeFetch((url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  }));
  const client = createGeminiClient({ apiKey: 'k', timeoutMs: 50, fetchImpl: fake.impl });

  // AbortSignal.timeout does not keep Node alive by itself; in the app the HTTP server does.
  const keepAlive = setTimeout(() => {}, 5000);
  const started = Date.now();
  const err = await client.generateJson('p').catch((e) => e);
  clearTimeout(keepAlive);

  assert.ok(err instanceof ModelUnavailableError);
  assert.match(err.message, /no answer within 50 ms/);
  assert.ok(Date.now() - started < 2000, 'it did not wait long');
});

test('AC-30 rate limiting, server errors, network errors and unusable answers all become ModelUnavailableError', async () => {
  const cases = [
    [() => reply(429, { error: 'quota' }), /rate-limited/],
    [() => reply(500, 'oops'), /status 500\.$/],
    [() => reply(404, { error: { message: 'This model models/old is no longer available to new users.' } }),
      /status 404: This model models\/old is no longer available to new users\.\.$/],
    [() => reply(503, { error: {} }), /status 503\.$/],
    [() => { throw new TypeError('fetch failed'); }, /could not be reached/],
    [() => reply(200, 'not json at all'), /could not be reached/],
    [() => reply(200, { candidates: [] }), /no answer/],
    [() => reply(200, { candidates: [{ content: { parts: 'x' } }] }), /no answer/],
    [() => geminiText('Sure! Here are some labs.'), /not return valid JSON/],
  ];
  for (const [handler, expected] of cases) {
    const client = createGeminiClient({ apiKey: 'k', fetchImpl: fakeFetch(handler).impl });
    const err = await client.generateJson('p').catch((e) => e);
    assert.ok(err instanceof ModelUnavailableError, String(err));
    assert.match(err.message, expected);
  }
});

test('AC-29 the model name comes from the option, and parts without text are skipped', async () => {
  const fake = fakeFetch(() => reply(200, { candidates: [{ content: { parts: [{}, { text: '{"suggestions":[]}' }] } }] }));
  const client = createGeminiClient({ apiKey: 'k', model: 'gemini-3.8-flash', fetchImpl: fake.impl });
  assert.deepEqual(await client.generateJson('p'), { suggestions: [] });
  assert.match(fake.calls[0].url, /gemini-3\.8-flash:generateContent/);
});
