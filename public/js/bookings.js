'use strict';

// Uses ui.js: callApi, showMessage, cancelAction, cancelledMessage.

const statusBox = document.getElementById('status');
const notice = document.getElementById('notice');
const emptyBox = document.getElementById('empty');
const list = document.getElementById('bookings');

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
    return;
  }
  const { bookings } = result.data;
  list.replaceChildren(...bookings.map(renderBooking));
  statusBox.textContent = '';
  emptyBox.hidden = bookings.length > 0;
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
