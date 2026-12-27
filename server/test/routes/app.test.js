/** The app as a whole: health, the built client, settings and the list of runs. */
import { clearTestDb, startTestDb, stopTestDb } from '../../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Run } from '../../models/Run.js';
import { Settings } from '../../models/Settings.js';
import { noBrowser, startServer } from '../../test-helpers/app.js';
import { TEST_TMP_DIR } from '../../test-helpers/testEnv.js';

const CLIENT_DIST = path.join(TEST_TMP_DIR, 'client-dist');

let app;
let api;

test.before(async () => {
  await startTestDb();
  fs.mkdirSync(path.join(CLIENT_DIST, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(CLIENT_DIST, 'index.html'), '<!doctype html><title>AutoConnect fixture</title>');
  fs.writeFileSync(path.join(CLIENT_DIST, 'assets', 'app.js'), 'export default 1;');
  app = await startServer({ clientDist: CLIENT_DIST, automation: noBrowser });
  api = app.api;
});
test.beforeEach(clearTestDb);
test.after(async () => {
  await app.stop();
  await stopTestDb();
});

test('health reports server, database, browser and active job state', async () => {
  const health = await api('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.json, {
    status: 'ok',
    db: 'connected',
    browserReady: true,
    browserExecutablePath: '/fake/chromium',
    activeJob: null,
  });
});

test('the built client is served at / and for deep links, but never hides API 404s', async () => {
  for (const route of ['/', '/history?status=later&page=2', '/review']) {
    const page = await api('GET', route);
    assert.equal(page.status, 200, route);
    assert.match(page.text, /<title>AutoConnect\b[^<]*<\/title>/, route);
  }
  const asset = await api('GET', '/assets/app.js');
  assert.equal(asset.text, 'export default 1;');

  const missingApi = await api('GET', '/api/does-not-exist');
  assert.equal(missingApi.status, 404);
  assert.equal(missingApi.json.code, 'NOT_FOUND');
});

test('a missing client build is explained instead of crashing the server', async () => {
  const unbuilt = await startServer({ clientDist: path.join(TEST_TMP_DIR, 'never-built'), automation: noBrowser });
  try {
    const page = await unbuilt.api('GET', '/');
    assert.equal(page.status, 404);
    assert.equal(page.json.code, 'CLIENT_NOT_BUILT');
    assert.equal((await unbuilt.api('GET', '/api/health')).status, 200);
  } finally {
    await unbuilt.stop();
  }
});

test('settings are seeded with defaults, validated and persisted', async () => {
  const defaults = { defaultMaxFetch: 50, minDelaySec: 15, maxDelaySec: 45, dailySoftLimit: 60 };
  const got = await api('GET', '/api/settings');
  assert.equal(got.status, 200);
  assert.deepEqual(got.json, defaults);

  const badSettings = [
    [],
    { defaultMaxFetch: 0 },
    { defaultMaxFetch: 151 },
    { minDelaySec: 4 },
    { maxDelaySec: 301 },
    { minDelaySec: 50, maxDelaySec: 20 },
    { dailySoftLimit: 250 },
    { defaultMaxFetch: 12.5 },
  ];
  for (const payload of badSettings) {
    const r = await api('PUT', '/api/settings', payload);
    assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
  }
  assert.deepEqual((await api('GET', '/api/settings')).json, defaults, 'rejected updates must change nothing');

  const updated = await api('PUT', '/api/settings', { defaultMaxFetch: 42 });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.defaultMaxFetch, 42);
  assert.deepEqual((await api('GET', '/api/settings')).json, { ...defaults, defaultMaxFetch: 42 });
});

test('settings accept whole numbers only', async () => {
  for (const bad of [true, [20], '', ' ', null, {}, 20.5, '20abc', 0]) {
    const res = await api('PUT', '/api/settings', { dailySoftLimit: bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.json.code, 'INVALID_SETTINGS');
  }
  assert.equal((await api('GET', '/api/settings')).json.dailySoftLimit, 60);
  assert.equal((await api('PUT', '/api/settings', { dailySoftLimit: '45' })).json.dailySoftLimit, 45);
});

test('many first requests at once create one settings document', async () => {
  const responses = await Promise.all(Array.from({ length: 25 }, () => api('GET', '/api/settings')));
  assert.deepEqual([...new Set(responses.map((r) => r.status))], [200]);
  assert.equal(await Settings.countDocuments(), 1);
});

test('runs are listed newest first and limited', async () => {
  for (let i = 1; i <= 3; i++) {
    await Run.create({ startedAt: new Date(Date.UTC(2026, 0, i)), targetCount: i, status: 'completed' });
  }
  const runs = await api('GET', '/api/runs?limit=2');
  assert.equal(runs.status, 200);
  assert.deepEqual(
    runs.json.items.map((r) => r.targetCount),
    [3, 2]
  );
});
