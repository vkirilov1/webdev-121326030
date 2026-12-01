'use strict';

const labData = require('../data/labData');
const { validateId } = require('./validate');
const { NotFoundError } = require('./errors');

function toLab(session) {
  return {
    id: session.id,
    name: session.name,
    date: session.date,
    startTime: session.start_time,
    endTime: session.end_time,
    capacity: session.capacity,
    hasStarted: session.has_started,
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

module.exports = { listLabs, getLab, isBookable };
