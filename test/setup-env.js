'use strict';

// Loaded before every test file (--require in package.json). The tests create and delete users,
// sessions and bookings, so they must never run against the real database that .env points at
// (Neon, in production). They use TEST_DATABASE_URL, or by default the local Docker database,
// which is also exactly what CI provides. Anything the tests start (the server, the MCP server)
// inherits this value.
const LOCAL = 'postgres://postgres:labbooking@localhost:5432/labbooking';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || LOCAL;

if (/neon\.tech/i.test(process.env.DATABASE_URL)) {
  throw new Error('Refusing to run the tests against a Neon database. Set TEST_DATABASE_URL to a throwaway database.');
}
