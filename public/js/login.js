'use strict';

// Uses ui.js: googleErrorMessage.

const form = document.getElementById('login-form');
const errorBox = document.getElementById('error');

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
  } catch {
    showError('Could not reach the server. Try again.');
  }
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
