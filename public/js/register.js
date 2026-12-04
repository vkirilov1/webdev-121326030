'use strict';

// Uses ui.js: validateRegistration.

const form = document.getElementById('register-form');
const errorBox = document.getElementById('error');
const successBox = document.getElementById('success');
const submitButton = form.querySelector('button[type="submit"]');

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.hidden = true;

  // Convenience only: the server validates again and is the one that decides.
  const details = { email: form.email.value.trim(), password: form.password.value, confirm: form.confirm.value };
  const problem = validateRegistration(details);
  if (problem) return showError(problem);

  submitButton.disabled = true;
  submitButton.textContent = 'Creating your account…';
  try {
    const response = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: details.email, password: details.password }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.status === 201) {
      // Not signed in yet: the server says where the confirmation link went (AC-45).
      successBox.textContent = body.message;
      successBox.hidden = false;
      form.reset();
      submitButton.textContent = 'Account created';
      return;
    }
    showError(body.error || 'Could not create the account. Try again.');
  } catch {
    showError('Could not reach the server. Try again.');
  }
  submitButton.disabled = false;
  submitButton.textContent = 'Create account';
});
