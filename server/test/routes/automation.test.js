/** Starting, following and stopping a job, whatever it does. */
import { clearTestDb, startTestDb, stopTestDb } from '../../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Profile } from '../../models/Profile.js';
import { Run } from '../../models/Run.js';
import { noBrowser, startServer } from '../../test-helpers/app.js';
import { person, seed } from '../../test-helpers/people.js';

let app;
let api;
let jobs;

test.before(async () => {
  await startTestDb();
  app = await startServer({ automation: noBrowser });
  ({ api, jobs } = app);
});
test.beforeEach(clearTestDb);
test.after(async () => {
  await app.stop();
  await stopTestDb();
});

test('fetch rejects empty searches, unknown operators and out-of-range counts', async () => {
  const fetchInvalid = [
    {},
    { company: '  ', location: '', role: '' },
    { location: ' , ', role: '""' },
    { location: 'One, Two, Three, Four, Five, Six' },
    { role: 'One, Two, Three, Four, Five, Six' },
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
