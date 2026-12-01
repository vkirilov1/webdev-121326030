'use strict';

// The Lab booking MCP server: JSON-RPC over stdin/stdout, one message per line.
// Started with `npm run mcp`. The project tools are in tools.js; find_lecture is kept from
// Exercise 1 so that exercise's check still passes.

const readline = require('node:readline');
const lectures = require('./lectures.json');
const { createProjectTools, definitions } = require('./tools');

const lectureTool = {
  name: 'find_lecture',
  description: 'Return the title and topics of one course lecture by its number, 1 to 12. Use it when asked what a lecture covers.',
  inputSchema: {
    type: 'object',
    properties: { number: { type: 'integer', description: 'Lecture number, 1 to 12' } },
    required: ['number'],
  },
};

// The services (and with them the database pool) load on the first project tool call, so the
// handshake and find_lecture work even where no database is configured.
let projectTools;
let pool;
function tools() {
  if (!projectTools) {
    pool = require('../src/data/db');
    projectTools = createProjectTools({
      services: {
        authService: require('../src/services/authService'),
        labService: require('../src/services/labService'),
        bookingService: require('../src/services/bookingService'),
      },
      token: process.env.MCP_TOKEN,
    });
  }
  return projectTools;
}

const toolNames = new Set(definitions.map((d) => d.name));

function send(reply) {
  process.stdout.write(JSON.stringify(reply) + '\n');
}

function textResult(id, text, isError) {
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError } };
}

// Decide what to answer. Resolves to the reply, or null to answer nothing.
async function handle(msg) {
  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'lab-booking', version: '1.0.0' },
      },
    };
  }
  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id: msg.id, result: { tools: [...definitions, lectureTool] } };
  }
  if (msg.method === 'tools/call') {
    const name = msg.params.name;
    const args = msg.params.arguments || {};
    if (name === 'find_lecture') {
      const lecture = lectures.find((l) => l.number === args.number);
      if (!lecture) return textResult(msg.id, `There is no lecture ${args.number}. The course has lectures 1 to 12.`, true);
      return textResult(msg.id, `Lecture ${lecture.number}: ${lecture.title}. Topics: ${lecture.topics}`, false);
    }
    if (toolNames.has(name)) {
      let result;
      try {
        result = await tools().call(name, args);
      } catch (err) {
        // For example DATABASE_URL is not set: a tool error the client can show, not a crash.
        result = { content: [{ type: 'text', text: `The lab booking service is not available: ${err.message}` }], isError: true };
      }
      return { jsonrpc: '2.0', id: msg.id, result };
    }
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Unknown tool: ${name}` } };
  }
  if (msg.id !== undefined) {
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Unknown method: ${msg.method}` } };
  }
  return null; // a notification, such as notifications/initialized: no reply
}

const pending = new Set();
const lines = readline.createInterface({ input: process.stdin });

lines.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  const work = handle(msg)
    .then((reply) => reply && send(reply))
    .catch((err) => {
      process.stderr.write(`MCP server error: ${err.stack || err}\n`);
      if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: 'Internal error' } });
    })
    .finally(() => pending.delete(work));
  pending.add(work);
});

// The client closed stdin: answer what is still running, then close the database pool.
lines.on('close', async () => {
  await Promise.allSettled([...pending]);
  if (pool) await pool.end();
});
