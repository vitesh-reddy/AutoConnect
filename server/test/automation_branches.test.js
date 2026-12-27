import '../test-helpers/testEnv.js';
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { launchFixtureBrowser } from '../test-helpers/browser.js';
import { findFirstVisible } from '../automation/page.js';
import { isAuthGateUrl, detectCheckpoint, ensureAuthenticated } from '../automation/checkpoint.js';
import { interruptibleDelay, randomIntInclusive } from '../automation/delay.js';
import { extractCompanyFromCard } from '../automation/search/searchCards.js';
import { buildSearchQuery } from '../automation/search/searchQuery.js';
import { classifyInviteModal } from '../automation/connect/inviteDialog.js';
import { JobManager } from '../services/jobManager.js';
import { deduplicateProfiles } from '../services/deduplicate.js';
import { Profile } from '../models/Profile.js';

describe('page checks', () => {
  let fx;
  before(async () => {
    fx = await launchFixtureBrowser({
      '/login': '<main>Sign in</main>',
      '/checkpoint/challenge/9': '<main>Verify it is you</main>',
      '/feed/': '<main>Feed</main>',
      '/hidden-captcha': '<iframe src="/captcha/frame" hidden></iframe>',
      '/captcha-page': '<iframe src="/captcha/frame"></iframe>',
      '/captcha/frame': '<p>Pick the traffic lights</p>',
      '/buttons': '<button class="hidden" hidden>no</button><button class="match">found</button>',
    });
  });
  after(() => fx.close());
  const open = (path) => fx.page.goto(`https://www.linkedin.com${path}`);

  test('selectors.findFirstVisible handles fallback order, broken selectors, and miss timeout', async () => {
    await open('/buttons');
    const found = await findFirstVisible(fx.page, ['button:nope(', '.missing', '.hidden', '.match'], 100);
    assert.equal(await found?.innerText(), 'found');
    assert.equal(await findFirstVisible(fx.page, ['button:nope(', '.hidden'], 50), null);
  });

  test('isAuthGateUrl recognises every login and checkpoint address', () => {
    for (const path of ['/login', '/uas/login?foo=1', '/checkpoint/challenge/1', '/authwall', '/challenge/x']) {
      assert.equal(isAuthGateUrl(`https://www.linkedin.com${path}`), true, path);
    }
    assert.equal(isAuthGateUrl('https://www.linkedin.com/feed/'), false);
    assert.equal(isAuthGateUrl('not-a-url'), false);
  });

  test('login walls, checkpoints and visible captchas are detected, hidden captchas are not', async () => {
    for (const [path, reason] of [
      ['/login', 'login_required'],
      ['/checkpoint/challenge/9', 'checkpoint_or_captcha'],
      ['/captcha-page', 'captcha_frame'],
      ['/hidden-captcha', undefined],
      ['/feed/', undefined],
    ]) {
      await open(path);
      assert.equal((await detectCheckpoint(fx.page))?.reason, reason, path);
    }
  });

  test('ensureAuthenticated keeps asking until the checkpoint is really gone', async () => {
    await open('/checkpoint/challenge/9');
    let attempts = 0;
    const paused = await ensureAuthenticated(fx.page, {
      signal: new AbortController().signal,
      requestManualAttention: async () => {
        attempts++;
        if (attempts === 2) await open('/feed/');
      },
      waitScale: 0.05,
    });
    assert.equal(attempts, 2);
    assert.equal(paused, true);
  });

  test('ensureAuthenticated stops at once when the run was already stopped', async () => {
    await open('/login');
    await assert.rejects(
      () => ensureAuthenticated(fx.page, { signal: AbortSignal.abort(), requestManualAttention: async () => {} }),
      { name: 'AbortError' }
    );
  });
});

test('delay helpers cover zero, pre-aborted, full ticks, and randomIntInclusive bounds', async () => {
  assert.equal(randomIntInclusive(5, 5), 5);
  const val = randomIntInclusive(10, 2); // swapped args
  assert.ok(val >= 2 && val <= 10);

  await interruptibleDelay(0, new AbortController().signal);

  const pre = new AbortController();
  pre.abort();
  await assert.rejects(() => interruptibleDelay(3, pre.signal), { name: 'AbortError' });

  const ticks = [];
  await interruptibleDelay(1, new AbortController().signal, (rem, total) => ticks.push([rem, total]));
  assert.deepEqual(ticks, [[1, 1]]);
});

test('search helpers cover aliases, quotes, between-field AND/OR, and card company extraction', () => {
  const geoAlias = buildSearchQuery({
    company: 'Google',
    location: 'Bangalore',
    role: 'SDE',
    mode: 'AND',
  });
  assert.deepEqual(geoAlias.geoUrns, ['100811329', '105214831']);
  assert.deepEqual(geoAlias.companyIds, ['1441']);
  assert.equal(geoAlias.keywords, '"SDE"');

  const quotedRole = buildSearchQuery({
    company: 'FooCorp',
    location: 'Austin',
    role: 'Staff "Eng"',
    mode: 'AND',
  });
  assert.equal(quotedRole.keywords, '"FooCorp" AND "Austin" AND "Staff Eng"');

  const singleOr = buildSearchQuery({ company: 'Stripe', mode: 'OR' });
  assert.equal(singleOr.keywords, '"Stripe"');

  assert.equal(extractCompanyFromCard('SWE', 'Past: Engineer at Meta'), '');
  assert.equal(extractCompanyFromCard('SWE', 'Summary: loves Google'), '');
  assert.equal(extractCompanyFromCard('Senior Dev at Acme Corp', ''), 'Acme Corp');
  assert.equal(extractCompanyFromCard('Ex-Meta | Lead @ Stripe', ''), 'Stripe');
});

test('JobManager covers error handling, 404/409 guards, SSE replay, and close cleanup', async () => {
  const manager = new JobManager();

  assert.throws(
    () => manager.resumeJob('nope'),
    (e) => e.status === 404
  );
  assert.throws(
    () => manager.abortJob('nope'),
    (e) => e.status === 404
  );

  const { jobId } = manager.startJob({
    type: 'fetch',
    runner: async ({ emit }) => {
      for (let i = 0; i < 260; i++) emit('fetch_progress', { i });
      throw new Error('boom');
    },
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(manager.getActiveJobSummary(), null);

  // Replay buffer caps at 250 events and ends with job_done failed
  const written = [];
  let closeCb;
  const mockReq = {
    on: (evt, cb) => {
      if (evt === 'close') closeCb = cb;
    },
  };
  const mockRes = {
    setHeader() {},
    flushHeaders() {},
    write(chunk) {
      written.push(chunk);
    },
  };
  manager.subscribe(jobId, mockReq, mockRes);
  assert.equal(written.length, 250);
  assert.ok(written[written.length - 1].includes('event: job_done'));
  assert.ok(written[written.length - 1].includes('"status":"failed"'));
  closeCb();

  // Missing job returns 404 JSON
  let statusCode = 200;
  let body;
  manager.subscribe('missing', mockReq, {
    status(c) {
      statusCode = c;
      return this;
    },
    json(b) {
      body = b;
      return this;
    },
  });
  assert.equal(statusCode, 404);
  assert.equal(body.code, 'JOB_NOT_FOUND');

  // Resuming non-paused running job returns 409
  const active = manager.startJob({
    type: 'fetch',
    runner: async ({ signal }) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    },
  });
  assert.throws(
    () => manager.resumeJob(active.jobId),
    (e) => e.status === 409 && e.code === 'JOB_NOT_PAUSED'
  );
  assert.equal(manager.abortJob(active.jobId).status, 'aborting');
  await manager.abortActiveJob();
  assert.equal(manager.abortJob(active.jobId).status, 'idle');
});

test('deduplicateProfiles splits unseen, sent, accepted, later, skipped, failed, and filters invalid/dups', async () => {
  const originalFind = Profile.find;
  Profile.find = () => ({
    lean: async () => [
      { profileUrl: 'https://www.linkedin.com/in/sent-user', status: 'sent' },
      { profileUrl: 'https://www.linkedin.com/in/acc-user', status: 'accepted' },
      {
        _id: 'later1',
        profileUrl: 'https://www.linkedin.com/in/later-user',
        status: 'later',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        _id: 'skip1',
        profileUrl: 'https://www.linkedin.com/in/skip-user',
        status: 'skipped',
        skipNote: 'Recruiter',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        profileUrl: 'https://www.linkedin.com/in/fail-user',
        status: 'failed',
        errorReason: 'Email verification required',
      },
    ],
  });

  try {
    const empty = await deduplicateProfiles([]);
    assert.deepEqual(empty, {
      freshProfiles: [],
      previouslyLater: [],
      previouslySkipped: [],
      alreadySentCount: 0,
      totalScraped: 0,
    });

    const res = await deduplicateProfiles([
      { profileUrl: 'https://www.linkedin.com/company/google', name: 'Bad URL' },
      { profileUrl: 'https://in.linkedin.com/in/Fresh-User/', name: 'Fresh' },
      { profileUrl: '/in/fresh-user/', name: 'Fresh Dup' },
      { profileUrl: '/in/sent-user', name: 'Sent' },
      { profileUrl: '/in/acc-user', name: 'Acc' },
      { profileUrl: '/in/later-user', name: 'Later' },
      { profileUrl: '/in/skip-user', name: 'Skip' },
      { profileUrl: '/in/fail-user', name: 'Fail' },
    ]);

    assert.equal(res.totalScraped, 6);
    assert.equal(res.alreadySentCount, 2);
    assert.equal(res.previouslyLater.length, 1);
    assert.equal(res.previouslyLater[0].profileUrl, 'https://www.linkedin.com/in/later-user');
    assert.equal(res.previouslySkipped.length, 1);
    assert.equal(res.previouslySkipped[0].skipNote, 'Recruiter');
    assert.equal(res.freshProfiles.length, 2);
    assert.equal(res.freshProfiles[0].profileUrl, 'https://www.linkedin.com/in/fresh-user');
    assert.equal(res.freshProfiles[1].previousError, 'Email verification required');
  } finally {
    Profile.find = originalFind;
  }
});

test('classifyInviteModal covers unknown fallback', () => {
  assert.deepEqual(
    classifyInviteModal({ hasSendWithoutNote: false, hasSend: false, hasEmailInput: false, bodyText: 'weird dialog' }),
    { action: 'unknown', errorReason: 'Send without a note button unavailable' }
  );
});
