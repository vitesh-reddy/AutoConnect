/** `POST /api/automation/send`: who is invited, what is stored and how a run ends. */
import { clearTestDb, startTestDb, stopTestDb } from '../../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Profile } from '../../models/Profile.js';
import { Run } from '../../models/Run.js';
import { gate, startAppWith, startJob } from '../../test-helpers/app.js';
import { person, seed, url } from '../../test-helpers/people.js';

const statusOf = async (slug) => (await Profile.findOne({ profileUrl: url(slug) }).lean())?.status ?? null;

let app;

test.before(startTestDb);
test.beforeEach(clearTestDb);
test.afterEach(async () => {
  test.mock.restoreAll();
  await app?.stop();
  app = null;
});
test.after(stopTestDb);

/** `batch` stands in for visiting the profiles. `app.send` runs a send to its end. */
async function startApp(options) {
  app = await startAppWith(options);
  app.send = async (body) => {
    const started = await startJob(app, 'send', body);
    const events = await app.events(started.jobId);
    return { ...started, events, done: events.at(-1).data, run: await Run.findById(started.runId).lean() };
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
