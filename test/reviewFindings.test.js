'use strict';

// Regression tests for the findings in REVIEW.md. Each test is named after its finding (R12, ...).

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startTestApp } = require('./helpers');

let t;

before(async () => {
  t = await startTestApp();
});

after(async () => {
  await t.cleanup();
});

// A GET with the path sent exactly as written: fetch would normalise //, /./ and /../ away.
function rawGet(path, headers = {}) {
  const { port } = new URL(t.base);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: 'localhost', port, path, method: 'GET', headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('R12 a guarded page cannot be fetched without a session through an encoded or dotted path', async () => {
  const tricks = [
    '//admin.html', '/./admin.html', '/css/../admin.html', '/%61dmin.html', '/admin%2Ehtml',
    '//bookings.html', '/%62ookings.html', '//labs.html', '/l%61bs.html',
  ];
  for (const path of tricks) {
    const res = await rawGet(path);
    assert.notEqual(res.status, 200, `${path} answered 200`);
    assert.doesNotMatch(res.body, /Manage lab sessions|My bookings|Available laboratories/, `${path} leaked the page`);
  }
  // The normal paths still behave: a redirect to /login without a session.
  assert.equal((await rawGet('/admin.html')).headers.location, '/login');
  assert.equal((await rawGet('/labs')).headers.location, '/login');
});

test('R12 the stylesheet and the scripts are still served', async () => {
  for (const path of ['/css/styles.css', '/js/ui.js', '/js/labs.js', '/js/login.js']) {
    assert.equal((await rawGet(path)).status, 200, path);
  }
});

test('R13 a session cookie that is not a string (sid=j:{...}) is treated as no session: 401, never 500', async () => {
  for (const cookie of ['sid=j:{"a":1}', 'sid=j:[1,2]', 'sid=j:42']) {
    const api = await rawGet('/api/auth/me', { Cookie: cookie });
    assert.equal(api.status, 401, `${cookie} on the API`);
    const page = await rawGet('/labs', { Cookie: cookie });
    assert.equal(page.status, 302, `${cookie} on a page`);
    assert.equal(page.headers.location, '/login');
  }
});
