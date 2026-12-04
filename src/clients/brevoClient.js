'use strict';

// Sends email through Brevo's transactional API (https://api.brevo.com/v3/smtp/email), with fetch
// and no SDK. The only file that knows the provider. It sends what it is given (one recipient,
// a subject and a short text) and nothing else; it never logs the message or the recipient.

const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const DEFAULT_TIMEOUT_MS = 10000;

// Brevo did not take the message: unreachable, slow, or refused it. The reason goes to the log.
class MailUnavailableError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'MailUnavailableError';
  }
}

// Returns null when email is not configured (no API key or no sender): registration then says so.
function createBrevoClient({
  apiKey = process.env.BREVO_API_KEY,
  sender = process.env.EMAIL_FROM,
  senderName = 'Lab booking',
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (!apiKey || !sender) return null;

  async function sendEmail({ to, subject, text }) {
    let response;
    try {
      response = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', accept: 'application/json', 'api-key': apiKey },
        body: JSON.stringify({ sender: { email: sender, name: senderName }, to: [{ email: to }], subject, textContent: text }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const reason = err.name === 'TimeoutError' ? `no answer within ${timeoutMs} ms` : err.message;
      throw new MailUnavailableError(`Brevo could not be reached (${reason})`, { cause: err });
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new MailUnavailableError(`Brevo refused the message (${response.status}${body.code ? `: ${body.code}` : ''})`);
    }
  }

  return { sendEmail };
}

module.exports = { createBrevoClient, MailUnavailableError, ENDPOINT };
