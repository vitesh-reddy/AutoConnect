import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_JOB_VIEW,
  createJobRecord,
  handledUrls,
  isNewInvite,
  lostJobResult,
  parseJobRecord,
  reduceJobEvent,
  withTabNotes,
} from '../src/context/jobState.js';

const url = (n) => `https://www.linkedin.com/in/fixture-${n}`;
const outcome = (n, state) => [
  'send_progress',
  { index: n, total: 4, name: `Fixture ${n}`, profileUrl: url(n), state },
];
const play = (events, view = EMPTY_JOB_VIEW) =>
  events.reduce((acc, [name, payload]) => reduceJobEvent(acc, name, payload), view);

const RUN = [
  outcome(1, 'visiting'),
  outcome(1, 'sent'),
  ['delay_tick', { remainingSec: 4 }],
  outcome(2, 'visiting'),
  ['needs_attention', { reason: 'checkpoint' }],
  ['resumed', {}],
  outcome(2, 'already_pending'),
  ['delay_tick', { remainingSec: 3 }],
];

test('replaying the whole event buffer after a reconnect changes nothing', () => {
  const once = play(RUN);
  assert.deepEqual(play(RUN, once), once);
  assert.deepEqual(
    once.sendLog.map((r) => r.name),
    ['Fixture 2', 'Fixture 1']
  );
  assert.equal(once.needsAttention, null);
});

test('only invites this tab has not seen yet count as new', () => {
  const [, sent] = outcome(1, 'sent');
  assert.equal(isNewInvite(EMPTY_JOB_VIEW, sent), true);
  assert.equal(isNewInvite(play([outcome(1, 'visiting')]), sent), true);
  assert.equal(isNewInvite(play(RUN), sent), false);
  for (const state of ['visiting', 'failed', 'already_pending', 'already_connected']) {
    assert.equal(isNewInvite(EMPTY_JOB_VIEW, outcome(1, state)[1]), false, state);
  }
});

test('a checkpoint pauses the run until it is resumed or the run ends', () => {
  const paused = play([outcome(1, 'visiting'), ['needs_attention', { reason: 'checkpoint' }]]);
  assert.deepEqual(paused.needsAttention, { reason: 'checkpoint' });
  assert.equal(play([['resumed', {}]], paused).needsAttention, null);
  assert.equal(play([['job_done', { type: 'send', status: 'aborted' }]], paused).needsAttention, null);
});

test('the countdown disappears once the next profile settles or the run ends', () => {
  assert.equal(play([...RUN, outcome(3, 'failed')]).delayTick, null);
  assert.equal(play([...RUN, ['job_done', { status: 'completed' }]]).delayTick, null);
});

const record = (extra = {}) => ({
  ...createJobRecord({
    jobId: 'job_1',
    type: 'send',
    label: '"Acme"',
    fromReview: true,
    batch: [1, 2, 3, 4].map((n) => ({ profileUrl: url(n), name: `Fixture ${n}`, avatarUrl: '', headline: 'x' })),
    savedUrls: [url(9)],
  }),
  ...extra,
});

test('a stopped run removes settled and saved profiles from Review but keeps failed and unvisited ones', () => {
  const { sendLog } = play([outcome(1, 'sent'), outcome(2, 'already_connected'), outcome(3, 'failed')]);
  assert.deepEqual([...handledUrls(record({ log: sendLog }))].sort(), [url(1), url(2), url(9)]);
});

test('a History send removes only profiles it settled', () => {
  const { sendLog } = play([outcome(1, 'already_pending')]);
  assert.deepEqual([...handledUrls(record({ fromReview: false, log: sendLog }))], [url(1)]);
});

test('a run record survives a reload', () => {
  const saved = record({ log: play([outcome(1, 'sent')]).sendLog });
  const restored = parseJobRecord(JSON.stringify(saved));
  assert.equal(restored.jobId, 'job_1');
  assert.equal(restored.fromReview, true);
  assert.equal(restored.batch.length, 4);
  assert.deepEqual([...handledUrls(restored)].sort(), [url(1), url(9)]);
});

test('an unreadable run record is ignored', () => {
  for (const raw of [
    null,
    '',
    '{oops',
    '"text"',
    '[]',
    '{}',
    '{"jobId":5,"type":"send"}',
    '{"jobId":"a","type":"x"}',
  ]) {
    assert.equal(parseJobRecord(raw), null, String(raw));
  }
  const partial = parseJobRecord('{"jobId":"a","type":"send","batch":[null],"log":"x","savedUrls":[3]}');
  assert.deepEqual([partial.batch, partial.log, partial.savedUrls], [[], [], []]);
});

test('a lost run is reported as failed, with how far it got', () => {
  const lost = lostJobResult(record({ log: play([outcome(1, 'sent')]).sendLog }));
  assert.equal(lost.status, 'failed');
  assert.match(lost.message, /1 of 4 people/);
  assert.match(lostJobResult(record({ type: 'fetch' })).message, /run it again/);
});

test('people the server left out of a send are explained when it ends, also after a reload', () => {
  const restored = parseJobRecord(JSON.stringify(record({ alreadySentCount: 1 })));
  const done = { type: 'send', status: 'completed', message: 'Run finished — 3 sent, 0 failed.' };
  assert.equal(
    withTabNotes(done, restored).message,
    'Run finished — 3 sent, 0 failed. 1 person you selected was already invited or connected, so they were left out.'
  );
  assert.match(withTabNotes(done, { alreadySentCount: 4 }).message, /4 people you selected were already invited/);
  assert.match(lostJobResult(record({ alreadySentCount: 1 })).message, /0 of 3 people/);
  assert.equal(parseJobRecord('{"jobId":"a","type":"send","alreadySentCount":"x"}').alreadySentCount, 0);
});

test('a tab that kept its own queue says where the search results are', () => {
  const stopped = { type: 'fetch', status: 'aborted', message: 'Stopped by user' };
  assert.match(
    withTabNotes(stopped, { keptQueue: true }).message,
    /^Stopped by user\. This tab kept its own Review queue\./
  );
});

test('a finished run with nothing to add keeps its result as is', () => {
  const done = { type: 'send', status: 'completed', message: 'Run finished — 3 sent, 0 failed.' };
  assert.equal(withTabNotes(done, record()), done);
});
