import { startTestDb, clearTestDb, stopTestDb } from '../test-helpers/db.js';
import { TEST_TMP_DIR } from '../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createApp } from '../index.js';
import { JobManager } from '../services/jobManager.js';
import { Profile } from '../models/Profile.js';
import { Run } from '../models/Run.js';

const MISSING_ID = '000000000000000000000000';
const CLIENT_DIST = path.join(TEST_TMP_DIR, 'client-dist');

const jobs = new JobManager();
const automation = {
  getBrowserStatus: () => ({ ready: true, executablePath: '/fake/chromium' }),
  getBrowserPage: async () => {
    throw new Error('These tests must never open a browser');
  },
};

let server;
let baseUrl;

async function listen(app) {
  const srv = http.createServer(app);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  return { srv, url: `http://127.0.0.1:${srv.address().port}` };
}

async function close(srv) {
  srv.closeAllConnections();
  await new Promise((resolve) => srv.close(resolve));
}

test.before(async () => {
  await startTestDb();
  fs.mkdirSync(path.join(CLIENT_DIST, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(CLIENT_DIST, 'index.html'), '<!doctype html><title>AutoConnect fixture</title>');
  fs.writeFileSync(path.join(CLIENT_DIST, 'assets', 'app.js'), 'export default 1;');
  const started = await listen(createApp({ clientDist: CLIENT_DIST, jobs, automation }));
  server = started.srv;
  baseUrl = started.url;
});

test.beforeEach(clearTestDb);

test.after(async () => {
  await jobs.abortActiveJob();
  if (server) await close(server);
  await stopTestDb();
});

async function api(method, pathname, body, { headers = {}, base = baseUrl } = {}) {
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* HTML */
  }
  return { status: res.status, headers: res.headers, text, json };
}

const person = (slug, extra = {}) => ({
  profileUrl: `https://www.linkedin.com/in/${slug}`,
  name: `Test ${slug}`,
  headline: 'QA Engineer',
  company: 'TestCo',
  location: 'Hyderabad',
  ...extra,
});

const seed = (slug, status, extra = {}) => Profile.create({ ...person(slug), status, ...extra });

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
  const { srv, url } = await listen(
    createApp({ clientDist: path.join(TEST_TMP_DIR, 'never-built'), jobs, automation })
  );
  try {
    const page = await api('GET', '/', undefined, { base: url });
    assert.equal(page.status, 404);
    assert.equal(page.json.code, 'CLIENT_NOT_BUILT');
    assert.equal((await api('GET', '/api/health', undefined, { base: url })).status, 200);
  } finally {
    await close(srv);
  }
});

test('requests from other websites are rejected', async () => {
  const badCors = await api('GET', '/api/health', undefined, { headers: { Origin: 'http://evil.example' } });
  assert.equal(badCors.status, 403);
  assert.equal(badCors.json.code, 'CORS_ORIGIN_DENIED');

  const devClient = await api('GET', '/api/health', undefined, { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(devClient.status, 200);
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

test('fetch rejects empty searches, unknown operators and out-of-range counts', async () => {
  const fetchInvalid = [
    {},
    { company: '  ', location: '', role: '' },
    { company: 'Google', mode: 'XOR' },
    { company: 'Google', companyLocationOp: 'NAND' },
    { company: 'Google', maxFetch: 0 },
    { company: 'Google', maxFetch: 151 },
    { company: 'Google', maxFetch: 10.5 },
  ];
  for (const payload of fetchInvalid) {
    const r = await api('POST', '/api/automation/fetch', payload);
    assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
    assert.equal(r.json.code, 'INVALID_SEARCH');
  }
  assert.equal(jobs.getActiveJobSummary(), null);
});

test('send rejects an empty selection and URLs that are not LinkedIn profiles', async () => {
  const empty = await api('POST', '/api/automation/send', {});
  assert.equal(empty.status, 400);
  assert.equal(empty.json.code, 'EMPTY_SELECTION');

  const notLinkedIn = await api('POST', '/api/automation/send', {
    selectedProfiles: [{ profileUrl: 'https://example.com/nope', name: 'Bad' }],
  });
  assert.equal(notLinkedIn.status, 400);
  assert.equal(notLinkedIn.json.code, 'INVALID_SELECTION');
  assert.equal(await Run.countDocuments(), 0);
});

test('stream, resume and abort return 404 for an unknown job', async () => {
  assert.equal((await api('GET', '/api/automation/stream/missing-id')).status, 404);
  assert.equal((await api('POST', '/api/automation/resume/missing-id')).status, 404);
  assert.equal((await api('POST', '/api/automation/abort/missing-id')).status, 404);
});

test('only one job can run at a time, and it can be stopped', async () => {
  const locked = jobs.startJob({
    type: 'fetch',
    runner: async ({ signal, emit }) => {
      emit('fetch_progress', { collected: 1, target: 1, page: 1 });
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    },
  });
  assert.deepEqual((await api('GET', '/api/health')).json.activeJob, {
    jobId: locked.jobId,
    type: 'fetch',
    state: 'running',
  });

  const secondFetch = await api('POST', '/api/automation/fetch', { company: 'Google' });
  assert.equal(secondFetch.status, 409);
  assert.equal(secondFetch.json.code, 'JOB_CONFLICT');
  const secondSend = await api('POST', '/api/automation/send', {
    selectedProfiles: [person('x')],
    laterProfiles: [person('y')],
  });
  assert.equal(secondSend.status, 409);
  assert.equal(secondSend.json.code, 'JOB_CONFLICT');
  for (const { json } of [secondFetch, secondSend]) {
    assert.equal(json.error, 'Another run is still going. Wait for it to finish, or stop it, then try again.');
  }
  assert.equal(await Profile.countDocuments(), 0, 'a rejected send must not save its later/skipped rows');
  assert.equal(await Run.countDocuments(), 0);

  assert.equal((await api('POST', `/api/automation/resume/${locked.jobId}`)).status, 409);
  assert.equal((await api('POST', `/api/automation/abort/${locked.jobId}`)).status, 200);
  await jobs.abortActiveJob();
  assert.equal((await api('GET', '/api/health')).json.activeJob, null);
});

test('daily count covers only invites sent in the last 24 hours', async () => {
  const hoursAgo = (h) => new Date(Date.now() - h * 60 * 60 * 1000);
  await seed('sent-recent', 'sent', { sentAt: hoursAgo(23) });
  await seed('sent-old', 'sent', { sentAt: hoursAgo(25) });
  await seed('sent-already-pending', 'sent', { sentAt: null });
  await seed('failed-recent', 'failed');

  const daily = await api('GET', '/api/automation/daily-count');
  assert.equal(daily.status, 200);
  assert.deepEqual(daily.json, { sentLast24h: 1, dailySoftLimit: 60 });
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

test('skip-batch normalises URLs, trims long notes and is searchable with regex characters', async () => {
  assert.equal((await api('POST', '/api/profiles/skip-batch', {})).status, 400);

  const saved = await api('POST', '/api/profiles/skip-batch', {
    skippedProfiles: [
      person('ignored', {
        profileUrl: 'https://in.linkedin.com/in/__Branch-Test-User__/?foo=bar',
        name: 'Branch [Test] User',
        skipNote: 'x'.repeat(550),
      }),
    ],
    searchContext: { company: 'TestCo', mode: 'AND' },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.savedCount, 1);

  const searched = await api('GET', `/api/profiles?status=skipped&q=${encodeURIComponent('[Test]')}`);
  assert.equal(searched.status, 200);
  assert.equal(searched.json.items.length, 1);
  assert.equal(searched.json.items[0].profileUrl, 'https://www.linkedin.com/in/__branch-test-user__');
  assert.equal(searched.json.items[0].skipNote.length, 500);
});

test('pictures of mutual connections that are not text are dropped, and the people are still saved', async () => {
  const mutualAvatars = [{ src: 'x' }, 'https://media.licdn.com/m1.jpg', null];
  const saved = await api('POST', '/api/profiles/skip-batch', {
    skippedProfiles: [person('a', { mutualAvatars }), person('b')],
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.savedCount, 2);
  const stored = await Profile.findOne({ profileUrl: person('a').profileUrl }).lean();
  assert.deepEqual(stored.mutualAvatars, ['https://media.licdn.com/m1.jpg']);
});

test('status counts cover every status and add up to the total', async () => {
  await seed('a', 'sent', { sentAt: new Date() });
  await seed('b', 'later');
  await seed('c', 'later');
  await seed('d', 'skipped');
  await seed('e', 'failed');
  await seed('f', 'accepted');
  const { json } = await api('GET', '/api/profiles?status=later');
  assert.deepEqual(json.counts, { all: 6, sent: 1, later: 2, skipped: 1, failed: 1, accepted: 1 });
  assert.equal(json.total, 2);
});

test('every count in History is how many people that choice would list next to the other filters', async () => {
  const at = (company, location) => ({ company, location });
  await seed('a', 'sent', { sentAt: new Date(), ...at('Acme', 'Pune') });
  await seed('b', 'later', at('Acme', 'Pune'));
  await seed('c', 'later', at('Globex', 'Pune'));
  await seed('d', 'later', at('Globex', 'Delhi'));
  await seed('e', 'skipped', { ...at('', 'Pune'), skipNote: 'Acme before' });
  await seed('f', 'failed', at('Acme', ''));
  await seed('g', 'later', at('globex', 'DELHI'));
  const list = async (query) => (await api('GET', `/api/profiles?${new URLSearchParams(query)}`)).json;

  const inPune = await list({ location: 'Pune' });
  assert.equal(inPune.total, 4);
  assert.deepEqual(inPune.counts, { all: 4, sent: 1, later: 2, skipped: 1, failed: 0, accepted: 0 });
  assert.deepEqual(inPune.facets.companies, [
    { value: 'Acme', count: 2 },
    { value: 'Globex', count: 1 },
  ]);
  assert.equal(inPune.facets.blankCompanyCount, 1);
  assert.deepEqual(
    inPune.facets.locations,
    [
      { value: 'Pune', count: 4 },
      { value: 'Delhi', count: 2 },
    ],
    'the other places can still be chosen'
  );
  assert.equal(inPune.facets.blankLocationCount, 1);

  for (const others of [
    {},
    { location: 'Pune' },
    { company: 'Acme' },
    { q: 'acme' },
    { range: 'today' },
    { company: 'Globex', location: 'Pune', range: '7d' },
    { location: '__none__' },
  ]) {
    for (const status of ['all', 'sent', 'accepted', 'later', 'skipped', 'failed']) {
      const { counts, total, facets } = await list({ ...others, status });
      assert.equal(counts[status], total, `${status} with ${JSON.stringify(others)}`);
      for (const { value, count } of facets.locations) {
        assert.equal(
          (await list({ ...others, status, location: value })).total,
          count,
          `${value} with ${JSON.stringify(others)}, ${status}`
        );
      }
    }
  }
});

test('save-decisions needs a decision, and moving a skipped profile to later clears its note', async () => {
  assert.equal((await api('POST', '/api/profiles/save-decisions', {})).status, 400);

  await seed('undecided', 'skipped', { skipNote: 'Old reason' });
  const saved = await api('POST', '/api/profiles/save-decisions', {
    laterProfiles: [person('undecided')],
    skippedProfiles: [],
    searchContext: { company: 'TestCo', mode: 'AND' },
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json, { savedLaterCount: 1, savedSkippedCount: 0 });

  const later = await api('GET', '/api/profiles?status=later');
  assert.equal(later.json.items.length, 1);
  assert.equal(later.json.items[0].skipNote, '');
});

test('PATCH moves a later profile to skipped, edits its note and validates input', async () => {
  const doc = await seed('patch-me', 'later');

  const toSkip = await api('PATCH', `/api/profiles/${doc._id}`, { status: 'skipped', skipNote: 'Moved back' });
  assert.equal(toSkip.status, 200);
  assert.equal(toSkip.json.status, 'skipped');
  assert.equal(toSkip.json.skipNote, 'Moved back');

  const patched = await api('PATCH', `/api/profiles/${doc._id}`, { skipNote: 'Updated note' });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.skipNote, 'Updated note');

  assert.equal((await api('PATCH', '/api/profiles/not-an-id', { skipNote: 'hi' })).status, 400);
  assert.equal((await api('PATCH', `/api/profiles/${MISSING_ID}`, { skipNote: 'hi' })).status, 404);
  assert.equal((await api('PATCH', `/api/profiles/${doc._id}`, { skipNote: 'y'.repeat(501) })).status, 400);
  assert.equal((await Profile.findById(doc._id)).skipNote, 'Updated note');
});

test('DELETE un-skips a profile and validates its id', async () => {
  const doc = await seed('unskip-me', 'skipped');
  assert.equal((await api('DELETE', '/api/profiles/not-an-id')).status, 400);
  assert.equal((await api('DELETE', `/api/profiles/${MISSING_ID}`)).status, 404);

  const deleted = await api('DELETE', `/api/profiles/${doc._id}`);
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.json, { deleted: true, id: String(doc._id) });
  assert.equal(await Profile.countDocuments(), 0);
});

test('bulk routes validate ids and target status', async () => {
  assert.equal((await api('POST', '/api/profiles/bulk-update', {})).status, 400);
  assert.equal((await api('POST', '/api/profiles/bulk-update', { ids: ['bad'], status: 'later' })).status, 400);
  assert.equal((await api('POST', '/api/profiles/bulk-update', { ids: [MISSING_ID], status: 'sent' })).status, 400);
  assert.equal((await api('POST', '/api/profiles/bulk-delete', {})).status, 400);
});

test('bulk update moves profiles between later and skipped', async () => {
  const docs = [await seed('bulk-1', 'later'), await seed('bulk-2', 'later')];
  const ids = docs.map((d) => String(d._id));

  const skip = await api('POST', '/api/profiles/bulk-update', { ids, status: 'skipped', skipNote: 'Bulk reason' });
  assert.equal(skip.status, 200);
  assert.equal(skip.json.updatedCount, 2);
  const skipped = await api('GET', '/api/profiles?status=skipped&company=TestCo');
  assert.deepEqual(
    skipped.json.items.map((r) => r.skipNote),
    ['Bulk reason', 'Bulk reason']
  );

  const later = await api('POST', '/api/profiles/bulk-update', { ids, status: 'later' });
  assert.equal(later.status, 200);
  assert.equal(later.json.updatedCount, 2);
  assert.equal(await Profile.countDocuments({ status: 'later', skipNote: '' }), 2);
});

test('bulk update and delete never touch sent or accepted profiles', async () => {
  const later = await seed('bulk-later', 'later');
  const failed = await seed('bulk-failed', 'failed');
  const sent = await seed('bulk-sent', 'sent', { sentAt: new Date() });
  const accepted = await seed('bulk-accepted', 'accepted', { acceptedAt: new Date() });
  const ids = [later, failed, sent, accepted].map((d) => String(d._id));

  const updated = await api('POST', '/api/profiles/bulk-update', { ids, status: 'skipped' });
  assert.equal(updated.json.updatedCount, 2);
  const deleted = await api('POST', '/api/profiles/bulk-delete', { ids });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.json.deletedCount, 2);

  const left = await Profile.find().sort({ status: 1 }).lean();
  assert.deepEqual(
    left.map((p) => p.status),
    ['accepted', 'sent']
  );
});
