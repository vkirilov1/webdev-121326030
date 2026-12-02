'use strict';

// Uses ui.js: callApi, showMessage, bookAction, bookedMessage, availableLabs, suggestionSource, validateSuggestRequest.

const statusBox = document.getElementById('status');
const notice = document.getElementById('notice');
const list = document.getElementById('labs');
let bookingAllowed = true; // false for an admin: the list is shown without Book buttons (AC-38)

function detail(label, value) {
  const row = document.createElement('div');
  const term = document.createElement('dt');
  const description = document.createElement('dd');
  term.textContent = label;
  description.textContent = value;
  row.append(term, description);
  return row;
}

function renderLab(lab, bookedIds) {
  const item = document.createElement('li');
  item.className = 'lab';

  const title = document.createElement('h3');
  title.textContent = lab.name;

  const facts = document.createElement('dl');
  facts.append(
    detail('Date', lab.date),
    detail('Time slot', `${lab.startTime}–${lab.endTime}`),
    detail('Available places', String(lab.availablePlaces))
  );

  const action = bookAction(lab, bookedIds);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = action.label;
  button.disabled = action.disabled;
  button.setAttribute('aria-label', `${action.label} ${lab.name}`);
  button.addEventListener('click', () => book(lab, button));

  item.append(title, facts);
  if (bookingAllowed) item.append(button);
  return item;
}

async function book(lab, button) {
  button.disabled = true; // no double booking from a double click
  button.textContent = 'Booking…';
  const result = await callApi('POST', '/api/bookings', { labSessionId: lab.id });
  if (result.signedOut) return false;
  if (result.ok) showMessage(notice, bookedMessage(lab), 'success');
  else showMessage(notice, result.message, 'error');
  notice.scrollIntoView({ block: 'nearest' });
  await loadLabs(); // places have changed, whatever the answer was
  return result.ok;
}

async function loadLabs() {
  const [labsResult, bookingsResult] = await Promise.all([
    callApi('GET', '/api/labs'),
    bookingAllowed ? callApi('GET', '/api/bookings') : { ok: true, data: { bookings: [] } },
  ]);
  if (labsResult.signedOut || bookingsResult.signedOut) return;
  if (!labsResult.ok) {
    statusBox.textContent = 'Could not load the laboratory sessions. Reload the page to try again.';
    list.replaceChildren(); // the loading placeholders go too
    return;
  }
  const labs = availableLabs(labsResult.data.labs);
  // If the bookings could not be loaded, the server still refuses a duplicate with a clear message.
  const mine = bookingsResult.ok ? bookingsResult.data.bookings : [];
  const bookedIds = new Set(mine.filter((b) => b.status === 'active').map((b) => b.labSessionId));
  list.replaceChildren(...labs.map((lab) => renderLab(lab, bookedIds)));
  statusBox.textContent = labs.length === 0 ? 'There are no upcoming laboratory sessions right now.' : '';
}

// ---- Suggest a session -------------------------------------------------------
const suggestForm = document.getElementById('suggest-form');
const suggestInput = document.getElementById('suggest-request');
const suggestError = document.getElementById('suggest-error');
const suggestButton = document.getElementById('suggest-button');
const suggestSource = document.getElementById('suggest-source');
const suggestionList = document.getElementById('suggestions');

function renderSuggestion(lab) {
  const item = document.createElement('li');
  item.className = 'lab';
  const title = document.createElement('h3');
  title.textContent = lab.name;
  const facts = document.createElement('dl');
  facts.append(
    detail('Date', lab.date),
    detail('Time slot', `${lab.startTime}–${lab.endTime}`),
    detail('Available places', String(lab.availablePlaces))
  );
  const reason = document.createElement('p');
  reason.className = 'reason';
  reason.textContent = lab.reason; // textContent: whatever the model wrote is shown as text, never as HTML
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Book';
  button.setAttribute('aria-label', `Book ${lab.name}`);
  button.addEventListener('click', async () => {
    const booked = await book(lab, button);
    button.textContent = booked ? 'Booked' : 'Book';
    button.disabled = booked;
  });
  item.append(title, facts, reason, button);
  return item;
}

suggestForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const problem = validateSuggestRequest(suggestInput.value);
  showMessage(suggestError, problem, 'error');
  suggestError.className = 'error';
  if (problem) return;

  suggestButton.disabled = true;
  suggestButton.textContent = 'Thinking…';
  suggestSource.hidden = true;
  suggestionList.replaceChildren();
  const result = await callApi('POST', '/api/recommendations', { request: suggestInput.value });
  suggestButton.disabled = false;
  suggestButton.textContent = 'Suggest';
  if (result.signedOut) return;
  if (!result.ok) {
    showMessage(suggestError, result.message, 'error');
    suggestError.className = 'error';
    return;
  }
  suggestionList.replaceChildren(...result.data.suggestions.map(renderSuggestion));
  suggestSource.textContent = suggestionSource(result.data);
  suggestSource.hidden = !suggestSource.textContent;
});

document.getElementById('sign-out').addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    window.location.href = '/login';
  }
});

// Learn the role first, so an admin never sees a Book button or the suggestion box.
async function start() {
  const user = await applyRole();
  bookingAllowed = canBook(user);
  document.getElementById('suggest').hidden = !bookingAllowed;
  await loadLabs();
}

start();
