/** `POST /api/automation/fetch`: what a search finds, how it ends and what is announced. */
import { clearTestDb, startTestDb, stopTestDb } from '../../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Profile } from '../../models/Profile.js';
import { startAppWith } from '../../test-helpers/app.js';
import { person, seed, url } from '../../test-helpers/people.js';

let app;

test.before(startTestDb);
test.beforeEach(clearTestDb);
test.afterEach(async () => {
  test.mock.restoreAll();
  await app?.stop();
  app = null;
});
test.after(stopTestDb);

/** `search` stands in for reading LinkedIn. */
async function startApp(options) {
  app = await startAppWith(options);
  return app;
}

test('fetch buckets results by what is already stored and closes the browser first', async () => {
  await seed('invited', 'sent', { sentAt: new Date() });
  await seed('waiting', 'later');
  await seed('declined', 'skipped', { skipNote: 'Not now' });
  let params;
  const { api, calls } = await startApp({
    search: async (p, { emit }) => {
      params = p;
      emit('fetch_progress', { collected: 4, target: p.maxFetch, page: 1 });
      return { profiles: ['invited', 'waiting', 'declined', 'fresh'].map((s) => person(s)) };
    },
  });
  const started = await api('POST', '/api/automation/fetch', { company: ' TestCo ', role: 'QA', maxFetch: 4 });
  assert.equal(started.status, 202);
  const events = await app.events(started.json.jobId);

  assert.deepEqual([params.company, params.role, params.maxFetch], ['TestCo', 'QA', 4]);
  const result = events.find((e) => e.event === 'fetch_complete').data;
  assert.deepEqual(
    result.freshProfiles.map((p) => p.profileUrl),
    [url('fresh')]
  );
  assert.deepEqual(
    result.previouslyLater.map((p) => p.profileUrl),
    [url('waiting')]
  );
  assert.deepEqual(
    result.previouslySkipped.map((p) => p.skipNote),
    ['Not now']
  );
  assert.equal(result.alreadySentCount, 1);
  assert.equal(events.at(-1).data.status, 'completed');
  assert.equal(events.at(-1).data.message, 'LinkedIn showed 4 people, 1 of them new.');
  assert.equal(calls.closed, 1);
  assert.equal(await Profile.countDocuments(), 3, 'undecided results are never saved');
});

test('five locations and five roles are one search, passed on as they were typed', async () => {
  const typed = { location: 'Pune, Goa, Delhi, Agra, Surat', role: 'A, B, C, D, "E, F"' };
  let params;
  const { api } = await startApp({
    search: async (p) => {
      params = p;
      return { profiles: [] };
    },
  });
  const started = await api('POST', '/api/automation/fetch', typed);
  assert.equal(started.status, 202);
  await app.events(started.json.jobId);
  assert.deepEqual([params.location, params.role], [typed.location, typed.role]);
  assert.equal(
    params.queryPreview,
    '("Pune" OR "Goa" OR "Delhi" OR "Agra" OR "Surat") AND ("A" OR "B" OR "C" OR "D" OR "E, F")'
  );
});

test('a fetch cut short keeps what it found, says so, and leaves the browser open', async () => {
  const { api, jobs, calls } = await startApp({
    search: async ({ company }) => {
      if (company === 'aborted') await jobs.abortJob(jobs.getActiveJobSummary().jobId);
      return { profiles: [person('found')], stopReason: company };
    },
  });
  for (const [stopReason, status, message] of [
    ['window_closed', 'aborted', /window was closed/],
    ['interrupted', 'failed', /stopped early/],
    ['aborted', 'aborted', /^Stopped/],
  ]) {
    const started = await api('POST', '/api/automation/fetch', { company: stopReason });
    const events = await app.events(started.json.jobId);
    const found = events.find((e) => e.event === 'fetch_complete').data;
    assert.deepEqual(
      found.freshProfiles.map((p) => p.profileUrl),
      [url('found')],
      stopReason
    );
    const done = events.at(-1).data;
    assert.equal(done.status, status, stopReason);
    assert.match(done.message, message);
    assert.match(done.message, /\. LinkedIn showed 1 person, who is new\.$/);
    assert.equal(done.summary.freshCount, 1);
  }
  assert.equal(calls.closed, 0);
});

test('a finished search says how many people LinkedIn showed and how many are new', async () => {
  await seed('invited', 'sent', { sentAt: new Date() });
  await seed('waiting', 'later');
  const { api } = await startApp({
    search: async ({ company, role }) => ({
      profiles: company
        .split(' ')
        .filter((slug) => slug !== 'nobody')
        .map((slug) => person(slug)),
      stopReason: role || null,
    }),
  });
  for (const [company, role, message] of [
    ['nobody', '', 'LinkedIn showed nobody for this search.'],
    ['nobody', 'window_closed', 'The browser window was closed before the search finished. Nobody had been found yet.'],
    ['invited', '', 'LinkedIn showed 1 person, who is not new.'],
    ['invited waiting', '', 'LinkedIn showed 2 people, none of them new.'],
    ['one two', '', 'LinkedIn showed 2 people, all of them new.'],
  ]) {
    const { json } = await api('POST', '/api/automation/fetch', { company, role });
    assert.equal((await app.events(json.jobId)).at(-1).data.message, message);
  }
});

test('a fetch that fails or is stopped reports it and frees the lock', async () => {
  const { api } = await startApp({
    search: async ({ company }, { signal }) => {
      if (company === 'Broken') throw new Error('Search page did not load');
      await new Promise((_resolve, reject) => {
        const stop = () => reject(Object.assign(new Error('Stopped'), { name: 'AbortError' }));
        if (signal.aborted) stop();
        signal.addEventListener('abort', stop, { once: true });
      });
    },
  });
  const broken = await api('POST', '/api/automation/fetch', { company: 'Broken' });
  const failed = (await app.events(broken.json.jobId)).at(-1).data;
  assert.deepEqual([failed.type, failed.status, failed.message], ['fetch', 'failed', 'Search page did not load']);

  const slow = await api('POST', '/api/automation/fetch', { company: 'Slow' });
  assert.equal(slow.status, 202);
  await api('POST', `/api/automation/abort/${slow.json.jobId}`);
  const events = await app.events(slow.json.jobId);
  assert.equal(events.at(-1).data.status, 'aborted');
  assert.equal(
    events.some((e) => e.event === 'fetch_complete'),
    false
  );
  assert.equal((await api('GET', '/api/health')).json.activeJob, null);
});
