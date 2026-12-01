'use strict';

// Uses ui.js: callApi, showMessage, bookAction, bookedMessage.

const statusBox = document.getElementById('status');
const notice = document.getElementById('notice');
const list = document.getElementById('labs');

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

  item.append(title, facts, button);
  return item;
}

async function book(lab, button) {
  button.disabled = true; // no double booking from a double click
  button.textContent = 'Booking…';
  const result = await callApi('POST', '/api/bookings', { labSessionId: lab.id });
  if (result.signedOut) return;
  if (result.ok) showMessage(notice, bookedMessage(lab), 'success');
  else showMessage(notice, result.message, 'error');
  await loadLabs(); // places have changed, whatever the answer was
}

async function loadLabs() {
  const [labsResult, bookingsResult] = await Promise.all([
    callApi('GET', '/api/labs'),
    callApi('GET', '/api/bookings'),
  ]);
  if (labsResult.signedOut || bookingsResult.signedOut) return;
  if (!labsResult.ok) {
    statusBox.textContent = 'Could not load the laboratory sessions. Reload the page to try again.';
    return;
  }
  const { labs } = labsResult.data;
  // If the bookings could not be loaded, the server still refuses a duplicate with a clear message.
  const mine = bookingsResult.ok ? bookingsResult.data.bookings : [];
  const bookedIds = new Set(mine.filter((b) => b.status === 'active').map((b) => b.labSessionId));
  list.replaceChildren(...labs.map((lab) => renderLab(lab, bookedIds)));
  statusBox.textContent = labs.length === 0 ? 'No laboratory sessions are available right now.' : '';
}

document.getElementById('sign-out').addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    window.location.href = '/login';
  }
});

loadLabs();
