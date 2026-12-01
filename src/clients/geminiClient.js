'use strict';

// The only file that knows which model provider the app uses: Google Gemini, called over its
// REST API with fetch (no SDK). Swapping providers means writing another file with the same
// shape: an object with generateJson(prompt) that resolves to parsed JSON or throws
// ModelUnavailableError. The recommendation service never sees the provider's name or format.

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
// Small, fast, and on the free tier. A version, not a "-latest" alias, so its behaviour does not
// change under us. Google closes older versions to new API keys (2.5 answers 404 since late 2026).
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_TIMEOUT_MS = 10000;

// Every way the model can fail ends as this one error, so the caller has one thing to catch
// and fall back on: no answer in time, network down, rate limit (429), any other error status,
// or an answer that is not the JSON we asked for.
class ModelUnavailableError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'ModelUnavailableError';
  }
}

// Google's own explanation of an error status (for example "model ... is no longer available"),
// shortened, for the log. It describes the request URL and model, never the prompt.
async function providerReason(response) {
  try {
    const message = (await response.json())?.error?.message;
    return typeof message === 'string' && message ? `: ${message.slice(0, 200)}` : '';
  } catch {
    return '';
  }
}

// Returns null when no API key is configured: the feature then runs on its fallback only.
// fetchImpl is injectable so tests use a fake and never reach the network.
function createGeminiClient({
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.MODEL_NAME || DEFAULT_MODEL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
} = {}) {
  if (!apiKey) return null;

  async function generateJson(prompt) {
    let body;
    try {
      // The timeout covers the whole exchange, including reading the body.
      const response = await fetchImpl(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, // never in the URL, so never in a log
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 1024 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 429) throw new ModelUnavailableError('The model is rate-limited.');
      if (!response.ok) {
        throw new ModelUnavailableError(`The model answered with status ${response.status}${await providerReason(response)}.`);
      }
      body = await response.json();
    } catch (err) {
      if (err instanceof ModelUnavailableError) throw err;
      const reason = err.name === 'TimeoutError' ? `no answer within ${timeoutMs} ms` : 'it could not be reached';
      throw new ModelUnavailableError(`The model is unavailable: ${reason}.`, { cause: err });
    }

    const parts = body?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p) => p.text || '').join('') : '';
    if (!text) throw new ModelUnavailableError('The model returned no answer.');
    try {
      return JSON.parse(text);
    } catch {
      throw new ModelUnavailableError('The model did not return valid JSON.');
    }
  }

  return { name: `Gemini ${model}`, generateJson };
}

module.exports = { createGeminiClient, ModelUnavailableError, DEFAULT_MODEL, DEFAULT_TIMEOUT_MS };
