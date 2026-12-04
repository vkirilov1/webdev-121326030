'use strict';

// Uses ui.js: callApi, showMessage, cancelAction, cancelledMessage, splitBookings, emptyTabMessage, nextTab.

const statusBox = document.getElementById('status');
const notice = document.getElementById('notice');
const emptyBox = document.getElementById('empty');
const list = document.getElementById('bookings');
const emptyText = document.getElementById('empty-text');
const emptyLink = document.getElementById('empty-link');
const tabs = { upcoming: document.getElementById('tab-upcoming'), previous: document.getElementById('tab-previous') };

// The tab shown; #previous in the address opens Previous, so the link can be shared or reloaded.
let currentTab = window.location.hash === '#previous' ? 'previous' : 'upcoming';
let lastBookings = [];

function detail(label, value) {
  const row = document.createElement('div');
  const term = document.createElement('dt');
  const description = document.createElement('dd');
  term.textContent = label;
  description.textContent = value;
  row.append(term, description);
  return row;
}

function renderBooking(booking) {
  const item = document.createElement('li');
  const action = cancelAction(booking);
  item.className = action.canCancel ? 'lab' : 'lab inactive';

  const title = document.createElement('h3');
  title.textContent = booking.labSessionName;

  const facts = document.createElement('dl');
  facts.append(
    detail('Date', booking.date),
    detail('Time slot', `${booking.startTime}–${booking.endTime}`),
    detail('Status', action.note)
  );
  item.append(title, facts);

  if (action.canCancel) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = 'Cancel booking';
    button.setAttribute('aria-label', `Cancel booking for ${booking.labSessionName}`);
    button.addEventListener('click', () => cancel(booking, button));
    item.append(button);
  }
  return item;
}

async function cancel(booking, button) {
  if (!window.confirm(`Cancel your booking for ${booking.labSessionName} on ${booking.date}?`)) return;
  button.disabled = true;
  button.textContent = 'Cancelling…';
  const result = await callApi('DELETE', `/api/bookings/${booking.id}`);
  if (result.signedOut) return;
  if (result.ok) showMessage(notice, cancelledMessage(booking), 'success');
  else showMessage(notice, result.message, 'error');
  await loadBookings();
}

async function loadBookings() {
  const result = await callApi('GET', '/api/bookings');
  if (result.signedOut) return;
  if (!result.ok) {
    statusBox.textContent = 'Could not load your bookings. Reload the page to try again.';
    list.replaceChildren(); // the loading placeholders go too
    return;
  }
  lastBookings = result.data.bookings;
  statusBox.textContent = '';
  showTab(currentTab);
}

// Draws one tab from the bookings already loaded: switching tabs needs no new request.
function showTab(tab) {
  currentTab = tab;
  const groups = splitBookings(lastBookings);
  for (const [name, button] of Object.entries(tabs)) {
    button.setAttribute('aria-selected', String(name === tab));
    button.tabIndex = name === tab ? 0 : -1; // only the selected tab is in the Tab order
    button.textContent = `${name === 'upcoming' ? 'Upcoming' : 'Previous'} (${groups[name].length})`;
  }
  const shown = groups[tab];
  list.replaceChildren(...shown.map(renderBooking));
  list.setAttribute('aria-labelledby', tabs[tab].id);
  emptyText.textContent = emptyTabMessage(tab, lastBookings.length);
  emptyLink.hidden = tab === 'previous' && lastBookings.length > 0;
  emptyBox.hidden = shown.length > 0;
}

function selectTab(name) {
  history.replaceState(null, '', name === 'previous' ? '#previous' : window.location.pathname);
  showTab(name);
}

for (const [name, button] of Object.entries(tabs)) {
  button.tabIndex = name === currentTab ? 0 : -1;
  button.addEventListener('click', () => selectTab(name));
  // Arrow keys, Home and End move between the tabs, as for any role="tab" (R19).
  button.addEventListener('keydown', (event) => {
    const target = nextTab(currentTab, event.key, Object.keys(tabs));
    if (!target) return;
    event.preventDefault();
    selectTab(target);
    tabs[target].focus();
  });
}

document.getElementById('sign-out').addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    window.location.href = '/login';
  }
});

loadBookings();
applyRole();
