'use strict';

const statusBox = document.getElementById('status');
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

function renderLab(lab) {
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

  item.append(title, facts);
  return item;
}

async function loadLabs() {
  try {
    const response = await fetch('/api/labs');
    if (response.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (!response.ok) throw new Error('bad status');
    const { labs } = await response.json();
    list.replaceChildren(...labs.map(renderLab));
    statusBox.textContent = labs.length === 0 ? 'No laboratory sessions are available right now.' : '';
  } catch {
    statusBox.textContent = 'Could not load the laboratory sessions. Reload the page to try again.';
  }
}

document.getElementById('sign-out').addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    window.location.href = '/login';
  }
});

loadLabs();
