import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_JOB_VIEW,
  createJobRecord,
  jobPage,
  liveJobLabel,
  lostJobResult,
  parseJobRecord,
  reduceJobEvent,
} from '../src/context/jobState.js';
import { subscribeToJob } from '../src/api/jobStream.js';
import { api } from '../src/api/client.js';

const person = (n) => `https://www.linkedin.com/in/fixture-${n}`;
const progress = (stage, read, settled, total = 5) => ['sync_progress', { stage, read, settled, total }];
const result = (n, state) => ['sync_result', { profileId: `id-${n}`, profileUrl: person(n), name: `Fixture ${n}`, state, acceptedAt: null }];
const DONE = ['job_done', { type: 'sync', status: 'completed', summary: { totalCount: 5 }, message: 'Sync finished.' }];
const play = (events, view = EMPTY_JOB_VIEW) =>
  events.reduce((acc, [name, payload]) => reduceJobEvent(acc, name, payload), view);

const RUN = [
  progress('invitations', 0, 0),
  ['needs_attention', { reason: 'login_required', message: 'Sign in' }],
  ['resumed', {}],
  progress('invitations', 3, 2),
  result(1, 'pending'),
  progress('connections', 0, 2),
  result(1, 'accepted'),
  progress('connections', 4, 3),
];

const realEventSource = globalThis.EventSource;
const realFetch = globalThis.fetch;
let source = null;
beforeEach(() => {
  globalThis.EventSource = class {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      source = this;
    }
    addEventListener(name, fn) {
      this.listeners[name] = fn;
    }
    close() {}
    emit(name, payload) {
      this.listeners[name]?.({ data: JSON.stringify(payload) });
    }
  };
});
afterEach(() => {
  globalThis.EventSource = realEventSource;
  globalThis.fetch = realFetch;
});

test('a sync shows its latest progress and result, also when the events are replayed', () => {
  const once = play(RUN);
  assert.deepEqual(once.syncProgress, { stage: 'connections', read: 4, settled: 3, total: 5 });
  assert.equal(once.lastSyncResult.state, 'accepted');
  assert.equal(once.needsAttention, null);
  assert.deepEqual(play(RUN, once), once);
});

test('a login prompt pauses a sync until it is resumed or the sync ends', () => {
  const paused = play(RUN.slice(0, 2));
  assert.equal(paused.needsAttention.reason, 'login_required');
  assert.equal(play([DONE], paused).needsAttention, null);
});

test('the result of a finished sync is kept, next to how far it got', () => {
  const view = play([...RUN, DONE]);
  assert.equal(view.lastJobDone.type, 'sync');
  assert.equal(view.syncProgress.settled, 3);
});

test('a sync record survives a reload', () => {
  const record = createJobRecord({ jobId: 'job_9', type: 'sync', label: 'Connections sync' });
  assert.deepEqual(parseJobRecord(JSON.stringify(record)), record);
  assert.equal(parseJobRecord(JSON.stringify({ ...record, type: 'export' })), null);
});

test('a run remembers when this tab began to follow it, and tolerates a record without that', () => {
  const before = Date.now();
  const record = createJobRecord({ jobId: 'job_9', type: 'sync' });
  assert.ok(record.startedAt >= before && record.startedAt <= Date.now());
  assert.equal(parseJobRecord(JSON.stringify({ ...record, startedAt: 1234 })).startedAt, 1234);
  for (const startedAt of [undefined, null, 'yesterday']) {
    assert.equal(parseJobRecord(JSON.stringify({ ...record, startedAt })).startedAt, 0);
  }
});

test('a lost sync is reported as a sync, not as a search or a send', () => {
  const lost = lostJobResult(createJobRecord({ jobId: 'job_9', type: 'sync' }));
  assert.equal(lost.type, 'sync');
  assert.equal(lost.status, 'failed');
  assert.deepEqual(lost.summary, {});
  assert.equal(
    lost.message,
    'Lost contact with this sync. What it found is saved. If Connections shows no newer result, sync again.'
  );
});

test('both sync events reach a tab that follows the run', () => {
  const seen = [];
  const stop = subscribeToJob(
    'job_9',
    { sync_progress: (p) => seen.push(p.read), sync_result: (p) => seen.push(p.state) },
    { getHealth: async () => ({}) }
  );
  source.emit(...progress('invitations', 3, 2));
  source.emit(...result(1, 'accepted'));
  assert.deepEqual(seen, [3, 'accepted']);
  stop();
});

test('the live label says what each kind of run is doing', () => {
  const label = (type, view = {}) => liveJobLabel(type && { type }, { ...EMPTY_JOB_VIEW, ...view });
  assert.equal(label(null), '');
  assert.equal(label('fetch', { fetchProgress: { collected: 7, target: 50 } }), 'Fetching profiles (7/50)');
  assert.equal(label('send'), 'Starting invite batch');
  assert.equal(
    label('send', { sendProgress: { name: 'Fixture 1', index: 2, total: 9 } }),
    'Visiting Fixture 1 (2/9)'
  );
  assert.equal(label('sync'), 'Starting connections sync');
  assert.equal(
    label('sync', { syncProgress: { stage: 'invitations', read: 3, settled: 2, total: 5 } }),
    'Reading Sent invitations (2 of 5 people checked)'
  );
  assert.equal(
    label('sync', { syncProgress: { stage: 'connections', read: 4, settled: 1, total: 1 } }),
    'Reading Connections (1 of 1 person checked)'
  );
  assert.equal(label('sync', { needsAttention: { message: 'Sign in' } }), 'Action needed in Chrome — paused');
});

test('the client starts a sync and asks for a list page in the way the server expects', async () => {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push([options.method || 'GET', url]);
    return new Response(JSON.stringify({ jobId: 'job_9' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  await api.startSync();
  await api.listConnections();
  await api.listConnections({ state: 'not_pending', q: '  Ana & Co ', page: 2, limit: 50 });
  assert.deepEqual(calls, [
    ['POST', '/api/automation/sync'],
    ['GET', '/api/connections?state=all&page=1&limit=25'],
    ['GET', '/api/connections?state=not_pending&page=2&limit=50&q=Ana+%26+Co'],
  ]);
});

test('each kind of run points to the page that shows it', () => {
  assert.deepEqual(jobPage('sync'), { path: '/connections', name: 'Connections' });
  for (const type of ['fetch', 'send']) assert.deepEqual(jobPage(type), { path: '/activity', name: 'Activity' });
});
