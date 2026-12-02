'use strict';

// Production readiness: the start-up check, /health, unknown paths and bodies the app refuses.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { startTestApp } = require('./helpers');
const healthService = require('../src/services/healthService');
const healthData = require('../src/data/healthData');
const { missingVariables } = require('../src/config');

const SERVER = path.join(__dirname, '..', 'src', 'server.js');
let t;

before(async () => {
  t = await startTestApp();
});

after(async () => {
  await t.cleanup();
});

// Starts the real server as its own process with exactly these variables (no .env).
function startServer(env) {
  const child = spawn(process.execPath, [SERVER], {
    env: { PATH: process.env.PATH, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, exited, output: () => output };
}

async function waitFor(condition, ms = 10000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('timed out');
}

test('the app refuses to start without DATABASE_URL and names the variable', async () => {
  for (const value of [undefined, '', '   ']) {
    const server = startServer(value === undefined ? {} : { DATABASE_URL: value });
    const code = await server.exited;
    assert.equal(code, 1);
    assert.equal(server.output().trim().split('\n').at(-1), 'missing DATABASE_URL: see .env.example');
    assert.doesNotMatch(server.output(), /\n\s+at /, 'no stack trace');
  }
  assert.deepEqual(missingVariables({ DATABASE_URL: 'postgres://x' }), []);
});

test('GET /health answers 200 {"status":"ok","db":"ok"} without signing in', async () => {
  const response = await t.request('GET', '/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', db: 'ok' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('GET /health answers 503 {"status":"error","db":"down"} from a real server whose database is unreachable', async () => {
  const port = 3900 + Math.floor(Math.random() * 90);
  const server = startServer({ DATABASE_URL: 'postgres://user:wrong@127.0.0.1:1/none', PORT: String(port) });
  try {
    await waitFor(() => server.output().includes('listening'));
    const response = await fetch(`http://localhost:${port}/health`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'error', db: 'down' });
    await waitFor(() => server.output().includes('health: database did not answer'));
    assert.doesNotMatch(server.output(), /\n\s+at /, 'one line in the log, no crash');
  } finally {
    server.child.kill();
    await server.exited;
  }
});

test('the health service logs why the database is down, and reports only "down"', async () => {
  const original = healthData.ping;
  healthData.ping = async () => { throw new Error('connection refused'); };
  const logged = [];
  try {
    const result = await healthService.check({ log: { error: (m) => logged.push(m) } });
    assert.deepEqual(result, { healthy: false, body: { status: 'error', db: 'down' } });
    assert.match(logged[0], /connection refused/);
  } finally {
    healthData.ping = original;
  }
});

test('an unknown API path gets 404 and one JSON line; an unknown page gets 404 and one sentence', async () => {
  const api = await t.request('GET', '/api/no-such-thing');
  assert.equal(api.status, 404);
  assert.deepEqual(await api.json(), { error: 'Not found.' });

  const page = await t.request('GET', '/no-such-page');
  assert.equal(page.status, 404);
  const html = await page.text();
  assert.match(html, /This page does not exist/);
  assert.doesNotMatch(html, /Cannot GET|at .*\.js/);
});

test('a body over 10 KB is refused with 413 and one sentence, not 500', async () => {
  const response = await t.request('POST', '/api/auth/login', { raw: JSON.stringify({ email: 'x'.repeat(20000) }) });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'The request body is too large.' });
});

test('a body the parser cannot decode gets a 4xx and one sentence, never a stack trace', async () => {
  const response = await fetch(`${t.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=ebcdic' },
    body: '{}',
  });
  assert.equal(response.status, 415);
  assert.deepEqual(await response.json(), { error: 'That request is not valid.' });
});

test('the bare address redirects to the lab list, which sends a visitor on to /login', async () => {
  const response = await t.request('GET', '/');
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/labs');
});

// ---- start-up: migrations and the optional seed --------------------------------------

const migrate = require('../src/data/migrate');
const { prepareDatabase } = require('../src/startup');

function recorder() {
  const lines = [];
  return { lines, log: (m) => lines.push(`log ${m}`), error: (m) => lines.push(`error ${m}`) };
}

test('migrations at start-up retry until the database answers, logging one line per failure', async () => {
  let calls = 0;
  const log = recorder();
  await migrate.migrateUntilDone({
    run: async () => {
      calls += 1;
      if (calls < 3) throw Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
    },
    log,
    delays: [1, 1],
  });
  assert.equal(calls, 3);
  assert.deepEqual(log.lines, [
    'error database: migrations failed (attempt 1: ETIMEDOUT: connect ETIMEDOUT), retrying in 0.001 s',
    'error database: migrations failed (attempt 2: ETIMEDOUT: connect ETIMEDOUT), retrying in 0.001 s',
    'log database: migrations up to date',
  ]);
  assert.equal(migrate.isReady(), true);

  const timeout = recorder();
  let first = true;
  await migrate.migrateUntilDone({
    run: async () => {
      if (!first) return;
      first = false;
      throw Object.assign(new AggregateError([new Error('connect ETIMEDOUT 18.196.251.61:5432'), new Error('connect ENETUNREACH 2a05::1:5432')], ''), { code: 'ETIMEDOUT' });
    },
    log: timeout,
    delays: [1],
  });
  assert.equal(timeout.lines[0], 'error database: migrations failed (attempt 1: ETIMEDOUT: connect ETIMEDOUT 18.196.251.61:5432; connect ENETUNREACH 2a05::1:5432), retrying in 0.001 s');
});

test('/health answers 503 "starting" while the database answers but the migrations have not finished', async () => {
  const original = migrate.isReady;
  migrate.isReady = () => false;
  try {
    const response = await t.request('GET', '/health');
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'starting', db: 'ok' });
  } finally {
    migrate.isReady = original;
  }
});

test('SEED_ON_START seeds once the migrations are done, and only with both seed passwords set', async () => {
  const run = async (env) => {
    const log = recorder();
    let seeded = 0;
    await prepareDatabase({ env, log, migrateUntilDone: async () => {}, seed: async () => { seeded += 1; } });
    return { seeded, lines: log.lines };
  };
  const passwords = { SEED_STUDENT_PASSWORD: 'a', SEED_ADMIN_PASSWORD: 'b' };

  assert.equal((await run({ ...passwords })).seeded, 0, 'not asked: nothing seeded');
  const done = await run({ SEED_ON_START: 'true', ...passwords });
  assert.equal(done.seeded, 1);
  assert.match(done.lines[0], /demo data seeded/);

  const refused = await run({ SEED_ON_START: 'true', SEED_STUDENT_PASSWORD: 'a' });
  assert.equal(refused.seeded, 0);
  assert.equal(refused.lines[0], 'error SEED_ON_START is set but SEED_ADMIN_PASSWORD not: nothing seeded');

  const log = recorder();
  await prepareDatabase({
    env: { SEED_ON_START: 'true', ...passwords },
    log,
    migrateUntilDone: async () => {},
    seed: async () => { throw new Error('duplicate key'); },
  });
  assert.equal(log.lines[0], 'error database: seeding failed (duplicate key)');
});
