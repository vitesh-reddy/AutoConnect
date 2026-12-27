import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate } from '../src/pages/lib/format.js';
import {
  CONNECTION_FILTERS,
  STATE_LABEL,
  acceptedText,
  comparisonText,
  emptyList,
  latestSyncResult,
  mergeParams,
  parseListParams,
  readCounts,
  syncAnnouncement,
  syncBlockedReason,
  syncProgressView,
} from '../src/pages/lib/connections.js';

const params = (text) => parseListParams(new URLSearchParams(text));
const summary = (extra = {}) => ({
  totalCount: 13,
  acceptedCount: 4,
  pendingCount: 5,
  notPendingCount: 4,
  uncheckedCount: 0,
  invitationsRead: 13,
  connectionsRead: 10,
  invitationsList: 'complete',
  connectionsList: 'complete',
  ...extra,
});

test('the four states use the words of the spec and never claim a person declined', () => {
  assert.deepEqual(STATE_LABEL, {
    accepted: 'Accepted',
    pending: 'Still pending',
    not_pending: 'No longer pending',
    unchecked: 'Not checked yet',
  });
  assert.deepEqual(
    CONNECTION_FILTERS.map((f) => f.id),
    ['all', 'accepted', 'pending', 'not_pending', 'unchecked']
  );
  assert.doesNotMatch(JSON.stringify([STATE_LABEL, CONNECTION_FILTERS]), /declin|reject|ignored/i);
});

test('accepted and invited dates show the day only', () => {
  assert.equal(formatDate(new Date(2026, 11, 5, 12).toISOString()), '05 Dec 2026');
  for (const value of [null, undefined, '', 'not a date']) assert.equal(formatDate(value), 'Date not known');
});

test('filter, search and page come from the URL, and nonsense falls back to the defaults', () => {
  assert.deepEqual(params(''), { state: 'all', q: '', page: 1, limit: 25 });
  assert.deepEqual(params('state=not_pending&q=ana&page=3&limit=50'), {
    state: 'not_pending',
    q: 'ana',
    page: 3,
    limit: 50,
  });
  assert.deepEqual(params('state=declined&page=-2&limit=9999'), { state: 'all', q: '', page: 1, limit: 25 });
  assert.equal(params('page=abc').page, 1);
});

test('defaults stay out of the URL and the other parameters are kept', () => {
  const start = new URLSearchParams('state=pending&q=ana&page=3&limit=50');
  assert.equal(mergeParams(start, { page: 4 }).toString(), 'state=pending&q=ana&page=4&limit=50');
  assert.equal(mergeParams(start, { state: 'all', page: 1 }).toString(), 'q=ana&limit=50');
  assert.equal(mergeParams(start, { q: '', page: 1, limit: 25 }).toString(), 'state=pending');
  assert.equal(start.get('page'), '3');
});

test('progress names the page being read, the rows and the people checked', () => {
  assert.deepEqual(syncProgressView(null), { title: 'Opening the browser…', rows: '', people: '', pct: 0 });
  assert.deepEqual(syncProgressView({ stage: 'invitations', read: 0, settled: 0, total: 5 }), {
    title: 'Reading page 1 of 2: Sent invitations',
    rows: '0 rows read on this page',
    people: '0 of 5 people checked',
    pct: 0,
  });
  assert.deepEqual(syncProgressView({ stage: 'connections', read: 1, settled: 1, total: 1 }), {
    title: 'Reading page 2 of 2: Connections',
    rows: '1 row read on this page',
    people: '1 of 1 person checked',
    pct: 100,
  });
  assert.equal(syncProgressView({ stage: 'connections', read: 9, settled: 0, total: 0 }).pct, 0);
});

test('the numbers to compare with LinkedIn say when a page was not read in full, or not at all', () => {
  const texts = (extra) => readCounts(summary(extra)).map((row) => row.text);
  assert.deepEqual(readCounts(summary()), [
    { label: 'Sent invitations', text: '13 read' },
    { label: 'Connections', text: '10 read' },
  ]);
  assert.deepEqual(texts({ connectionsList: 'partial' }), ['13 read', '10 read, not the whole list']);
  assert.deepEqual(texts({ connectionsList: 'skipped', connectionsRead: 0 }), ['13 read', 'Not opened']);
  assert.deepEqual(texts({ invitationsList: 'unreadable', invitationsRead: 0 }), ["Couldn't be read", '10 read']);
});

test('a sync that never opened LinkedIn has no numbers to show', () => {
  assert.deepEqual(readCounts({}), []);
  assert.deepEqual(readCounts(undefined), []);
  assert.deepEqual(readCounts(null), []);
});

test('the last sync is the stored one unless it is from before the run this tab saw end', () => {
  const startedAt = Date.parse('2026-03-04T10:00:00.000Z');
  const ended = { status: 'failed', message: 'No browser.', summary: {}, startedAt, endedAt: startedAt + 5000 };
  const storedAt = (ms) => ({
    ...summary(),
    status: 'completed',
    message: 'Stored.',
    finishedAt: new Date(ms).toISOString(),
  });
  const older = storedAt(startedAt - 1);
  const sameMoment = storedAt(startedAt);
  const newer = storedAt(startedAt + 60_000);

  assert.equal(latestSyncResult(ended, newer), newer);
  assert.equal(latestSyncResult(ended, sameMoment), sameMoment);
  assert.equal(latestSyncResult(null, older), older);
  assert.equal(latestSyncResult({ ...ended, startedAt: 0 }, older), older);
  const own = { status: 'failed', message: 'No browser.', finishedAt: ended.endedAt };
  assert.deepEqual(latestSyncResult(ended, older), own);
  assert.deepEqual(latestSyncResult(ended, null), own);
  assert.equal(latestSyncResult(null, null), null);
});

test('the numbers are only called comparable for a list that was read to the end', () => {
  const text = (invitationsList, connectionsList, extra) =>
    comparisonText({ ...summary({ invitationsList, connectionsList }), status: 'completed', ...extra });
  assert.equal(text('complete', 'complete'), 'Compare these numbers with the ones LinkedIn shows.');
  assert.equal(
    text('complete', 'partial'),
    'Compare the Sent invitations number with the one LinkedIn shows. ' +
      'The sync did not read Connections to the end. That is fine, because everyone has an answer.'
  );
  assert.equal(text('unreadable', 'complete'), 'Compare the Connections number with the one LinkedIn shows.');
  assert.equal(text('complete', 'skipped'), 'Compare the Sent invitations number with the one LinkedIn shows.');
  assert.equal(text('unreadable', 'skipped'), '');
  assert.equal(text('complete', 'complete', { status: 'aborted' }), '');
  assert.equal(text('complete', 'complete', { status: 'failed' }), '');
});

test('a list that was not read to the end is not called fine while people are left unchecked', () => {
  const text = (invitationsList, connectionsList) =>
    comparisonText({ ...summary({ invitationsList, connectionsList, uncheckedCount: 2 }), status: 'completed' });
  assert.equal(
    text('complete', 'partial'),
    'Compare the Sent invitations number with the one LinkedIn shows. ' +
      'The sync did not read Connections to the end, so some people may have no answer yet.'
  );
  assert.equal(
    text('partial', 'partial'),
    'The sync did not read Sent invitations or Connections to the end, so some people may have no answer yet.'
  );
  for (const lists of [
    ['complete', 'partial'],
    ['partial', 'complete'],
    ['partial', 'partial'],
  ]) {
    assert.doesNotMatch(text(...lists), /fine|normal|everyone/);
  }
});

test('a screen reader hears that a sync runs, what a pause needs, and how it ended', () => {
  const idle = { isSyncing: false, needsAttention: null, result: null };
  const running = { ...idle, isSyncing: true, result: { message: 'The previous result.' } };
  assert.equal(syncAnnouncement(idle), '');
  assert.equal(syncAnnouncement(running), 'Sync is running.');
  assert.equal(
    syncAnnouncement({ ...running, needsAttention: { reason: 'login', message: 'Sign in, then click Resume.' } }),
    'Sync paused. Sign in, then click Resume.'
  );
  assert.match(
    syncAnnouncement({ ...running, needsAttention: { reason: 'login' } }),
    /^Sync paused\. .*click Resume\.$/
  );
  assert.equal(syncAnnouncement({ ...idle, result: { message: 'Sync finished.' } }), 'Sync finished.');
  assert.equal(syncAnnouncement({ ...idle, result: { status: 'completed' } }), '');
});

test('an acceptance shows its day, or says that the day is not known', () => {
  const acceptedAt = '2026-02-03T12:00:00.000Z';
  assert.equal(acceptedText({ state: 'accepted', acceptedAt }), formatDate(acceptedAt));
  assert.equal(acceptedText({ state: 'accepted', acceptedAt: null }), 'Date not known');
  assert.equal(acceptedText({ state: 'pending', acceptedAt: null }), '');
});

test('Sync now is only blocked for a reason the user can act on', () => {
  const ready = { dbConnected: true, browserReady: true, job: null };
  assert.equal(syncBlockedReason(ready), '');
  assert.match(syncBlockedReason({ ...ready, dbConnected: false }), /database is not connected/);
  assert.match(syncBlockedReason({ ...ready, browserReady: false }), /not installed/);
  assert.equal(
    syncBlockedReason({ ...ready, job: { type: 'send' } }),
    'Wait for the active run on Activity to finish first.'
  );
});

test('an empty list says why it is empty', () => {
  const title = (options) => emptyList(options).title;
  assert.equal(title({ state: 'all', q: '', counts: { all: 0 } }), 'Nobody invited yet');
  assert.equal(title({ state: 'pending', q: '', counts: { all: 0 } }), 'Nobody invited yet');
  assert.equal(title({ state: 'all', q: 'zed', counts: { all: 0 } }), 'Nobody matches “zed”');
  assert.deepEqual(emptyList({ state: 'pending', q: 'ana', counts: { all: 4 } }), {
    title: 'Nobody matches “ana”',
    text: '4 people with another answer do.',
  });
  assert.equal(title({ state: 'unchecked', q: '', counts: { all: 4 } }), 'Everyone has an answer');
  assert.deepEqual(emptyList({ state: 'pending', q: '', counts: { all: 4, unchecked: 1 } }), {
    title: 'No invite is still pending',
    text: '1 person has not been checked. Sync now finds out.',
  });
});
