'use strict';

// The project's MCP server. The tools run against the real services and database, signed in
// with a real session token, exactly as `npm run mcp` runs them. The last tests start the real
// server process and speak the protocol to it over stdin/stdout.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { startTestApp } = require('./helpers');
const authService = require('../src/services/authService');
const labService = require('../src/services/labService');
const bookingService = require('../src/services/bookingService');
const { createProjectTools, definitions } = require('../mcp-server/tools');

const services = { authService, labService, bookingService };
let t;

before(async () => {
  t = await startTestApp();
});

after(async () => {
  await t.cleanup();
});

// A student, a token for them (as `npm run mcp:token` makes one), and their tools.
async function signedInTools() {
  const student = await t.newStudent();
  const { token } = await authService.login(student.email, 'correct horse battery');
  return { student, token, tools: createProjectTools({ services, token }) };
}

async function call(tools, name, args) {
  const result = await tools.call(name, args);
  const text = result.content[0].text;
  return { isError: result.isError, text, data: result.isError ? null : JSON.parse(text) };
}

test('AC-33 the MCP server declares the six project tools, each with a real description and an input schema', () => {
  assert.deepEqual(definitions.map((d) => d.name), [
    'list_available_labs',
    'get_lab_details',
    'check_lab_availability',
    'get_student_bookings',
    'create_lab_booking',
    'cancel_lab_booking',
  ]);
  for (const d of definitions) {
    assert.ok(d.description.length >= 20, d.name);
    assert.equal(d.inputSchema.type, 'object', d.name);
  }
});

test('AC-34 without a valid MCP_TOKEN every project tool is refused and nothing is read or saved', async () => {
  const session = await t.newSession();
  for (const token of [undefined, '', 'not-a-real-token']) {
    const tools = createProjectTools({ services, token });
    for (const d of definitions) {
      const result = await call(tools, d.name, { labSessionId: session.id, bookingId: 1 });
      assert.equal(result.isError, true, `${d.name} with token ${token}`);
      assert.match(result.text, /Not signed in/);
    }
  }
  const saved = await t.pool.query('SELECT count(*)::int AS n FROM bookings WHERE lab_session_id = $1', [session.id]);
  assert.equal(saved.rows[0].n, 0);
});

test('AC-33 list_available_labs and get_lab_details return the same data as the HTTP API', async () => {
  const { tools } = await signedInTools();
  const session = await t.newSession({ capacity: 6 });

  const list = await call(tools, 'list_available_labs');
  assert.equal(list.isError, false);
  assert.ok(list.data.labs.some((l) => l.id === session.id && l.availablePlaces === 6));

  const details = await call(tools, 'get_lab_details', { labSessionId: session.id });
  assert.equal(details.data.lab.name, session.name);
  assert.equal(details.data.lab.hasStarted, false);

  const missing = await call(tools, 'get_lab_details', { labSessionId: 2147483647 });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /no lab session with id/);
  const invalid = await call(tools, 'get_lab_details', { labSessionId: 'two' });
  assert.match(invalid.text, /positive whole number/);
});

test('AC-33 booking through MCP follows the same rules as the website, and check_lab_availability tells the truth', async () => {
  const { student, tools } = await signedInTools();
  const session = await t.newSession({ capacity: 1 });

  const before = await call(tools, 'check_lab_availability', { labSessionId: session.id });
  assert.deepEqual(
    { places: before.data.availablePlaces, mine: before.data.alreadyBookedByYou, can: before.data.canBookNow },
    { places: 1, mine: false, can: true }
  );

  const booked = await call(tools, 'create_lab_booking', { labSessionId: session.id });
  assert.equal(booked.isError, false);
  assert.equal(booked.data.booking.labSessionId, session.id);
  const row = await t.pool.query('SELECT user_id, status FROM bookings WHERE id = $1', [booked.data.booking.id]);
  assert.deepEqual(row.rows[0], { user_id: student.id, status: 'active' }, 'booked as the token\'s user');

  const again = await call(tools, 'create_lab_booking', { labSessionId: session.id });
  assert.equal(again.isError, true);
  assert.equal(again.text, `You have already booked ${session.name}.`, 'the same message as the HTTP 409');

  const after = await call(tools, 'check_lab_availability', { labSessionId: session.id });
  assert.deepEqual(
    { places: after.data.availablePlaces, mine: after.data.alreadyBookedByYou, can: after.data.canBookNow },
    { places: 0, mine: true, can: false }
  );

  const other = await signedInTools();
  const full = await call(other.tools, 'create_lab_booking', { labSessionId: session.id });
  assert.equal(full.text, `${session.name} is full.`);
});

test('AC-33 get_student_bookings returns only the token user\'s bookings, and cancel_lab_booking cancels only their own', async () => {
  const ana = await signedInTools();
  const boris = await signedInTools();
  const session = await t.newSession();
  const anaBooking = (await call(ana.tools, 'create_lab_booking', { labSessionId: session.id })).data.booking;
  await call(boris.tools, 'create_lab_booking', { labSessionId: session.id });

  const mine = await call(ana.tools, 'get_student_bookings');
  assert.deepEqual(mine.data.bookings.map((b) => b.id), [anaBooking.id]);

  const stolen = await call(boris.tools, 'cancel_lab_booking', { bookingId: anaBooking.id });
  assert.equal(stolen.isError, true);
  assert.equal(stolen.text, 'You can only cancel your own bookings.');

  const cancelled = await call(ana.tools, 'cancel_lab_booking', { bookingId: anaBooking.id });
  assert.deepEqual(cancelled.data, { cancelled: true, bookingId: anaBooking.id });
  const row = await t.pool.query('SELECT status FROM bookings WHERE id = $1', [anaBooking.id]);
  assert.equal(row.rows[0].status, 'cancelled');
});

test('AC-38 an MCP client signed in as an administrator cannot book either: the same service rule applies', async () => {
  const admin = await t.newStudent('admin');
  const { token } = await authService.login(admin.email, 'correct horse battery');
  const tools = createProjectTools({ services, token });
  const session = await t.newSession();

  const result = await call(tools, 'create_lab_booking', { labSessionId: session.id });

  assert.equal(result.isError, true);
  assert.equal(result.text, 'Only students can book lab sessions.');
  const saved = await t.pool.query('SELECT count(*)::int AS n FROM bookings WHERE lab_session_id = $1', [session.id]);
  assert.equal(saved.rows[0].n, 0);
});

test('AC-33 an unexpected failure is a tool error with a general message; details go to stderr only', async () => {
  const broken = {
    ...services,
    labService: { ...labService, listLabs: async () => { throw new Error('connection details 10.0.0.5'); } },
  };
  const { token } = await authService.login((await t.newStudent()).email, 'correct horse battery');
  const tools = createProjectTools({ services: broken, token });
  const written = [];
  const original = process.stderr.write;
  process.stderr.write = (chunk) => written.push(String(chunk));
  try {
    const result = await call(tools, 'list_available_labs');
    assert.equal(result.isError, true);
    assert.equal(result.text, 'Something went wrong.');
  } finally {
    process.stderr.write = original;
  }
  assert.match(written.join(''), /connection details/);
});

// ---- the real server process -------------------------------------------------

function startServer(env) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'mcp-server', 'server.js')], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const replies = new Map();
  const waiters = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const reply = JSON.parse(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      replies.set(reply.id, reply);
      waiters.get(reply.id)?.(reply);
    }
  });
  function request(id, method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return replies.has(id) ? Promise.resolve(replies.get(id)) : new Promise((resolve) => waiters.set(id, resolve));
  }
  function stop() {
    child.stdin.end();
    return new Promise((resolve) => child.on('exit', resolve));
  }
  return { request, stop };
}

test('AC-33 the real MCP server: handshake, tool list, and a booking made as the MCP_TOKEN user', async () => {
  const { student, token } = await signedInTools();
  const session = await t.newSession();
  const server = startServer({ MCP_TOKEN: token });
  try {
    const init = await server.request(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test' } });
    assert.equal(init.result.serverInfo.name, 'lab-booking');

    const list = await server.request(2, 'tools/list');
    const names = list.result.tools.map((tool) => tool.name);
    for (const d of definitions) assert.ok(names.includes(d.name), d.name);
    assert.ok(names.includes('find_lecture'), 'the Exercise 1 tool is still there');

    const booked = await server.request(3, 'tools/call', { name: 'create_lab_booking', arguments: { labSessionId: session.id } });
    assert.equal(booked.result.isError, false);
    const row = await t.pool.query('SELECT user_id FROM bookings WHERE lab_session_id = $1', [session.id]);
    assert.equal(row.rows[0].user_id, student.id);

    const unknown = await server.request(4, 'tools/call', { name: 'drop_everything', arguments: {} });
    assert.equal(unknown.error.code, -32602);
  } finally {
    await server.stop();
  }
});

test('AC-34 the real MCP server without a token refuses project tools, but still answers find_lecture', async () => {
  const server = startServer({ MCP_TOKEN: '' });
  try {
    const refused = await server.request(1, 'tools/call', { name: 'get_student_bookings', arguments: {} });
    assert.equal(refused.result.isError, true);
    assert.match(refused.result.content[0].text, /Not signed in/);
    const lecture = await server.request(2, 'tools/call', { name: 'find_lecture', arguments: { number: 1 } });
    assert.equal(lecture.result.isError, false);
  } finally {
    await server.stop();
  }
});
