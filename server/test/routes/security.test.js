/** AutoConnect has no login, so other websites open in the same browser must not reach it. */
import { startTestDb, clearTestDb, stopTestDb } from '../../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Profile } from '../../models/Profile.js';
import { startServer } from '../../test-helpers/app.js';

let app;
let port;

/** Raw request, because fetch() does not let a test choose Host. */
function request(method, path, { host = `127.0.0.1:${port}`, origin, type = 'application/json', body } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { Host: host, ...(origin ? { Origin: origin } : {}), ...(body ? { 'Content-Type': type } : {}) };
    const req = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, (res) => {
      let text = '';
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test.before(async () => {
  await startTestDb();
  app = await startServer();
  port = app.port;
});
test.beforeEach(async () => {
  await clearTestDb();
  await Profile.create({
    profileUrl: 'https://www.linkedin.com/in/private-person',
    name: 'Private Person',
    status: 'later',
  });
});
test.after(async () => {
  await app.stop();
  await stopTestDb();
});

test('another website cannot change or delete anything', async () => {
  const { _id } = await Profile.findOne().lean();
  const body = JSON.stringify({ ids: [String(_id)], status: 'skipped' });
  for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${port + 1}`, `https://127.0.0.1:${port}`]) {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/json']) {
      for (const path of ['/api/profiles/bulk-update', '/api/profiles/bulk-delete', '/api/automation/send']) {
        const res = await request('POST', path, { origin, type, body });
        assert.equal(res.status, 403, `${origin} ${type} ${path}`);
      }
    }
    const preflight = await request('OPTIONS', `/api/profiles/${_id}`, { origin });
    assert.equal(preflight.headers['access-control-allow-origin'], undefined);
  }
  assert.equal((await Profile.findById(_id).lean()).status, 'later');
});

test('a website whose name points at this computer cannot read or change anything', async () => {
  for (const name of ['evil.example', 'localhost.evil.example', '127.0.0.1.evil.example']) {
    const host = `${name}:${port}`;
    const read = await request('GET', '/api/profiles', { host });
    assert.equal(read.status, 403, name);
    assert.doesNotMatch(read.text, /Private Person/);
    const write = await request('POST', '/api/profiles/save-decisions', { host, origin: `http://${host}`, body: '{}' });
    assert.equal(write.status, 403, name);
  }
});

test('the app works from whichever local address it was opened at', async () => {
  for (const name of ['127.0.0.1', 'localhost', '[::1]', '192.168.1.20']) {
    const host = `${name}:${port}`;
    const read = await request('GET', '/api/profiles', { host });
    assert.equal(read.status, 200, name);
    const write = await request('PUT', '/api/settings', {
      host,
      origin: `http://${host}`,
      body: '{"dailySoftLimit":50}',
    });
    assert.equal(write.status, 200, `${name}: ${write.text}`);
  }
});

test('the Vite dev server on port 5173 can still use the API', async () => {
  for (const origin of ['http://127.0.0.1:5173', 'http://localhost:5173']) {
    const res = await request('PUT', '/api/settings', { origin, body: '{"dailySoftLimit":50}' });
    assert.equal(res.status, 200, origin);
    assert.equal(res.headers['access-control-allow-origin'], origin);
  }
});

test('a request body that is not valid JSON is refused with a clear code', async () => {
  const res = await request('PUT', '/api/settings', { body: '{"dailySoftLimit":' });
  assert.equal(res.status, 400);
  assert.equal(JSON.parse(res.text).code, 'INVALID_JSON');
});

test('requests from other websites are rejected', async () => {
  const badCors = await app.api('GET', '/api/health', undefined, { headers: { Origin: 'http://evil.example' } });
  assert.equal(badCors.status, 403);
  assert.equal(badCors.json.code, 'CORS_ORIGIN_DENIED');

  const devClient = await app.api('GET', '/api/health', undefined, { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(devClient.status, 200);
});
