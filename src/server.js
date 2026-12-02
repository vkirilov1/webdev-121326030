'use strict';

const { missingVariables } = require('./config');

// Stop at start-up with one clear line, before anything opens a database connection,
// instead of starting half-broken or crashing later with a stack trace.
const missing = missingVariables();
if (missing.length > 0) {
  console.error(`missing ${missing.join(', ')}: see .env.example`);
  process.exit(1);
}

const { createApp } = require('./app');

const port = Number(process.env.PORT) || 3000;
const server = createApp().listen(port, () => {
  console.log(`Lab booking listening on http://localhost:${port}`);
});

// Listening first, so /health can say what is going on while the database is being prepared.
require('./startup').prepareDatabase();

// In a container this process is PID 1, which gets no default handling of SIGTERM: without
// this, `docker stop` and every Render deploy would wait out their timeout and then kill the
// app mid-request. Stop taking new requests, let the running ones finish, close the database
// pool, then exit. Ctrl+C (SIGINT) does the same.
function shutDown(signal) {
  console.log(`${signal} received, shutting down`);
  server.close(async () => {
    await require('./data/db').end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref(); // a request that never ends must not block it
}
process.once('SIGTERM', () => shutDown('SIGTERM'));
process.once('SIGINT', () => shutDown('SIGINT'));
