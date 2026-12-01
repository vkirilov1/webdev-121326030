'use strict';

// What the signed-in pages show, decided in one place. Everything above callApi is a pure
// function with no DOM, so test/bookingPages.test.js can run it in Node against real API replies.

const BUSY_MESSAGE = 'The system is busy right now. Please try again in a moment.';
const GENERIC_MESSAGE = 'Something went wrong. Please try again.';
const OFFLINE_MESSAGE = 'Could not reach the server. Check your connection and try again.';

// A refused request becomes one sentence for the student. The server's own message is used
// when it sent one (it names the session, says "full", and so on); otherwise a general one.
function describeFailure(status, body) {
  if (status === 503) return BUSY_MESSAGE;
  if (status >= 500) return GENERIC_MESSAGE;
  return (body && typeof body.error === 'string' && body.error) || GENERIC_MESSAGE;
}

function slot(item) {
  return `${item.date}, ${item.startTime}–${item.endTime}`;
}

function bookedMessage(lab) {
  return `Booked ${lab.name} on ${slot(lab)}. You can find it under My bookings.`;
}

function cancelledMessage(booking) {
  return `Your booking for ${booking.labSessionName} on ${slot(booking)} is cancelled.`;
}

// The Book button for one session on /labs. bookedIds: the sessions this student already holds.
function bookAction(lab, bookedIds) {
  if (bookedIds.has(lab.id)) return { label: 'Booked', disabled: true };
  if (lab.hasStarted) return { label: 'Started', disabled: true };
  if (lab.availablePlaces <= 0) return { label: 'Full', disabled: true };
  return { label: 'Book', disabled: false };
}

// Whether a booking on /bookings gets a Cancel button, and what is shown instead.
function cancelAction(booking) {
  if (booking.status === 'cancelled') return { canCancel: false, note: 'Cancelled' };
  if (booking.hasStarted) return { canCancel: false, note: 'Started, can no longer be cancelled' };
  return { canCancel: true, note: 'Active' };
}

// Under the suggestions: who produced them, so the student knows how much to trust them.
function suggestionSource(result) {
  const parts = [];
  if (result.source === 'model') parts.push(`Suggested by AI (${result.model}). Check the details before you book.`);
  if (result.notice) parts.push(result.notice);
  return parts.join(' ');
}

// The same rule the server applies; checked here first so the student gets an answer at once.
function validateSuggestRequest(text) {
  const trimmed = text.trim();
  if (trimmed.length < 3) return 'Describe what you are looking for in at least 3 characters.';
  if (text.length > 300) return 'Keep the description under 300 characters.';
  return '';
}

// Browser only. Resolves to { ok, data } or { ok: false, message }; a 401 goes to /login.
async function callApi(method, path, body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: OFFLINE_MESSAGE };
  }
  if (response.status === 401) {
    window.location.href = '/login';
    return { ok: false, signedOut: true, message: '' };
  }
  let data = null;
  try {
    data = response.status === 204 ? null : await response.json();
  } catch {
    data = null;
  }
  if (response.ok) return { ok: true, data };
  return { ok: false, message: describeFailure(response.status, data) };
}

// Browser only. kind: 'success' | 'error'; an empty text hides the box.
function showMessage(box, text, kind) {
  box.textContent = text;
  box.className = kind ? `message ${kind}` : 'message';
  box.hidden = !text;
}

if (typeof module !== 'undefined') {
  module.exports = {
    describeFailure, bookedMessage, cancelledMessage, bookAction, cancelAction,
    suggestionSource, validateSuggestRequest, BUSY_MESSAGE,
  };
}
