import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_JOB_VIEW } from '../src/context/jobState.js';
import { batchRows, runShare, runText, stopLabel } from '../src/pages/lib/runView.js';

const person = (n) => ({ profileUrl: `https://www.linkedin.com/in/fixture-${n}`, name: `Fixture ${n}` });
const outcome = (n, state) => ({ ...person(n), state });
const run = (type, view = {}) => ({ job: type && { type }, activeBatchProfiles: [], ...EMPTY_JOB_VIEW, ...view });
const batch = [1, 2, 3, 4, 5, 6].map(person);

test('everyone in a batch keeps their place and gets the mark for where they stand', () => {
  const sending = run('send', {
    activeBatchProfiles: batch,
    // Newest first. The server left out person 2 without a word.
    sendLog: [outcome(4, 'already_connected'), outcome(3, 'failed'), outcome(1, 'sent')],
    sendProgress: { ...person(5), state: 'visiting', index: 4, total: 5 },
  });
  const rows = batchRows(sending);
  assert.deepEqual(
    rows.map((row) => row.mark),
    ['sent', 'open', 'failed', 'connected', 'now', 'send']
  );
  assert.deepEqual(
    rows.map((row) => row.name),
    batch.map((p) => p.name)
  );
  assert.equal(rows[2].outcome.state, 'failed');
  assert.deepEqual(runShare(sending), { done: 3, total: 5 }, 'out of the people the server works through');
});

test('between two invites the next person is the marked one', () => {
  const waiting = run('send', {
    activeBatchProfiles: batch,
    sendLog: [outcome(1, 'sent')],
    sendProgress: { ...person(1), state: 'sent', index: 1, total: 6 },
    delayTick: { remainingSec: 1, nextProfileName: 'Fixture 2' },
  });
  assert.deepEqual(
    batchRows(waiting).map((row) => row.mark),
    ['sent', 'now', 'send', 'send', 'send', 'send']
  );
  assert.deepEqual(runText(waiting), { title: 'Sending 6 invites.', detail: 'Next is Fixture 2, in 1 second.' });
});

test('a tab that did not start the batch counts people instead of placing them', () => {
  const elsewhere = run('send', {
    sendLog: [outcome(3, 'already_pending'), outcome(2, 'sent'), outcome(1, 'sent')],
    sendProgress: { ...person(4), state: 'visiting', index: 4, total: 9 },
  });
  assert.deepEqual(batchRows(elsewhere), []);
  assert.deepEqual(runShare(elsewhere), { done: 3, total: 9 });
  assert.deepEqual(runText(elsewhere), { title: 'Sending 9 invites.', detail: 'Now inviting Fixture 4.' });
});

test('each kind of run says in one line what it is doing', () => {
  const text = (type, view) => Object.values(runText(run(type, view))).join(' ');
  assert.equal(text('fetch'), 'Finding people. Opening the browser.');
  assert.equal(text('fetch', { fetchProgress: { collected: 7, target: 50 } }), 'Finding people. 7 of 50 so far.');
  assert.equal(text('send'), 'Sending invites. Opening the browser.');
  assert.equal(
    text('sync', { syncProgress: { stage: 'connections', read: 4, settled: 1, total: 1 } }),
    'Checking your invites. 1 of 1 person checked.'
  );
  assert.equal(text('sync', { reconnecting: true }), 'Checking your invites. Reconnecting to the run.');
  assert.equal(text('sync', { needsAttention: { message: 'Sign in.' } }), 'The sync is paused. Sign in.');
  assert.equal(stopLabel('sync'), 'Stop sync');
  assert.equal(stopLabel('send'), 'Stop run');
});

test('how far a run is follows the people settled, found or checked, whatever kind of run it is', () => {
  const share = (type, view) => runShare(run(type, view));
  assert.deepEqual(share('send', { activeBatchProfiles: batch }), { done: 0, total: 6 }, 'before the server reports');
  assert.deepEqual(share('fetch', { fetchProgress: { collected: 0, target: 50 } }), { done: 0, total: 50 });
  assert.deepEqual(share('fetch', { fetchProgress: { collected: 7, target: 50 } }), { done: 7, total: 50 });
  assert.deepEqual(share('sync', { syncProgress: { stage: 'invitations', read: 40, settled: 3, total: 8 } }), {
    done: 3,
    total: 8,
  });
});

test('a run that has reported nothing yet, and no run, have no share to show', () => {
  for (const type of ['send', 'fetch', 'sync', null])
    assert.deepEqual(runShare(run(type)), { done: 0, total: 0 }, String(type));
});
