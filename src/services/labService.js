'use strict';

const labData = require('../data/labData');

// Every laboratory session with its time slot and how many places are left.
async function listLabs() {
  const sessions = await labData.listSessions();
  return sessions.map((session) => ({
    id: session.id,
    name: session.name,
    date: session.date,
    startTime: session.start_time,
    endTime: session.end_time,
    capacity: session.capacity,
    hasStarted: session.has_started,
    // Never below zero, even if capacity is lowered below the bookings already made.
    availablePlaces: Math.max(0, session.capacity - session.taken),
  }));
}

module.exports = { listLabs };
