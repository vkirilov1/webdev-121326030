'use strict';

// What the server does with the database once it is listening: bring the schema up to date
// (retrying until the database answers), then, only when asked, load the demo data once.

const migrate = require('./data/migrate');
const SEED_PASSWORDS = ['SEED_STUDENT_PASSWORD', 'SEED_ADMIN_PASSWORD'];

// SEED_ON_START=true loads the demo sessions and the two demo accounts, for a database the
// developer cannot reach from their own machine. Safe to repeat: nothing that exists is changed.
// It needs both passwords set, so that no random password is ever printed into the host's log.
async function prepareDatabase({
  env = process.env,
  log = console,
  migrateUntilDone = migrate.migrateUntilDone,
  seed = () => require('./data/seed')(),
} = {}) {
  await migrateUntilDone({ log });
  if (env.SEED_ON_START !== 'true') return;

  const missing = SEED_PASSWORDS.filter((name) => !env[name]);
  if (missing.length > 0) {
    log.error(`SEED_ON_START is set but ${missing.join(' and ')} not: nothing seeded`);
    return;
  }
  try {
    await seed();
    log.log('database: demo data seeded (SEED_ON_START); remove the variable once this has run');
  } catch (err) {
    log.error(`database: seeding failed (${err.message})`);
  }
}

module.exports = { prepareDatabase };
