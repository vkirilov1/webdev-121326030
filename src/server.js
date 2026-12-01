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
createApp().listen(port, () => {
  console.log(`Lab booking listening on http://localhost:${port}`);
});
