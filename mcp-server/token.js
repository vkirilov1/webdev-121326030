'use strict';

// npm run mcp:token
// Signs in through authService.login (the same function as the sign-in page) and prints a
// session token to put in .env as MCP_TOKEN. The MCP server then acts as that user.
// The token is a normal session: it expires after 7 days without use, 30 days at most,
// and every tool call counts as use.

const readline = require('node:readline');
const { Writable } = require('node:stream');

// Asks a question; when hidden, what is typed is not echoed (for the password).
function ask(question, { hidden = false } = {}) {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!muted) process.stderr.write(chunk, encoding);
      done();
    },
  });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stderr.write('\n');
      resolve(answer);
    });
    muted = hidden;
  });
}

async function main() {
  const authService = require('../src/services/authService');
  const pool = require('../src/data/db');
  try {
    const email = await ask('Email: ');
    const password = await ask('Password: ', { hidden: true });
    const { token, user } = await authService.login(email, password);
    process.stderr.write(`Signed in as ${user.email}. Put this line in .env, then restart the MCP server:\n\n`);
    process.stdout.write(`MCP_TOKEN=${token}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
