'use strict';

// Uses ui.js: googleErrorMessage, loginNotice.

const form = document.getElementById('login-form');
const errorBox = document.getElementById('error');
const submitButton = form.querySelector('button[type="submit"]');
const noticeBox = document.getElementById('notice');
const resendButton = document.getElementById('resend');

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.hidden = true;

  // Convenience only: the server validates again and is the one that decides.
  const email = form.email.value.trim();
  const password = form.password.value;
  if (!email.includes('@')) return showError('Enter a valid email address.');
  if (password === '') return showError('Enter your password.');

  // A sign-in can take a while (the free server may be waking up): say so, and no second request.
  submitButton.disabled = true;
  submitButton.textContent = 'Signing in…';
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (response.ok) {
      window.location.href = '/labs';
      return;
    }
    const body = await response.json().catch(() => ({}));
    showError(body.error || 'Could not sign in. Try again.');
    // The right password, but the email is not confirmed yet: offer a new link (AC-45).
    resendButton.hidden = body.code !== 'EmailNotConfirmedError';
  } catch {
    showError('Could not reach the server. Try again.');
  }
  // Still here: signing in did not work, so the button is usable again.
  submitButton.disabled = false;
  submitButton.textContent = 'Sign in';
});

// Google sign-in: a reason in the address (from the callback) becomes a sentence, and the button
// is replaced by a note when the server has no Google client configured.
const googleReason = new URLSearchParams(window.location.search).get('error');
if (googleReason && googleErrorMessage(googleReason)) showError(googleErrorMessage(googleReason));

fetch('/api/auth/google/enabled')
  .then((response) => response.json())
  .then(({ enabled }) => {
    document.getElementById('google-signin').hidden = !enabled;
    document.getElementById('google-unavailable').hidden = enabled;
  })
  .catch(() => {});

// A new confirmation link. The answer is the same whatever the email, so just show it.
resendButton.addEventListener('click', async () => {
  // Nothing to send without an address: say so instead of answering "a link is on its way".
  const email = form.email.value.trim();
  if (!email.includes('@')) {
    noticeBox.hidden = true;
    showError('Enter your email above, then ask for a new link.');
    form.email.focus();
    return;
  }
  resendButton.disabled = true;
  try {
    const response = await fetch('/api/auth/resend-confirmation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const body = await response.json().catch(() => ({}));
    errorBox.hidden = true;
    noticeBox.textContent = body.message || 'A new link is on its way.';
    noticeBox.hidden = false;
  } catch {
    showError('Could not reach the server. Try again.');
  }
  resendButton.disabled = false;
});

// After the confirmation link: /login?confirmed=1.
const notice = loginNotice(new URLSearchParams(window.location.search).get('confirmed') ? 'confirmed' : '');
if (notice) {
  noticeBox.textContent = notice;
  noticeBox.hidden = false;
}
