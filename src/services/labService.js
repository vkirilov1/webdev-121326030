'use strict';

const labData = require('../data/labData');
const { withTransaction } = require('../data/transaction');
const { DuplicateRowError } = require('../data/errors');
const { validateId } = require('./validate');
const {
  ValidationError,
  NotFoundError,
  DuplicateSessionError,
  CapacityBelowBookingsError,
  AdminOnlyError,
} = require('./errors');

const MAX_NAME_LENGTH = 100;
const MAX_CAPACITY = 500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function toLab(session) {
  return {
    id: session.id,
    name: session.name,
    date: session.date,
    startTime: session.start_time,
    endTime: session.end_time,
    capacity: session.capacity,
    hasStarted: session.has_started,
    // Over: /labs no longer offers it, and every booking for it is under its owner's Previous tab.
    hasEnded: session.has_ended,
    // Never below zero, even if capacity is lowered below the bookings already made.
    availablePlaces: Math.max(0, session.capacity - session.taken),
  };
}

// Every laboratory session with its time slot and how many places are left.
async function listLabs() {
  return (await labData.listSessions()).map(toLab);
}

// One laboratory session, for the MCP tools get_lab_details and check_lab_availability.
async function getLab(labSessionId) {
  validateId(labSessionId, 'labSessionId');
  const session = await labData.findSession(labSessionId);
  if (!session) throw new NotFoundError(`There is no lab session with id ${labSessionId}.`);
  return toLab(session);
}

// A session can be booked when it has not started and has a free place. The booking service
// checks this again inside its transaction; this answer is only a preview.
function isBookable(lab) {
  return !lab.hasStarted && lab.availablePlaces > 0;
}

// ---- administration: admins only ---------------------------------------------------
// The rule lives here, not only in the routes (R20): every caller of these functions, HTTP or any
// future MCP tool, passes the signed-in user as `caller`, and anyone but an admin is refused
// before anything is read or changed.
function requireAdminCaller(caller) {
  if (!caller || caller.role !== 'admin') throw new AdminOnlyError();
}

function todayInSofia(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia' }).format(now);
}

function isCalendarDate(text) {
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// The same checks the database makes (non-empty name, end after start, capacity above 0),
// made first so the admin gets a message naming the field instead of a 500.
function validateSessionInput(input) {
  if (!input || typeof input !== 'object') throw new ValidationError('Send the session as a JSON object.');
  const { name, date, startTime, endTime, capacity } = input;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_NAME_LENGTH) {
    throw new ValidationError(`name is required, at most ${MAX_NAME_LENGTH} characters.`);
  }
  if (typeof date !== 'string' || !DATE.test(date) || !isCalendarDate(date)) {
    throw new ValidationError('date must be a real date in the form YYYY-MM-DD.');
  }
  for (const [field, value] of [['startTime', startTime], ['endTime', endTime]]) {
    if (typeof value !== 'string' || !TIME.test(value)) throw new ValidationError(`${field} must be a time in the form HH:MM.`);
  }
  if (endTime <= startTime) throw new ValidationError('endTime must be after startTime.');
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) {
    throw new ValidationError(`capacity must be a whole number from 1 to ${MAX_CAPACITY}.`);
  }
  return { name: name.trim(), date, startTime, endTime, capacity };
}

async function rejectDuplicate(input, run) {
  try {
    return await run();
  } catch (err) {
    if (err instanceof DuplicateRowError) throw new DuplicateSessionError(input.name, input.date, input.startTime);
    throw err;
  }
}

// AC-11. A new session must not start on a day that is already over.
async function createLab(rawInput, { now = new Date(), caller } = {}) {
  requireAdminCaller(caller);
  const input = validateSessionInput(rawInput);
  if (input.date < todayInSofia(now)) throw new ValidationError('date cannot be in the past.');
  const id = await rejectDuplicate(input, () => labData.createSession(input));
  return getLab(id);
}

// AC-12. Capacity may not drop below the active bookings; the session row is locked, so a
// booking cannot slip in between the count and the change.
async function updateLab(labSessionId, rawInput, { caller } = {}) {
  requireAdminCaller(caller);
  validateId(labSessionId, 'labSessionId');
  const input = validateSessionInput(rawInput);
  await withTransaction(async (client) => {
    const session = await labData.lockSessionWithBookings(client, labSessionId);
    if (!session) throw new NotFoundError(`There is no lab session with id ${labSessionId}.`);
    if (input.capacity < session.active) throw new CapacityBelowBookingsError(session.name, session.active);
    await rejectDuplicate(input, () => labData.updateSession(client, labSessionId, input));
  });
  return getLab(labSessionId);
}

// AC-13. A hard delete: the session and its bookings are removed. Returns how many active
// bookings went with it, so the admin sees what the delete did.
async function deleteLab(labSessionId, { caller } = {}) {
  requireAdminCaller(caller);
  validateId(labSessionId, 'labSessionId');
  return withTransaction(async (client) => {
    const session = await labData.lockSessionWithBookings(client, labSessionId);
    if (!session) throw new NotFoundError(`There is no lab session with id ${labSessionId}.`);
    await labData.deleteSession(client, labSessionId);
    return { id: session.id, name: session.name, removedBookings: session.active };
  });
}

module.exports = { listLabs, getLab, isBookable, createLab, updateLab, deleteLab, MAX_CAPACITY };
