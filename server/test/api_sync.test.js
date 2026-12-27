/**
 * `POST /api/automation/sync` over real HTTP and a real database (REQ-F21). The first half uses the
 * real reader against local fixture pages, the second half a scripted one. Everyone is invented.
 * Rule numbers in the test names are the numbered rules of REQ-F21.
 */
import { startTestDb, clearTestDb, stopTestDb } from '../test-helpers/db.js';
import fs from 'node:fs';
import http from 'node:http';
import test, { after, afterEach, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { launchFixtureBrowser } from '../test-helpers/browser.js';
import { runConnectionSync } from '../automation/sync/sync.js';
import { env } from '../config/env.js';
import { createApp } from '../app.js';
import { Profile } from '../models/Profile.js';
import { Settings } from '../models/Settings.js';
import { JobManager } from '../services/jobManager.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS);
const url = (slug) => `https://www.linkedin.com/in/${slug}`;
const nameOf = (slug) =>
  slug
    .split('-')
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ');
const seed = (slug, status = 'sent', extra = {}) =>
  Profile.create({
    profileUrl: url(slug),
    name: nameOf(slug),
    status,
    sentAt: status === 'sent' ? daysAgo(5) : null,
    ...extra,
  });
const stored = (slug) => Profile.findOne({ profileUrl: url(slug) }).lean();
const only = (events, name) => events.filter((e) => e.event === name).map((e) => e.data);
const states = (events) => only(events, 'sync_result').map((r) => [r.profileUrl.split('/in/')[1], r.state]);

let app;

/** Starts the real app on a random port. `read` stands in for the whole Playwright reader. */
async function startApp({
  read,
  openBrowser = async () => ({ page: {} }),
  closeBrowser = async () => {},
  ready = true,
  search,
  batch,
} = {}) {
  const calls = { opened: 0, closed: 0, reads: 0 };
  const jobs = new JobManager();
  const automation = {
    getBrowserStatus: () => ({ ready, executablePath: '/fake/chromium' }),
    getBrowserPage: async () => {
      calls.opened++;
      return openBrowser();
    },
    closeBrowser: async () => {
      calls.closed++;
      await closeBrowser();
    },
    runConnectionSync: (page, params, ctx) => {
      calls.reads++;
      return read ? read(params, ctx) : runConnectionSync(page, params, { ...ctx, waitScale: 0.004 });
    },
    runSearchFetch: async (page, params, ctx) => search(params, ctx),
    runConnectBatch: async (page, args, ctx) => batch(args, ctx),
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
    async start() {
      const { status, json } = await this.api('POST', '/api/automation/sync');
      assert.equal(status, 202, JSON.stringify(json));
      assert.deepEqual(Object.keys(json), ['jobId']);
      return json.jobId;
    },
    async sync() {
      const events = await this.events(await this.start());
      return { events, done: events.at(-1).data };
    },
    async lastSync() {
      return (await this.api('GET', '/api/connections')).json.lastSync;
    },
    async stop() {
      await jobs.abortActiveJob();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return app;
}

/** Holds a scripted run open until `release()`, or until the job is stopped so a failed test cannot hang. */
function gate() {
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  const wait = (signal) =>
    Promise.race([released, new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))]);
  return { release, wait };
}

const list = (status, read) => ({ status, read });
/** What the real reader returns, with both lists read to the end unless told otherwise. */
const reading = (extra = {}) => ({
  invitations: list('complete', 13),
  connections: list('complete', 214),
  notPendingIds: [],
  uncheckedIds: [],
  stopReason: null,
  ...extra,
});
const bySlug = (candidates, slug) => candidates.find((c) => c.slug === slug);

before(startTestDb);
beforeEach(clearTestDb);
afterEach(async () => {
  test.mock.restoreAll();
  await app?.stop();
  app = null;
});
after(stopTestDb);

describe('with the real reader', () => {
  const SENT = '/mynetwork/invitation-manager/sent/';
  const CONNECTIONS = '/mynetwork/invite-connect/connections/';
  const html = (body) => `<!doctype html><title>LinkedIn</title><main>${body}</main>`;
  const row = (slug, controls) => `<li><a href="/in/${slug}/">${nameOf(slug)}</a><div>${controls}</div></li>`;
  const sentRow = (slug) =>
    row(slug, `<button aria-label="Withdraw invitation sent to ${nameOf(slug)}">Withdraw</button>`);
  const connRow = (slug, date) =>
    row(slug, `<p>Connected on ${date}</p><button aria-label="Message ${nameOf(slug)}">Message</button>`);
  const rows = (...items) => html(`<ul>${items.join('')}</ul>`);
  const NO_CONNECTIONS = html('<h2>You don’t have any connections yet</h2>');
  const LOGIN = '<script>location.replace("/login")</script>';

  let fx;
  before(async () => {
    fx = await launchFixtureBrowser();
  });
  after(() => fx.close());
  beforeEach(() => {
    for (const key of Object.keys(fx.pages)) delete fx.pages[key];
    fx.requests.length = 0;
    fx.pages['/login'] = html('Sign in');
  });
  const openBrowser = async () => ({ page: fx.page });

  test('a finished sync saves everyone it settled, reports them, and closes the browser', async () => {
    await seed('asha-verma', 'sent', { errorReason: 'Already pending on LinkedIn', inviteState: 'pending' });
    await seed('ben-okoro');
    await seed('carla-diaz', 'sent', { sentAt: null });
    await seed('dev-hale', 'sent', { inviteState: 'not_pending', inviteCheckedAt: daysAgo(3) });
    await seed('acoaab1234567890'); // An ID-style link never matches a list, so nothing can be said.
    await seed('secret-later', 'later');
    fx.pages[SENT] = rows(sentRow('secret-invitee'), sentRow('ben-okoro'));
    fx.pages[CONNECTIONS] = rows(
      connRow('secret-friend', 'December 2, 2025'),
      connRow('asha-verma', 'December 1, 2025')
    );

    const doneAtClose = [];
    const { api, calls, jobs } = await startApp({
      openBrowser,
      closeBrowser: async () => doneAtClose.push(jobs.activeJob?.events.some((e) => e.event === 'job_done')),
    });
    const { events, done } = await app.sync();

    const summary = {
      totalCount: 5,
      acceptedCount: 1,
      pendingCount: 1,
      notPendingCount: 2,
      uncheckedCount: 1,
      invitationsRead: 2,
      connectionsRead: 2,
      invitationsList: 'complete',
      connectionsList: 'complete',
    };
    assert.deepEqual(done, {
      type: 'sync',
      status: 'completed',
      summary,
      message:
        'Sync finished. 1 newly accepted, 1 still pending, 2 no longer pending. Read 2 connections and 2 sent invitations. ' +
        "1 person couldn't be checked, so nothing was changed for them.",
    });

    const accepted = await stored('asha-verma');
    assert.deepEqual(only(events, 'sync_result'), [
      {
        profileId: String((await stored('ben-okoro'))._id),
        profileUrl: url('ben-okoro'),
        name: 'Ben Okoro',
        state: 'pending',
        acceptedAt: null,
      },
      {
        profileId: String(accepted._id),
        profileUrl: url('asha-verma'),
        name: 'Asha Verma',
        state: 'accepted',
        acceptedAt: new Date(2025, 11, 1, 12).toISOString(),
      },
      {
        profileId: String((await stored('carla-diaz'))._id),
        profileUrl: url('carla-diaz'),
        name: 'Carla Diaz',
        state: 'not_pending',
        acceptedAt: null,
      },
    ]);
    assert.deepEqual(only(events, 'sync_progress').at(-1), { stage: 'connections', read: 2, settled: 2, total: 5 });

    assert.deepEqual(
      [accepted.status, accepted.acceptedAt, accepted.inviteState, accepted.errorReason],
      ['accepted', new Date(2025, 11, 1, 12), null, null]
    );
    const [ben, carla, dev, odd] = await Promise.all(
      ['ben-okoro', 'carla-diaz', 'dev-hale', 'acoaab1234567890'].map(stored)
    );
    assert.deepEqual(
      [ben, carla, dev, odd].map((p) => [p.status, p.inviteState]),
      [
        ['sent', 'pending'],
        ['sent', 'not_pending'],
        ['sent', 'not_pending'],
        ['sent', null],
      ]
    );
    for (const p of [accepted, ben, carla]) assert.ok(Date.now() - p.inviteCheckedAt < 60_000, p.name);
    assert.equal(odd.inviteCheckedAt, null);
    assert.ok(Date.now() - dev.inviteCheckedAt > DAY_MS, 'not seen, so not rewritten');

    assert.equal(calls.closed, 1);
    assert.deepEqual(doneAtClose, [false], 'closed before the client hears that the run is over');
    assert.deepEqual(Object.keys((await api('GET', '/api/settings')).json).length, 4);
    const { finishedAt, ...last } = await app.lastSync();
    assert.deepEqual(last, { status: 'completed', message: done.message, ...summary });
    assert.ok(Date.now() - new Date(finishedAt) < 60_000);

    // Rule 4: strangers on the two pages leave no trace.
    const saved = await Promise.all((await mongoose.connection.db.collections()).map((c) => c.find().toArray()));
    assert.doesNotMatch(JSON.stringify([events, saved]).replaceAll(/secret-later|Secret Later/g, ''), /secret/i);
    assert.doesNotMatch(fs.readFileSync(env.logFile, 'utf8'), /secret/i);
  });

  test('rule 11: someone whose name stands beside another link is left as they were', async () => {
    await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
    fx.pages[SENT] = rows(
      sentRow('secret-invitee'),
      sentRow('asha-verma').replace('/in/asha-verma/', '/in/secret-new-link/')
    );
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    await startApp({ openBrowser });
    const { done } = await app.sync();
    assert.deepEqual([done.summary.notPendingCount, done.summary.uncheckedCount], [1, 1]);
    assert.equal((await stored('asha-verma')).inviteState, null);
    assert.equal((await stored('ben-okoro')).inviteState, 'not_pending');
  });

  test('rule 8: the log says how many rows could not be read for each reason, and never whose', async () => {
    await seed('asha-verma');
    fs.rmSync(env.logFile, { force: true });
    fx.pages[SENT] = rows(
      sentRow('secret-invitee'),
      row('secret-odd', '<p>Hello</p>'),
      row('secret-odder', '<p>Hello</p>'),
      sentRow('secret-one').replace('to Secret One', 'to Secrets Two')
    ).replace('>Secret One<', '>Uno Secreto<');
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    await startApp({ openBrowser });
    await app.sync();
    const log = fs.readFileSync(env.logFile, 'utf8');
    assert.match(log, /"unclearInvitations":\{"noEvidence":2,"otherName":1\},"unclearConnections":\{\}/);
    assert.doesNotMatch(log, /secret|uno|asha/i);
  });

  test('rule 3: only the two list pages are opened', async () => {
    await seed('asha-verma');
    fx.pages[SENT] = rows(sentRow('secret-invitee'));
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    await startApp({ openBrowser });
    await app.sync();
    assert.deepEqual(
      fx.requests.map((r) => new URL(r).pathname),
      [SENT, CONNECTIONS]
    );
  });

  test('rule 20: Stop keeps what was found and never says "no longer pending"', async () => {
    await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
    fx.pages[SENT] = rows(sentRow('asha-verma'));
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    const { api, calls } = await startApp({ openBrowser });
    const jobId = await app.start();
    await app.events(jobId, 'sync_result');
    assert.equal((await api('POST', `/api/automation/abort/${jobId}`)).status, 200);

    const done = (await app.events(jobId)).at(-1).data;
    assert.deepEqual(
      [done.status, done.message],
      ['aborted', 'Sync stopped. Saved so far: 0 newly accepted, 1 still pending.']
    );
    assert.deepEqual([done.summary.pendingCount, done.summary.notPendingCount, done.summary.uncheckedCount], [1, 0, 1]);
    assert.equal((await stored('asha-verma')).inviteState, 'pending');
    assert.equal((await stored('ben-okoro')).inviteCheckedAt, null);
    const last = await app.lastSync();
    assert.deepEqual([last.status, last.message], ['aborted', done.message]);
    assert.equal(calls.closed, 0, 'the browser stays open, as after any stopped run');
  });

  test('REQ-F16: a login page pauses the sync until Resume', async () => {
    await seed('asha-verma');
    fx.pages[SENT] = LOGIN;
    const { api, jobs } = await startApp({ openBrowser });
    const jobId = await app.start();
    const pause = (await app.events(jobId, 'needs_attention')).at(-1).data;
    assert.equal(pause.reason, 'login_required');
    assert.deepEqual(jobs.getActiveJobSummary(), { jobId, type: 'sync', state: 'paused_for_attention' });

    fx.pages[SENT] = rows(sentRow('asha-verma'));
    await fx.page.goto('https://www.linkedin.com/feed/');
    assert.equal((await api('POST', `/api/automation/resume/${jobId}`)).status, 200);
    const done = (await app.events(jobId)).at(-1).data;
    assert.deepEqual([done.status, done.summary.pendingCount], ['completed', 1]);
  });

  test('REQ-F13: Stop during a login pause ends the sync', async () => {
    await seed('asha-verma');
    fx.pages[SENT] = LOGIN;
    const { api } = await startApp({ openBrowser });
    const jobId = await app.start();
    await app.events(jobId, 'needs_attention');
    await api('POST', `/api/automation/abort/${jobId}`);
    const done = (await app.events(jobId)).at(-1).data;
    assert.deepEqual([done.status, done.message], ['aborted', 'Sync stopped. Nothing was changed.']);
    assert.equal((await app.lastSync()).status, 'aborted');
  });

  test('rule 20: a closed window keeps what was found', async () => {
    await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
    const page = await fx.context.newPage();
    fx.pages[SENT] = rows(sentRow('asha-verma'));
    fx.pages[CONNECTIONS] = NO_CONNECTIONS;
    await startApp({ openBrowser: async () => ({ page }) });
    const jobId = await app.start();
    await app.events(jobId, 'sync_result');
    await page.close();
    const done = (await app.events(jobId)).at(-1).data;
    assert.equal(done.status, 'aborted');
    assert.match(
      done.message,
      /^The browser window was closed before the sync finished\. Saved so far: 0 newly accepted, 1 still pending\.$/
    );
    assert.equal((await stored('ben-okoro')).inviteState, null);
    assert.equal((await app.lastSync()).status, 'aborted');
  });

  test('rule 18: when neither page can be read the sync fails and changes nothing', async () => {
    await seed('asha-verma');
    const before = await stored('asha-verma');
    fx.pages[SENT] = html('<h1>Something new</h1>');
    fx.pages[CONNECTIONS] = html('<h1>Something new</h1>');
    const { calls } = await startApp({ openBrowser });
    const { events, done } = await app.sync();
    assert.deepEqual([done.status, done.code], ['failed', 'LAYOUT_NOT_RECOGNISED']);
    assert.match(done.message, /pages couldn't be read\. .*English.* Nothing was changed\.$/);
    assert.deepEqual(only(events, 'sync_result'), []);
    assert.deepEqual(await stored('asha-verma'), before);
    const last = await app.lastSync();
    assert.deepEqual(
      [last.status, last.invitationsList, last.connectionsList, last.uncheckedCount],
      ['failed', 'unreadable', 'unreadable', 1]
    );
    assert.equal(calls.closed, 0);
  });
});

describe('starting', () => {
  test('rule 2: with nobody to check it answers 400 and never opens the browser', async () => {
    await Promise.all(['accepted', 'later', 'skipped', 'failed'].map((status) => seed(`a-${status}`, status)));
    const { api, calls, jobs } = await startApp({ read: async () => reading() });
    const { status, json } = await api('POST', '/api/automation/sync');
    assert.deepEqual([status, json.code], [400, 'NOTHING_TO_SYNC']);
    assert.equal(calls.opened, 0);
    assert.equal(jobs.getActiveJobSummary(), null);
    assert.equal(await app.lastSync(), null);
  });

  test('rule 2: everyone invited is a candidate, with or without a date', async () => {
    await seed('asha-verma');
    await seed('ben-okoro', 'sent', { sentAt: null });
    await seed('dev-hale', 'sent', { inviteState: 'not_pending' });
    await seed('carla-diaz', 'accepted');
    let seen;
    await startApp({
      read: async ({ candidates }) => {
        seen = candidates;
        return reading();
      },
    });
    await app.sync();
    assert.deepEqual(seen.map(({ slug, sentAt, settled }) => [slug, sentAt instanceof Date, settled]).sort(), [
      ['asha-verma', true, false],
      ['ben-okoro', false, false],
      ['dev-hale', true, true],
    ]);
  });

  test('without Chromium it answers 500', async () => {
    await seed('asha-verma');
    const { api, calls } = await startApp({ ready: false });
    const { status, json } = await api('POST', '/api/automation/sync');
    assert.deepEqual([status, json.code, calls.opened], [500, 'BROWSER_NOT_INSTALLED', 0]);
  });

  test('REQ-NF01: a sync and any other run exclude each other, both ways', async () => {
    await seed('asha-verma');
    const held = gate();
    const { api, jobs } = await startApp({
      read: async (_params, { signal }) => {
        await held.wait(signal);
        return reading({ stopReason: 'aborted' });
      },
      search: async (_params, { signal }) => {
        await held.wait(signal);
        return { profiles: [], stopReason: 'aborted' };
      },
      batch: async (_args, { signal }) => {
        await held.wait(signal);
        return { status: 'aborted', abortReason: 'Stopped by user', sentCount: 0, failedCount: 0 };
      },
    });
    const start = {
      sync: () => api('POST', '/api/automation/sync'),
      fetch: () => api('POST', '/api/automation/fetch', { company: 'TestCo' }),
      send: () =>
        api('POST', '/api/automation/send', { selectedProfiles: [{ profileUrl: url('ed-frost'), name: 'Ed Frost' }] }),
    };
    for (const [running, blocked] of [
      ['sync', 'fetch'],
      ['sync', 'send'],
      ['sync', 'sync'],
      ['fetch', 'sync'],
      ['send', 'sync'],
    ]) {
      assert.equal((await start[running]()).status, 202, running);
      const second = await start[blocked]();
      assert.deepEqual([second.status, second.json.code], [409, 'JOB_CONFLICT'], `${blocked} during ${running}`);
      await jobs.abortActiveJob();
    }
  });

  test('two quick clicks start one sync', async () => {
    await seed('asha-verma');
    const { api, calls } = await startApp({ read: async () => reading() });
    const both = await Promise.all([1, 2].map(() => api('POST', '/api/automation/sync')));
    // The first may already be over when the second is looked at, but they never overlap.
    assert.ok(both.some((r) => r.status === 202));
    assert.equal(both.filter((r) => r.status === 202).length, calls.reads);
  });

  test('REQ-NF06: a browser that does not open fails the run, frees the lock and is no "last sync"', async () => {
    await seed('asha-verma');
    const message = 'Chrome closed while it was opening. Please try again.';
    const { api, jobs, calls } = await startApp({
      openBrowser: async () => {
        throw Object.assign(new Error(message), { status: 500, code: 'BROWSER_LAUNCH_FAILED' });
      },
    });
    const { done } = await app.sync();
    assert.deepEqual(
      [done.type, done.status, done.code, done.message],
      ['sync', 'failed', 'BROWSER_LAUNCH_FAILED', message]
    );
    assert.equal(calls.reads, 0);
    assert.equal(await app.lastSync(), null);
    assert.equal(jobs.getActiveJobSummary(), null);
    assert.equal((await api('POST', '/api/automation/sync')).status, 202);
  });
});

describe('saving', () => {
  test('rule 19: a result is stored and announced before the reader goes on', async () => {
    await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
    const seen = [];
    const { jobs } = await startApp({
      read: async ({ candidates }, { onPending, onAccepted }) => {
        const announced = () => jobs.activeJob.events.filter((e) => e.event === 'sync_result').length;
        assert.notEqual(await onPending(bySlug(candidates, 'asha-verma')), false);
        seen.push([(await stored('asha-verma')).inviteState, announced()]);
        assert.notEqual(await onAccepted(bySlug(candidates, 'ben-okoro'), null), false);
        seen.push([(await stored('ben-okoro')).status, announced()]);
        return reading();
      },
    });
    const { events } = await app.sync();
    assert.deepEqual(seen, [
      ['pending', 1],
      ['accepted', 2],
    ]);
    assert.equal(only(events, 'sync_result')[1].acceptedAt, null, 'no date on LinkedIn means no date here');
    assert.equal((await stored('ben-okoro')).acceptedAt, null);
  });

  test('someone found pending and then connected in one run is accepted, and counted once', async () => {
    await seed('asha-verma');
    await startApp({
      read: async ({ candidates: [asha] }, { onPending, onAccepted }) => {
        await onPending(asha);
        await onAccepted(asha, daysAgo(1));
        return reading();
      },
    });
    const { events, done } = await app.sync();
    assert.deepEqual(states(events), [
      ['asha-verma', 'pending'],
      ['asha-verma', 'accepted'],
    ]);
    assert.deepEqual([done.summary.acceptedCount, done.summary.pendingCount, done.summary.totalCount], [1, 0, 1]);
    const { status, inviteState } = await stored('asha-verma');
    assert.deepEqual([status, inviteState], ['accepted', null]);
  });

  test('rule 19: a record that changed during the sync is left alone and not reported', async () => {
    const slugs = ['asha-verma', 'ben-okoro', 'carla-diaz', 'dev-hale'];
    await Promise.all(slugs.map((slug) => seed(slug)));
    const acceptedAt = daysAgo(2);
    const results = [];
    await startApp({
      read: async ({ candidates }, { onPending, onAccepted }) => {
        const [asha, ben, carla, dev] = slugs.map((slug) => bySlug(candidates, slug));
        await onPending(dev);
        await Profile.updateMany(
          { profileUrl: { $ne: url('ben-okoro') } },
          { $set: { status: 'accepted', acceptedAt, inviteState: null } }
        );
        await Profile.deleteOne({ profileUrl: url('ben-okoro') });
        results.push(await onPending(asha), await onAccepted(ben, null), await onAccepted(dev, null));
        return reading({ notPendingIds: [carla.id], uncheckedIds: [asha.id, ben.id, dev.id] });
      },
    });
    const { events, done } = await app.sync();
    assert.deepEqual(results, [false, false, false], 'the reader is told');
    assert.deepEqual(states(events), [['dev-hale', 'pending']]);
    assert.equal(done.summary.uncheckedCount, 4);
    assert.equal(done.summary.acceptedCount + done.summary.pendingCount + done.summary.notPendingCount, 0);
    assert.equal(await stored('ben-okoro'), null, 'nobody is put back');
    for (const slug of ['asha-verma', 'carla-diaz', 'dev-hale']) {
      const { status, acceptedAt: kept, inviteState } = await stored(slug);
      assert.deepEqual([status, kept, inviteState], ['accepted', acceptedAt, null], slug);
    }
  });

  test('rule 21: only an acceptance changes "last updated", so History keeps its order and dates', async () => {
    const slugs = ['asha-verma', 'ben-okoro', 'carla-diaz'];
    for (const slug of slugs) await seed(slug, 'sent', { sentAt: slug === 'ben-okoro' ? null : daysAgo(9) });
    await seed('ed-frost', 'later');
    const old = daysAgo(4);
    await Profile.updateMany({}, { $set: { updatedAt: old } }, { timestamps: false });
    let accept = false;
    const { api } = await startApp({
      read: async ({ candidates }, { onPending, onAccepted }) => {
        const [asha, ben, carla] = slugs.map((slug) => bySlug(candidates, slug));
        if (accept) await onAccepted(asha, null);
        else await onPending(asha);
        await onPending(ben);
        return reading({ notPendingIds: [carla.id] });
      },
    });
    const history = async () =>
      (await api('GET', '/api/profiles?status=all')).json.items.map((p) => [p.name, p.status, p.sentAt, p.updatedAt]);
    const before = await history();
    assert.equal(before.length, 4);

    const { events } = await app.sync();
    assert.equal(only(events, 'sync_result').length, 3);
    assert.deepEqual(await history(), before);

    accept = true;
    await app.sync();
    assert.ok((await stored('asha-verma')).updatedAt > old);
    assert.deepEqual((await stored('ben-okoro')).updatedAt, old);
    assert.deepEqual((await stored('carla-diaz')).updatedAt, old);
  });

  test('rule 14: someone already "no longer pending" is updated when seen again', async () => {
    await seed('asha-verma', 'sent', { inviteState: 'not_pending' });
    await seed('ben-okoro', 'sent', { inviteState: 'not_pending' });
    await startApp({
      read: async ({ candidates }, { onPending, onAccepted }) => {
        await onPending(bySlug(candidates, 'asha-verma'));
        await onAccepted(bySlug(candidates, 'ben-okoro'), null);
        return reading();
      },
    });
    const { done } = await app.sync();
    assert.deepEqual([done.summary.acceptedCount, done.summary.pendingCount, done.summary.notPendingCount], [1, 1, 0]);
    assert.equal((await stored('asha-verma')).inviteState, 'pending');
    assert.equal((await stored('ben-okoro')).status, 'accepted');
  });

  test('REQ-F11: someone who accepts still counts toward the last 24 hours', async () => {
    await seed('asha-verma', 'sent', { sentAt: daysAgo(0.5) });
    await seed('ben-okoro', 'sent', { sentAt: daysAgo(2) });
    const { api } = await startApp({
      read: async ({ candidates }, { onAccepted }) => {
        for (const candidate of candidates) await onAccepted(candidate, null);
        return reading();
      },
    });
    const count = async () => (await api('GET', '/api/automation/daily-count')).json.sentLast24h;
    assert.equal(await count(), 1);
    await app.sync();
    assert.equal(await count(), 1);
  });
});

describe('ending', () => {
  /** Asha is saved as pending, then the run ends the given way. */
  const endWith =
    (end) =>
    async ({ candidates }, { onPending }) => {
      await onPending(bySlug(candidates, 'asha-verma'));
      return reading({ connections: list('partial', 40), ...end });
    };

  const endings = [
    ['aborted', 'aborted', 'Sync stopped. Saved so far: 0 newly accepted, 1 still pending.'],
    [
      'window_closed',
      'aborted',
      'The browser window was closed before the sync finished. Saved so far: 0 newly accepted, 1 still pending.',
    ],
    [
      'interrupted',
      'failed',
      'The sync stopped early because of a problem on LinkedIn. Please try again. Saved so far: 0 newly accepted, 1 still pending.',
    ],
  ];
  for (const [stopReason, status, message] of endings) {
    test(`rules 20 and 22: ${stopReason} is stored as ${status} and leaves the browser open`, async () => {
      await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
      const { calls } = await startApp({ read: endWith({ stopReason }) });
      const { done } = await app.sync();
      assert.deepEqual([done.status, done.message, done.code], [status, message, undefined]);
      const last = await app.lastSync();
      assert.deepEqual(
        [last.status, last.message, last.pendingCount, last.uncheckedCount, last.connectionsList],
        [status, message, 1, 1, 'partial']
      );
      assert.equal((await stored('ben-okoro')).inviteCheckedAt, null);
      assert.equal(calls.closed, 0);
    });
  }

  for (const stopReason of ['aborted', 'interrupted']) {
    test(`rule 20: a run that ended early (${stopReason}) stores nobody as "no longer pending", whatever the reader says`, async () => {
      await seed('ben-okoro');
      await startApp({
        read: async ({ candidates }) => reading({ stopReason, notPendingIds: [bySlug(candidates, 'ben-okoro').id] }),
      });
      const { done } = await app.sync();
      assert.deepEqual([done.summary.notPendingCount, (await stored('ben-okoro')).inviteState], [0, null]);
    });
  }

  test('rule 20: when a result cannot be saved the sync fails, says so and keeps the rest', async () => {
    await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
    const { calls } = await startApp({
      read: async ({ candidates }, { onPending }) => {
        await onPending(bySlug(candidates, 'asha-verma'));
        test.mock.method(Profile, 'findOneAndUpdate', () => {
          throw new Error('connection to the database has been closed');
        });
        await assert.rejects(async () => onPending(bySlug(candidates, 'ben-okoro')));
        // The reader cannot tell a lost database from a closed window.
        return reading({ stopReason: 'window_closed' });
      },
    });
    const { events, done } = await app.sync();
    assert.equal(done.status, 'failed');
    assert.match(done.message, /couldn't be saved to the database.*Saved so far: 0 newly accepted, 1 still pending\.$/);
    assert.deepEqual(states(events), [['asha-verma', 'pending']]);
    const last = await app.lastSync();
    assert.deepEqual(
      [last.status, last.message, last.pendingCount, last.uncheckedCount],
      ['failed', done.message, 1, 1]
    );
    assert.match(fs.readFileSync(env.logFile, 'utf8'), /connection to the database has been closed/);
    assert.equal(calls.closed, 0);
  });

  test('rule 11: a "no longer pending" that cannot be saved fails the sync too', async () => {
    await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
    await startApp({
      read: async ({ candidates }) => {
        test.mock.method(Profile, 'findOneAndUpdate', () => {
          throw new Error('database went away');
        });
        return reading({ notPendingIds: candidates.map(({ id }) => id) });
      },
    });
    const { done } = await app.sync();
    assert.deepEqual([done.status, done.summary.notPendingCount, done.summary.uncheckedCount], ['failed', 0, 2]);
    assert.match(done.message, /Nothing was changed\.$/);
  });

  test('rule 20: when only some "no longer pending" results are saved, the message counts those', async () => {
    await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
    await seed('dev-hale', 'sent', { inviteState: 'not_pending' });
    await startApp({
      read: async ({ candidates }) => {
        const write = Profile.findOneAndUpdate.bind(Profile);
        const lost = bySlug(candidates, 'ben-okoro').id;
        test.mock.method(Profile, 'findOneAndUpdate', (filter, ...rest) => {
          if (filter._id === lost) throw new Error('database went away');
          return write(filter, ...rest);
        });
        return reading({ notPendingIds: candidates.filter(({ settled }) => !settled).map(({ id }) => id) });
      },
    });
    const { done } = await app.sync();
    assert.deepEqual([done.status, done.summary.notPendingCount, done.summary.uncheckedCount], ['failed', 2, 1]);
    assert.match(done.message, /Saved so far: 0 newly accepted, 0 still pending, 1 no longer pending\.$/);
  });

  test('rule 22: a summary that cannot be stored does not hide the result', async () => {
    await seed('asha-verma');
    await startApp({ read: endWith({}) });
    test.mock.method(Settings, 'updateOne', () => {
      throw new Error('no room for a summary');
    });
    const { done } = await app.sync();
    assert.deepEqual([done.status, done.summary.pendingCount], ['completed', 1]);
    assert.match(fs.readFileSync(env.logFile, 'utf8'), /no room for a summary/);
  });

  test('rule 22: the first sync on a new database leaves the default settings in place', async () => {
    await seed('asha-verma');
    const { api } = await startApp({ read: endWith({}) });
    await app.sync();
    const raw = await mongoose.connection.db.collection('settings').findOne({ key: 'global' });
    assert.deepEqual([raw.defaultMaxFetch, raw.dailySoftLimit, raw.lastSync.totalCount], [50, 60, 1]);
    assert.deepEqual((await api('GET', '/api/settings')).json, {
      defaultMaxFetch: 50,
      minDelaySec: 15,
      maxDelaySec: 45,
      dailySoftLimit: 60,
    });
  });

  test('rule 24: the message mentions only what applies, in plain words', async () => {
    await Promise.all(['asha-verma', 'ben-okoro', 'carla-diaz'].map((slug) => seed(slug)));
    let end;
    await startApp({ read: (...args) => endWith(end)(...args) });
    const messageFor = async (next) => {
      end = next;
      return (await app.sync()).done.message;
    };
    const tail = "2 people couldn't be checked, so nothing was changed for them.";
    const counts = 'Sync finished. 0 newly accepted, 1 still pending, 0 no longer pending.';

    assert.equal(
      await messageFor({ invitations: list('complete', 1), connections: list('complete', 1) }),
      `${counts} Read 1 connection and 1 sent invitation. ${tail}`
    );
    assert.equal(await messageFor({ connections: list('skipped', 0) }), `${counts} Read 13 sent invitations. ${tail}`);
    assert.equal(
      await messageFor({ invitations: list('unreadable', 0) }),
      `${counts} Read 40 connections. LinkedIn's Sent invitations page couldn't be read. Check that LinkedIn is set to English, then sync again. ${tail}`
    );
    assert.equal(
      await messageFor({ connections: list('unreadable', 0) }),
      `${counts} Read 13 sent invitations. LinkedIn's Connections page couldn't be read. Check that LinkedIn is set to English, then sync again. ${tail}`
    );
  });
});

test('rule 24: a page opened late gets only the latest progress, but every result', async () => {
  await Promise.all(['asha-verma', 'ben-okoro'].map((slug) => seed(slug)));
  const held = gate();
  const sent = gate();
  await startApp({
    read: async ({ candidates }, { signal, emit, onPending }) => {
      for (const [i, candidate] of candidates.entries()) {
        await onPending(candidate);
        for (let n = 1; n <= 200; n++)
          emit('sync_progress', { stage: 'invitations', read: i * 200 + n, settled: i + 1, total: 2 });
      }
      sent.release();
      await held.wait(signal);
      return reading();
    },
  });
  const jobId = await app.start();
  await sent.wait(new AbortController().signal);
  const late = app.events(jobId);
  held.release();
  const events = await late;
  assert.deepEqual(only(events, 'sync_progress'), [{ stage: 'invitations', read: 400, settled: 2, total: 2 }]);
  assert.equal(only(events, 'sync_result').length, 2);
});

test('progress is announced before the browser has opened', async () => {
  await seed('asha-verma');
  const held = gate();
  const { jobs } = await startApp({
    openBrowser: async () => {
      await held.wait(jobs.activeJob.abortController.signal);
      return { page: {} };
    },
    read: async () => reading(),
  });
  const events = await app.events(await app.start(), 'sync_progress');
  assert.deepEqual(events.at(-1).data, { stage: 'invitations', read: 0, settled: 0, total: 1 });
  held.release();
});

// Last on purpose: the tests above need the connection.
test('without a database it answers 503', async () => {
  const { api, calls } = await startApp();
  await mongoose.disconnect();
  const { status, json } = await api('POST', '/api/automation/sync');
  assert.deepEqual([status, json.code, calls.opened], [503, 'DB_DISCONNECTED', 0]);
});
