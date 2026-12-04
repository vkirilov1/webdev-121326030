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
// Time first: a session that has started can no longer be booked, whoever holds a place in it.
function bookAction(lab, bookedIds) {
  if (lab.hasStarted) return { label: bookedIds.has(lab.id) ? 'Booked, in progress' : 'Started', disabled: true };
  if (bookedIds.has(lab.id)) return { label: 'Booked', disabled: true };
  if (lab.availablePlaces <= 0) return { label: 'Full', disabled: true };
  return { label: 'Book', disabled: false };
}

// /labs offers only sessions that have not ended. One that has ended is gone from the list for
// everyone; whoever booked it finds it under My bookings, Previous. Nothing is moved: both
// pages compare the session's times with the clock each time they load.
function availableLabs(labs) {
  return labs.filter((lab) => !lab.hasEnded);
}

// The admin page lists every session, with where it stands in time.
function sessionPhase(lab) {
  if (lab.hasEnded) return 'Ended';
  if (lab.hasStarted) return 'In progress';
  return 'Upcoming';
}

// Whether a booking on /bookings gets a Cancel button, and what is shown instead.
function cancelAction(booking) {
  if (booking.status === 'cancelled') return { canCancel: false, note: 'Cancelled' };
  if (booking.hasEnded) return { canCancel: false, note: 'Finished' };
  if (booking.hasStarted) return { canCancel: false, note: 'In progress, can no longer be cancelled' };
  return { canCancel: true, note: 'Active' };
}

// My bookings has two tabs. A booking moves to Previous once its session has ended; one in
// progress stays under Upcoming, so it does not vanish while the student is in the lab.
// The server lists by date, soonest first: Upcoming keeps that order, Previous shows the most
// recent first.
function splitBookings(bookings) {
  return {
    upcoming: bookings.filter((b) => !b.hasEnded),
    previous: bookings.filter((b) => b.hasEnded).reverse(),
  };
}

function emptyTabMessage(tab, totalBookings) {
  if (totalBookings === 0) return 'You have no bookings yet.';
  if (tab === 'upcoming') return 'You have no upcoming bookings.';
  return 'No previous bookings yet. A booking moves here once its session has ended.';
}

// The keyboard pattern for tabs (R19): Left and Right move to the neighbouring tab and wrap around,
// Home and End jump to the first and the last. Any other key: null, the page handles it as usual.
function nextTab(current, key, order) {
  const i = order.indexOf(current);
  if (key === 'ArrowRight') return order[(i + 1) % order.length];
  if (key === 'ArrowLeft') return order[(i - 1 + order.length) % order.length];
  if (key === 'Home') return order[0];
  if (key === 'End') return order[order.length - 1];
  return null;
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

// ---- registration --------------------------------------------------------------------------

// A green notice on the sign-in page after a redirect, such as /login?confirmed=1 (AC-45).
function loginNotice(key) {
  return key === 'confirmed' ? 'Your email address is confirmed. You can sign in now.' : '';
}

// The server's rules for a new account (AC-2), checked in the browser first; the server decides.
function validateRegistration({ email, password, confirm }) {
  if (!email || !email.trim().includes('@')) return 'Enter a valid email address.';
  if (!password || password.length < 10) return 'Use at least 10 characters for the password.';
  if (new TextEncoder().encode(password).length > 72) return 'Keep the password to at most 72 bytes.';
  if (password !== confirm) return 'The two passwords do not match.';
  return '';
}

// ---- sign-in with Google --------------------------------------------------------

// The callback sends the browser to /login?error=<reason> when Google sign-in did not work.
const GOOGLE_ERRORS = {
  google_unavailable: 'Signing in with Google is not set up on this server.',
  google_cancelled: 'Google sign-in was cancelled.',
  google_state: 'That sign-in link was not started here or has expired. Try again.',
  google_failed: 'Google sign-in did not work. Try again in a moment.',
  google_unverified: 'Google has not verified that email address, so it cannot be used to sign in here.',
  google_conflict: 'That email address already belongs to an account linked to a different Google account.',
  confirm_invalid: 'That confirmation link has expired or was already used. Sign in to ask for a new one.',
};

function googleErrorMessage(reason) {
  return Object.hasOwn(GOOGLE_ERRORS, reason) ? GOOGLE_ERRORS[reason] : '';
}

// ---- admin ---------------------------------------------------------------------

// The server's rules, checked first in the browser so the admin gets an answer at once.
// The server checks again: this only saves a round trip.
function validateSessionForm({ name, date, startTime, endTime, capacity }) {
  if (!name || !name.trim()) return 'Enter a name.';
  if (name.trim().length > 100) return 'Keep the name under 100 characters.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return 'Choose a date.';
  if (!/^\d{2}:\d{2}$/.test(startTime || '') || !/^\d{2}:\d{2}$/.test(endTime || '')) return 'Choose a start and an end time.';
  if (endTime <= startTime) return 'The end time must be after the start time.';
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) return 'Places must be a whole number from 1 to 500.';
  return '';
}

function sessionSavedMessage(lab, edited) {
  return `${edited ? 'Saved' : 'Created'} ${lab.name} on ${slot(lab)} with ${lab.capacity} places.`;
}

function deleteQuestion(lab) {
  const booked = lab.capacity - lab.availablePlaces;
  const warning = booked > 0 ? ` Its ${booked} active booking${booked === 1 ? '' : 's'} will be removed too.` : '';
  return `Delete ${lab.name} on ${lab.date}?${warning} This cannot be undone.`;
}

function deletedMessage(deleted) {
  const bookings = deleted.removedBookings;
  return `Deleted ${deleted.name}${bookings > 0 ? ` and its ${bookings} active booking${bookings === 1 ? '' : 's'}` : ''}.`;
}

// Booking is for students (AC-38). If the user could not be loaded, the student view is shown:
// the server refuses an admin's booking anyway, so this only decides what is offered.
function canBook(user) {
  return !user || user.role === 'student';
}

// Browser only. Asks who is signed in and fits the nav to the role: an admin sees Admin and
// not My bookings. Resolves to the user, or null if it could not be loaded.
async function applyRole() {
  const result = await callApi('GET', '/api/auth/me');
  const user = result.ok ? result.data.user : null;
  const admin = Boolean(user && user.role === 'admin');
  const adminLink = document.getElementById('admin-link');
  const bookingsLink = document.getElementById('my-bookings-link');
  if (adminLink) adminLink.hidden = !admin;
  if (bookingsLink) bookingsLink.hidden = admin;
  return user;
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
    describeFailure, bookedMessage, cancelledMessage, bookAction, cancelAction, splitBookings, emptyTabMessage, nextTab, validateRegistration, loginNotice,
    availableLabs, sessionPhase,
    suggestionSource, validateSuggestRequest, BUSY_MESSAGE,
    validateSessionForm, sessionSavedMessage, deleteQuestion, deletedMessage, canBook, googleErrorMessage,
  };
}
