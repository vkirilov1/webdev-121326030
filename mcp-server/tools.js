'use strict';

// The project's MCP tools. One set of rules, two front doors: every tool calls the same
// service function an HTTP route calls, so the same checks, locks and limits apply.
// No tool talks to the database itself.
//
// Who is calling: MCP_TOKEN is a session token, checked by authService.authenticate exactly
// like the browser's cookie. Each tool runs as that user and may do what that user may do in
// the browser, and nothing more. Without a valid token every project tool refuses.

const serviceErrors = Object.values(require('../src/services/errors'));
const { DatabaseBusyError } = require('../src/data/errors');

const idProperty = (description) => ({ type: 'integer', minimum: 1, description });

const definitions = [
  {
    name: 'list_available_labs',
    description:
      'List every laboratory session with its id, name, date, time slot, capacity, free places, and whether it has already started. Use it to see what can be booked.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_lab_details',
    description:
      'Get one laboratory session by its id: name, date, time slot, capacity, free places, and whether it has started.',
    inputSchema: {
      type: 'object',
      properties: { labSessionId: idProperty('The id of the lab session, from list_available_labs') },
      required: ['labSessionId'],
    },
  },
  {
    name: 'check_lab_availability',
    description:
      'Check whether the signed-in student could book a lab session right now: free places, started or not, and whether they already hold it. A preview only; create_lab_booking checks again.',
    inputSchema: {
      type: 'object',
      properties: { labSessionId: idProperty('The id of the lab session to check') },
      required: ['labSessionId'],
    },
  },
  {
    name: 'get_student_bookings',
    description:
      "List the signed-in student's own bookings, active and cancelled, with each session's name, date, time slot and status. Never shows other students' bookings.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_lab_booking',
    description:
      'Book a lab session for the signed-in student. Ask the student to confirm the session first. Refused if it does not exist, has started, is full, is already booked, or the student has 3 upcoming bookings.',
    inputSchema: {
      type: 'object',
      properties: { labSessionId: idProperty('The id of the lab session to book') },
      required: ['labSessionId'],
    },
  },
  {
    name: 'cancel_lab_booking',
    description:
      "Cancel one of the signed-in student's own bookings by booking id (from get_student_bookings). Ask the student to confirm first. Refused once the session has started.",
    inputSchema: {
      type: 'object',
      properties: { bookingId: idProperty('The id of the booking to cancel, from get_student_bookings') },
      required: ['bookingId'],
    },
  },
];

class NotSignedInError extends Error {
  constructor() {
    super('Not signed in. Set MCP_TOKEN to a session token from `npm run mcp:token` and restart the MCP server.');
    this.name = 'NotSignedInError';
  }
}

// services: { authService, labService, bookingService }, passed in so this file never opens
// a database connection by itself. token: the MCP_TOKEN value.
function createProjectTools({ services, token }) {
  async function caller() {
    const user = await services.authService.authenticate(token);
    if (!user) throw new NotSignedInError();
    return user;
  }

  const handlers = {
    async list_available_labs() {
      await caller();
      return { labs: await services.labService.listLabs() };
    },
    async get_lab_details({ labSessionId }) {
      await caller();
      return { lab: await services.labService.getLab(labSessionId) };
    },
    async check_lab_availability({ labSessionId }) {
      const user = await caller();
      const lab = await services.labService.getLab(labSessionId);
      const mine = await services.bookingService.listMyBookings(user.id);
      const alreadyBooked = mine.some((b) => b.labSessionId === lab.id && b.status === 'active');
      return {
        labSessionId: lab.id,
        name: lab.name,
        availablePlaces: lab.availablePlaces,
        hasStarted: lab.hasStarted,
        alreadyBookedByYou: alreadyBooked,
        canBookNow: services.labService.isBookable(lab) && !alreadyBooked,
      };
    },
    async get_student_bookings() {
      const user = await caller();
      return { bookings: await services.bookingService.listMyBookings(user.id) };
    },
    async create_lab_booking({ labSessionId }) {
      const user = await caller();
      return { booking: await services.bookingService.createBooking(user.id, labSessionId) };
    },
    async cancel_lab_booking({ bookingId }) {
      const user = await caller();
      await services.bookingService.cancelBooking(user.id, bookingId);
      return { cancelled: true, bookingId };
    },
  };

  // Resolves to an MCP tool result. A refused rule is a tool error (isError) with the
  // service's own message, so the assistant can tell the student why.
  async function call(name, args) {
    try {
      const data = await handlers[name](args || {});
      return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: false };
    } catch (err) {
      // Only our own errors carry a message meant for people; anything else stays in the server log.
      const known = err instanceof NotSignedInError || err instanceof DatabaseBusyError
        || serviceErrors.some((ErrorClass) => err instanceof ErrorClass);
      if (!known) process.stderr.write(`MCP tool ${name} failed: ${err.stack || err}\n`); // stderr: stdout is the protocol
      return { content: [{ type: 'text', text: known ? err.message : 'Something went wrong.' }], isError: true };
    }
  }

  return { definitions, has: (name) => Object.hasOwn(handlers, name), call };
}

module.exports = { createProjectTools, definitions };
