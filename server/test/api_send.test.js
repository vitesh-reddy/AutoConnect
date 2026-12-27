/** `/fetch`, `/send` and the job stream over real HTTP, with only the Playwright calls faked. */
import { startTestDb, clearTestDb, stopTestDb } from '../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import mongoose from 'mongoose';
import { createApp } from '../index.js';
import { JobManager } from '../services/jobManager.js';
import { Profile } from '../models/Profile.js';
import { Run } from '../models/Run.js';

const url = (slug) => `https://www.linkedin.com/in/${slug}`;
const person = (slug, extra = {}) => ({ profileUrl: url(slug), name: `Test ${slug}`, company: 'TestCo', ...extra });
const seed = (slug, status, extra = {}) => Profile.create({ ...person(slug), status, ...extra });
const statusOf = async (slug) => (await Profile.findOne({ profileUrl: url(slug) }).lean())?.status ?? null;

let app;

/** Starts the real app on a random port. `batch` / `search` stand in for the Playwright loops. */
async function startApp({
  batch,
  search,
  openBrowser = async () => ({ page: {} }),
  closeBrowser = async () => {},
} = {}) {
  const calls = { batches: [], opened: 0, closed: 0 };
  const jobs = new JobManager();
  const automation = {
    getBrowserStatus: () => ({ ready: true, executablePath: '/fake/chromium' }),
    getBrowserPage: async () => {
      calls.opened++;
      return openBrowser();
    },
    closeBrowser: async () => {
      calls.closed++;
      await closeBrowser();
    },
    runConnectBatch: async (page, args, ctx) => {
      calls.batches.push(args);
      return batch(args, ctx);
    },
    runSearchFetch: async (page, params, ctx) => search(params, ctx),
  };
  const server = http.createServer(createApp({ jobs, automation }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  app = {
    calls,
    jobs,
    async api(method, pathname, body) {
      const res = await fetch(`${base}${pathname}`, {
        method,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, json: await res.json() };
    },
    /** Reads the job's event stream until `until` arrives, then disconnects. */
    async events(jobId, until = 'job_done') {
      const controller = new AbortController();
      const res = await fetch(`${base}/api/automation/stream/${jobId}`, { signal: controller.signal });
      const events = [];
      let buffer = '';
      const decoder = new TextDecoder();
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop();
        for (const part of parts) {
          const match = part.match(/^event: (\w+)\ndata: (.*)$/);
          if (match) events.push({ event: match[1], data: JSON.parse(match[2]) });
        }
        if (events.some((e) => e.event === until)) break;
      }
      controller.abort();
      return events;
    },
    async send(body) {
      const started = await this.api('POST', '/api/automation/send', body);
      assert.equal(started.status, 202, JSON.stringify(started.json));
      const events = await this.events(started.json.jobId);
      return { ...started.json, events, done: events.at(-1).data, run: await Run.findById(started.json.runId).lean() };
    },
    async stop() {
      await jobs.abortActiveJob();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return app;
}

/** Same contract as the real runConnectBatch: outcomes by slug, `sent` unless listed. */
function fakeBatch(outcomes = {}, { stopAfter = Infinity, stopWith } = {}) {
  return async ({ profiles }, { signal, emit, onProfileComplete }) => {
    let sentCount = 0;
    let failedCount = 0;
    for (const [i, profile] of profiles.entries()) {
      if (signal?.aborted) return { status: 'aborted', abortReason: 'Stopped by user', sentCount, failedCount };
      if (i === stopAfter) return { sentCount, failedCount, ...stopWith };
      const progress = { index: i + 1, total: profiles.length, profileUrl: profile.profileUrl, name: profile.name };
      emit('send_progress', { ...progress, state: 'visiting', errorReason: null, sentCount, failedCount });
      const outcome = outcomes[profile.profileUrl.split('/in/')[1]] ?? { state: 'sent' };
      if (outcome.state === 'sent') sentCount++;
      if (outcome.state === 'failed') failedCount++;
      await onProfileComplete({ profile, errorReason: null, ...outcome });
      emit('send_progress', {
        ...progress,
        state: outcome.state,
        errorReason: outcome.errorReason ?? null,
        sentCount,
        failedCount,
      });
    }
    return { status: 'completed', abortReason: null, sentCount, failedCount };
  };
}

/** Holds a fake run open until `release()`, or until the job is stopped so a failed test cannot hang. */
function gate() {
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  const wait = (signal) =>
    Promise.race([released, new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))]);
  return { release, wait };
}

test.before(startTestDb);
test.beforeEach(clearTestDb);
test.afterEach(async () => {
  test.mock.restoreAll();
  await app?.stop();
  app = null;
});
test.after(stopTestDb);

test('a send run stores every outcome, its counts and the review decisions', async () => {
  const { api, calls } = await startApp({
    batch: fakeBatch({
      bad: { state: 'failed', errorReason: 'Connect button unavailable' },
      pending: { state: 'already_pending', errorReason: 'Already pending on LinkedIn' },
      friend: { state: 'already_connected' },
    }),
  });
  await api('PUT', '/api/settings', { minDelaySec: 6, maxDelaySec: 9 });

  const { done, run, runId } = await app.send({
    selectedProfiles: ['good', 'bad', 'pending', 'friend'].map((s) => person(s)),
    laterProfiles: [person('wait')],
    skippedProfiles: [person('nope', { skipNote: 'Wrong city' })],
    searchContext: { company: 'TestCo', maxFetch: 20 },
    fetchedCount: 6,
  });

  assert.equal(done.status, 'completed');
  assert.equal(done.runId, runId);
  assert.deepEqual(done.summary, { sentCount: 1, failedCount: 1, laterCount: 1, skippedCount: 1, targetCount: 4 });
  assert.equal(run.status, 'completed');
  assert.ok(run.completedAt);
  assert.deepEqual(
    [run.fetchedCount, run.targetCount, run.sentCount, run.failedCount, run.laterCount, run.skippedCount],
    [6, 4, 1, 1, 1, 1]
  );
  assert.equal(run.searchParams.maxFetch, 20);

  const bySlug = Object.fromEntries((await Profile.find().lean()).map((p) => [p.profileUrl.split('/in/')[1], p]));
  assert.equal(bySlug.good.status, 'sent');
  assert.ok(bySlug.good.sentAt);
  assert.equal(bySlug.bad.status, 'failed');
  assert.equal(bySlug.bad.errorReason, 'Connect button unavailable');
  assert.equal(bySlug.pending.status, 'sent');
  assert.equal(bySlug.pending.sentAt, null, 'an old pending invite must not count towards the last 24 hours');
  assert.equal(bySlug.friend.status, 'accepted');
  assert.ok(bySlug.friend.acceptedAt);
  assert.equal(bySlug.wait.status, 'later');
  assert.equal(bySlug.nope.skipNote, 'Wrong city');

  assert.equal((await api('GET', '/api/automation/daily-count')).json.sentLast24h, 1);
  assert.deepEqual([calls.batches[0].minDelaySec, calls.batches[0].maxDelaySec], [6, 9]);
  assert.equal(calls.closed, 1, 'the browser closes after a completed run');
});

test('a profile listed twice, or also listed as later, is invited once', async () => {
  const { calls } = await startApp({ batch: fakeBatch() });
  const { done } = await app.send({
    selectedProfiles: [person('twin'), person('x', { profileUrl: 'http://in.linkedin.com/in/TWIN/?trk=abc' })],
    laterProfiles: [person('twin')],
  });
  assert.deepEqual(
    calls.batches[0].profiles.map((p) => p.profileUrl),
    [url('twin')]
  );
  assert.equal(done.summary.targetCount, 1);
  assert.equal(await statusOf('twin'), 'sent');
});

test('people already invited or connected are not invited again', async () => {
  const sentAt = new Date(Date.now() - 48 * 60 * 60 * 1000);
  await seed('invited', 'sent', { sentAt });
  await seed('connected', 'accepted', { acceptedAt: sentAt });
  const { api, calls } = await startApp({ batch: fakeBatch({ invited: { state: 'failed', errorReason: 'Timeout' } }) });

  const { done, run, alreadySentCount } = await app.send({
    selectedProfiles: ['invited', 'connected', 'new'].map((s) => person(s)),
  });
  assert.equal(alreadySentCount, 2);
  assert.deepEqual(
    calls.batches[0].profiles.map((p) => p.profileUrl),
    [url('new')]
  );
  assert.equal(done.summary.targetCount, 1);
  assert.equal(run.targetCount, 1);
  assert.equal(await statusOf('invited'), 'sent');
  const connected = await Profile.findOne({ profileUrl: url('connected') }).lean();
  assert.equal(connected.status, 'accepted');
  assert.deepEqual(connected.acceptedAt, sentAt, 'the original acceptance date is kept');

  const none = await api('POST', '/api/automation/send', {
    selectedProfiles: [person('invited'), person('connected')],
  });
  assert.equal(none.status, 400);
  assert.equal(none.json.code, 'ALREADY_SENT');
  assert.equal(await Run.countDocuments(), 1);
});

test('later and skipped rows from an old Review tab never replace an invitation', async () => {
  await seed('invited', 'sent', { sentAt: new Date() });
  await seed('connected', 'accepted', { acceptedAt: new Date() });
  const { api } = await startApp({ batch: fakeBatch() });

  const { done, run } = await app.send({
    selectedProfiles: [person('new')],
    laterProfiles: [person('invited'), person('l1')],
    skippedProfiles: [person('connected'), person('s1')],
  });
  assert.equal(await statusOf('invited'), 'sent');
  assert.equal(await statusOf('connected'), 'accepted');
  assert.deepEqual([done.summary.laterCount, done.summary.skippedCount], [1, 1], 'only rows really saved are counted');
  assert.deepEqual([run.laterCount, run.skippedCount], [1, 1]);
  assert.equal((await api('GET', '/api/automation/daily-count')).json.sentLast24h, 2);
});

test('a send without a search keeps the search each person was found with', async () => {
  const found = { company: 'Acme', location: 'Pune', queryPreview: '"Acme" AND "Pune"' };
  for (const slug of ['sent', 'failed', 'later', 'skipped']) await seed(slug, 'later', { searchContext: found });
  await startApp({ batch: fakeBatch({ failed: { state: 'failed', errorReason: 'Connect button unavailable' } }) });

  // History sends a mixed selection with no search, because its rows come from different ones.
  await app.send({
    selectedProfiles: ['sent', 'failed', 'brand-new'].map((s) => person(s)),
    laterProfiles: [person('later')],
    skippedProfiles: [person('skipped')],
    searchContext: {},
  });

  for (const slug of ['sent', 'failed', 'later', 'skipped']) {
    const { status, searchContext } = await Profile.findOne({ profileUrl: url(slug) }).lean();
    assert.equal(status, slug);
    assert.equal(searchContext.queryPreview, found.queryPreview, slug);
    assert.equal(searchContext.company, 'Acme', slug);
  }
  const added = await Profile.findOne({ profileUrl: url('brand-new') }).lean();
  assert.equal(added.searchContext.queryPreview, '', 'a new row still gets the empty default');
});

test('a send with a search stores that search on everyone in it', async () => {
  await seed('old', 'later', { searchContext: { company: 'Acme', queryPreview: '"Acme"' } });
  await startApp({ batch: fakeBatch() });

  await app.send({
    selectedProfiles: [person('old')],
    laterProfiles: [person('wait')],
    skippedProfiles: [person('no')],
    searchContext: { role: 'Designer' },
  });

  for (const slug of ['old', 'wait', 'no']) {
    const { searchContext } = await Profile.findOne({ profileUrl: url(slug) }).lean();
    assert.equal(searchContext.queryPreview, '"Designer"', slug);
    assert.equal(searchContext.company, '', slug);
  }
});

test('a late failure never replaces an invitation recorded from another device', async () => {
  await startApp({
    batch: async (args, ctx) => {
      await seed('shared', 'sent', { sentAt: new Date() });
      return fakeBatch({ shared: { state: 'failed', errorReason: 'Timeout' } })(args, ctx);
    },
  });
  await app.send({ selectedProfiles: [person('shared')] });
  assert.equal(await statusOf('shared'), 'sent');
});

test('an invitation that may have gone out keeps its day, and counts once a retry finds it', async () => {
  const outcomes = {
    asha: { state: 'failed', errorReason: 'It may have gone out', mayBeSent: true },
    ben: { state: 'failed', errorReason: 'Timeout' },
  };
  const { api } = await startApp({ batch: fakeBatch(outcomes) });
  const read = async (slug) => {
    const { status, sentAt } = await Profile.findOne({ profileUrl: url(slug) }).lean();
    return { status, sentAt };
  };
  const sentToday = async () => (await api('GET', '/api/automation/daily-count')).json.sentLast24h;

  const { done } = await app.send({ selectedProfiles: [person('asha'), person('ben')] });
  assert.deepEqual([done.summary.sentCount, done.summary.failedCount], [0, 2]);
  const { status, sentAt } = await read('asha');
  assert.equal(status, 'failed');
  assert.ok(Date.now() - sentAt < 60_000);
  assert.deepEqual(await read('ben'), { status: 'failed', sentAt: null });
  assert.equal(await sentToday(), 0);

  outcomes.asha = { state: 'already_pending' };
  await app.send({ selectedProfiles: [person('asha')] });
  assert.deepEqual(await read('asha'), { status: 'sent', sentAt });
  assert.equal(await sentToday(), 1);
});

test('a run that breaks midway still reports the invitations that went out', async () => {
  const { calls } = await startApp({
    batch: async (args, ctx) => {
      await fakeBatch({ p3: { state: 'failed' } })({ profiles: args.profiles.slice(0, 3) }, ctx);
      throw new Error('Browser crashed');
    },
  });
  const { done, run } = await app.send({ selectedProfiles: ['p1', 'p2', 'p3', 'p4'].map((s) => person(s)) });

  assert.equal(done.status, 'failed');
  assert.equal(done.message, 'Browser crashed');
  assert.deepEqual([done.summary.sentCount, done.summary.failedCount], [2, 1]);
  assert.deepEqual([run.status, run.abortReason, run.sentCount, run.failedCount], ['failed', 'Browser crashed', 2, 1]);
  assert.equal(await statusOf('p4'), null, 'a profile that was never tried must stay untouched');
  assert.equal(calls.closed, 0);
});

test('an invitation that went out is counted even if saving it fails', async () => {
  await startApp({ batch: fakeBatch() });
  const realUpdate = Profile.updateOne.bind(Profile);
  test.mock.method(Profile, 'updateOne', (filter, ...rest) => {
    if (filter.profileUrl === url('p2')) throw new Error('Database write failed');
    return realUpdate(filter, ...rest);
  });
  const { done, run } = await app.send({ selectedProfiles: [person('p1'), person('p2'), person('p3')] });
  assert.equal(done.status, 'failed');
  assert.equal(done.summary.sentCount, 2);
  assert.equal(run.sentCount, 2);
  assert.equal(run.status, 'failed');
});

for (const [status, abortReason] of [
  ['aborted', 'Browser window was closed'],
  ['failed', 'Browser window was closed'],
  ['rate_limited', 'Weekly invitation limit reached'],
]) {
  test(`a run that ends early as "${status}" leaves the untried profiles alone`, async () => {
    await seed('p2', 'later');
    const { calls } = await startApp({ batch: fakeBatch({}, { stopAfter: 1, stopWith: { status, abortReason } }) });
    const { done, run } = await app.send({ selectedProfiles: ['p1', 'p2', 'p3'].map((s) => person(s)) });

    assert.equal(done.status, status);
    assert.equal(done.message, abortReason);
    assert.deepEqual([done.summary.sentCount, done.summary.failedCount], [1, 0]);
    assert.deepEqual([run.status, run.abortReason, run.sentCount, run.failedCount], [status, abortReason, 1, 0]);
    assert.equal(await statusOf('p1'), 'sent');
    assert.equal(await statusOf('p2'), 'later');
    assert.equal(await statusOf('p3'), null);
    assert.equal(calls.closed, 0);
  });
}

test('stopping a run keeps what was sent and records it as stopped', async () => {
  await startApp({
    batch: async (args, { signal, ...ctx }) => {
      const result = await fakeBatch()({ profiles: args.profiles.slice(0, 1) }, ctx);
      if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      return { ...result, status: 'aborted', abortReason: 'Stopped by user' };
    },
  });
  const started = await app.api('POST', '/api/automation/send', { selectedProfiles: [person('p1'), person('p2')] });
  await app.events(started.json.jobId, 'send_progress');
  assert.equal((await app.api('POST', `/api/automation/abort/${started.json.jobId}`)).status, 200);

  const done = (await app.events(started.json.jobId)).at(-1).data;
  assert.equal(done.status, 'aborted');
  const run = await Run.findById(started.json.runId).lean();
  assert.deepEqual([run.status, run.sentCount], ['aborted', 1]);
  assert.equal(await statusOf('p2'), null);
});

test('stopping while the browser is still opening sends nothing', async () => {
  let release;
  const opening = new Promise((resolve) => {
    release = resolve;
  });
  await startApp({
    batch: fakeBatch(),
    openBrowser: async () => {
      await opening;
      return { page: {} };
    },
  });
  const started = await app.api('POST', '/api/automation/send', { selectedProfiles: [person('p1')] });
  await app.api('POST', `/api/automation/abort/${started.json.jobId}`);
  release();
  const done = (await app.events(started.json.jobId)).at(-1).data;
  assert.equal(done.status, 'aborted');
  assert.equal(await statusOf('p1'), null);
  assert.equal((await Run.findById(started.json.runId).lean()).status, 'aborted');
});

test('a browser that cannot open ends the run as failed and frees the lock', async () => {
  await startApp({
    batch: fakeBatch(),
    openBrowser: async () => {
      throw new Error('Profile folder is in use');
    },
  });
  const { done, run } = await app.send({ selectedProfiles: [person('p1')] });
  assert.equal(done.status, 'failed');
  assert.equal(done.message, 'Profile folder is in use');
  assert.equal(run.status, 'failed');
  assert.equal((await app.api('GET', '/api/health')).json.activeJob, null);
});

test('two sends at the same moment start one run and save one set of decisions', async () => {
  const hold = gate();
  const { api, calls } = await startApp({
    batch: async (args, ctx) => {
      await hold.wait(ctx.signal);
      return fakeBatch()(args, ctx);
    },
  });
  const results = await Promise.all(
    ['a', 'b'].map((tab) =>
      api('POST', '/api/automation/send', {
        selectedProfiles: [person(`send-${tab}`)],
        laterProfiles: [person(`later-${tab}`)],
      })
    )
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [202, 409]);
  assert.equal(results.find((r) => r.status === 409).json.code, 'JOB_CONFLICT');
  assert.equal(await Run.countDocuments(), 1);
  assert.equal(await Profile.countDocuments({ status: 'later' }), 1, 'the refused send must not save anything');

  hold.release();
  await app.events(results.find((r) => r.status === 202).json.jobId);
  assert.equal(calls.batches.length, 1);
});

test('a send that cannot be prepared answers with an error and frees the lock', async () => {
  const { api, calls } = await startApp({ batch: fakeBatch() });
  const failing = test.mock.method(Run, 'create', async () => {
    throw new Error('Database write failed');
  });
  assert.equal((await api('POST', '/api/automation/send', { selectedProfiles: [person('p1')] })).status, 500);
  assert.equal((await api('GET', '/api/health')).json.activeJob, null);
  assert.equal(calls.opened, 0);

  failing.mock.restore();
  const { done } = await app.send({ selectedProfiles: [person('p1')] });
  assert.equal(done.status, 'completed');
});

test('unusable entries in a send are ignored instead of crashing the request', async () => {
  const { api } = await startApp({ batch: fakeBatch() });
  for (const selectedProfiles of [[null], ['text'], [42], [{}]]) {
    const res = await api('POST', '/api/automation/send', { selectedProfiles });
    assert.equal(res.status, 400, JSON.stringify(selectedProfiles));
    assert.equal(res.json.code, 'INVALID_SELECTION');
  }
  const { done } = await app.send({
    selectedProfiles: [null, person('ok')],
    laterProfiles: [null, person('l1')],
    skippedProfiles: null,
    searchContext: null,
  });
  assert.deepEqual([done.summary.targetCount, done.summary.laterCount, done.summary.skippedCount], [1, 1, 0]);
});

test('a client that reconnects during a long run still gets every result', async () => {
  const slugs = Array.from({ length: 100 }, (_, i) => `p${i + 1}`);
  const { api } = await startApp({
    batch: async ({ profiles }, ctx) => {
      const emit = (event, data) => {
        ctx.emit(event, data);
        if (event === 'send_progress' && data.state !== 'visiting') {
          for (let s = 30; s > 0; s--)
            ctx.emit('delay_tick', { remainingSec: s, totalDelaySec: 30, nextProfileName: 'next' });
        }
      };
      return fakeBatch()({ profiles }, { ...ctx, emit });
    },
  });
  const started = await api('POST', '/api/automation/send', { selectedProfiles: slugs.map((s) => person(s)) });
  await app.events(started.json.jobId);

  const replay = await app.events(started.json.jobId);
  const settled = replay.filter((e) => e.event === 'send_progress' && e.data.state === 'sent').map((e) => e.data.index);
  assert.deepEqual(
    settled,
    slugs.map((_, i) => i + 1)
  );
  assert.equal(replay.at(-1).event, 'job_done');
});

test('a disconnected client is dropped from the stream', async () => {
  const hold = gate();
  const { api, jobs } = await startApp({
    batch: async (args, ctx) => {
      ctx.emit('send_progress', { index: 1, total: 1, state: 'visiting' });
      await hold.wait(ctx.signal);
      return fakeBatch()(args, ctx);
    },
  });
  const { json } = await api('POST', '/api/automation/send', { selectedProfiles: [person('p1')] });
  await app.events(json.jobId, 'send_progress');
  const { subscribers } = jobs.jobs.get(json.jobId);
  for (let i = 0; i < 100 && subscribers.size > 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(subscribers.size, 0);
  hold.release();
  await app.events(json.jobId);
});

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

// Keep this one last: it takes the database away.
test('without a database neither a search nor a send starts', async () => {
  const { api, calls } = await startApp();
  await mongoose.disconnect();
  for (const [path, body] of [
    ['fetch', { company: 'TestCo' }],
    ['send', { selectedProfiles: [person('asha')] }],
  ]) {
    const { status, json } = await api('POST', `/api/automation/${path}`, body);
    assert.deepEqual([status, json.code, calls.opened], [503, 'DB_DISCONNECTED', 0], path);
  }
});
