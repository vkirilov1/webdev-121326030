'use strict';

// Uses ui.js: callApi, showMessage, sessionPhase, validateSessionForm, sessionSavedMessage, deleteQuestion, deletedMessage.

const notice = document.getElementById('notice');
const statusBox = document.getElementById('status');
const list = document.getElementById('sessions');
const form = document.getElementById('session-form');
const formTitle = document.getElementById('form-title');
const formError = document.getElementById('form-error');
const saveButton = document.getElementById('save');
const cancelEditButton = document.getElementById('cancel-edit');
const fields = ['name', 'date', 'startTime', 'endTime', 'capacity'].map((id) => document.getElementById(id));

let editing = null; // the session being edited, or null when the form creates a new one

function readForm() {
  const [name, date, startTime, endTime, capacity] = fields.map((f) => f.value);
  return { name, date, startTime, endTime, capacity: capacity === '' ? NaN : Number(capacity) };
}

function setMode(lab) {
  editing = lab;
  formTitle.textContent = lab ? `Edit ${lab.name}` : 'New lab session';
  saveButton.textContent = lab ? 'Save changes' : 'Create session';
  cancelEditButton.hidden = !lab;
  const values = lab ? [lab.name, lab.date, lab.startTime, lab.endTime, lab.capacity] : ['', '', '', '', ''];
  fields.forEach((f, i) => { f.value = String(values[i]); });
  showMessage(formError, '', '');
  formError.className = 'error';
  if (lab) fields[0].focus();
}

function detail(label, value) {
  const row = document.createElement('div');
  const term = document.createElement('dt');
  const description = document.createElement('dd');
  term.textContent = label;
  description.textContent = value;
  row.append(term, description);
  return row;
}

function renderSession(lab) {
  const item = document.createElement('li');
  item.className = lab.hasEnded ? 'lab inactive' : 'lab';
  const title = document.createElement('h3');
  title.textContent = lab.name;
  const booked = lab.capacity - lab.availablePlaces;
  const facts = document.createElement('dl');
  facts.append(
    detail('Date', lab.date),
    detail('Time slot', `${lab.startTime}–${lab.endTime}`),
    detail('Booked', `${booked} of ${lab.capacity}`),
    detail('Status', sessionPhase(lab))
  );
  const actions = document.createElement('div');
  actions.className = 'actions';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'secondary';
  edit.textContent = 'Edit';
  edit.setAttribute('aria-label', `Edit ${lab.name}`);
  edit.addEventListener('click', () => {
    setMode(lab);
    form.scrollIntoView({ block: 'start' });
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'danger';
  remove.textContent = 'Delete';
  remove.setAttribute('aria-label', `Delete ${lab.name}`);
  remove.addEventListener('click', () => removeSession(lab, remove));
  actions.append(edit, remove);
  item.append(title, facts, actions);
  return item;
}

async function loadSessions() {
  const result = await callApi('GET', '/api/labs');
  if (result.signedOut) return;
  if (!result.ok) {
    statusBox.textContent = 'Could not load the lab sessions. Reload the page to try again.';
    list.replaceChildren(); // the loading placeholders go too
    return;
  }
  const { labs } = result.data;
  list.replaceChildren(...labs.map(renderSession));
  statusBox.textContent = labs.length === 0 ? 'There are no lab sessions yet. Create the first one above.' : '';
}

async function removeSession(lab, button) {
  if (!window.confirm(deleteQuestion(lab))) return;
  button.disabled = true;
  const result = await callApi('DELETE', `/api/labs/${lab.id}`);
  if (result.signedOut) return;
  if (result.ok) showMessage(notice, deletedMessage(result.data.deleted), 'success');
  else showMessage(notice, result.message, 'error');
  if (editing && editing.id === lab.id) setMode(null);
  await loadSessions();
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = readForm();
  const problem = validateSessionForm(input);
  showMessage(formError, problem, 'error');
  formError.className = 'error';
  if (problem) return;

  saveButton.disabled = true;
  const result = editing
    ? await callApi('PUT', `/api/labs/${editing.id}`, input)
    : await callApi('POST', '/api/labs', input);
  saveButton.disabled = false;
  if (result.signedOut) return;
  if (!result.ok) {
    showMessage(formError, result.message, 'error');
    formError.className = 'error';
    return;
  }
  showMessage(notice, sessionSavedMessage(result.data.lab, Boolean(editing)), 'success');
  setMode(null);
  await loadSessions();
});

cancelEditButton.addEventListener('click', () => setMode(null));

document.getElementById('sign-out').addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    window.location.href = '/login';
  }
});

loadSessions();
