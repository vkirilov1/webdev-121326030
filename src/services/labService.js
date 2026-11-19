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
    // There is no bookings table yet (it arrives with AC-6), so nothing is taken.
    availablePlaces: session.capacity,
  }));
}

module.exports = { listLabs };
