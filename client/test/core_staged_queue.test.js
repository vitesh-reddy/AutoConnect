import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dropFromReview,
  hasStagedRows,
  hasUnsavedChoices,
  parseStagedQueue,
  toSearchDraft,
} from '../src/context/stagedQueue.js';
import { buildQueryPreview } from '../src/utils/queryPreview.js';

const row = (n) => ({ profileUrl: `https://www.linkedin.com/in/fixture-${n}`, name: `Fixture ${n}` });
const queue = {
  reviewData: { freshProfiles: [row(1), row(2)], previouslyLater: [row(3)], previouslySkipped: [], totalScraped: 3 },
  decisions: { [row(1).profileUrl]: { status: 'skip', note: 'Recruiter', saved: false } },
  activeQuery: { company: 'Acme', companyLocationOp: 'OR', location: '', locationRoleOp: 'AND', role: '' },
  savedNotice: '',
};

test('a staged queue survives a reload with its decisions and search', () => {
  const restored = parseStagedQueue(JSON.stringify(queue));
  assert.deepEqual(restored.reviewData, queue.reviewData);
  assert.deepEqual(restored.decisions, queue.decisions);
  assert.equal(restored.activeQuery.companyLocationOp, 'OR');
});

test('rows that cannot be shown are dropped and the rest is kept', () => {
  const restored = parseStagedQueue(
    JSON.stringify({ ...queue, reviewData: { freshProfiles: [null, { name: 5 }, row(1)], previouslyLater: 'x' } })
  );
  assert.deepEqual(restored.reviewData.freshProfiles, [row(1)]);
  assert.deepEqual(restored.reviewData.previouslyLater, []);
  assert.deepEqual(restored.reviewData.previouslySkipped, []);
});

test('a queue whose decisions are unreadable is not restored, since rows would silently become Send', () => {
  for (const decisions of [null, [], 'x', { [row(1).profileUrl]: { status: 'maybe' } }]) {
    assert.equal(parseStagedQueue(JSON.stringify({ ...queue, decisions })), null);
  }
});

test('unreadable storage is ignored', () => {
  for (const raw of [null, '', '{oops', '[]', '{}', '{"reviewData":[]}']) assert.equal(parseStagedQueue(raw), null);
});

test('a restored search always previews', () => {
  for (const search of [null, 'abc', {}, { company: 3, companyLocationOp: 'maybe' }]) {
    assert.equal(buildQueryPreview(toSearchDraft(search)).hasAny, false);
  }
  assert.equal(
    buildQueryPreview(toSearchDraft({ company: 'Acme', role: 'Engineer' })).previewText,
    '"Acme" AND "Engineer"'
  );
});

test('dropping handled rows keeps the others, and an emptied queue is gone', () => {
  const left = dropFromReview(queue.reviewData, new Set([row(1).profileUrl, row(3).profileUrl]));
  assert.deepEqual(left.freshProfiles, [row(2)]);
  assert.deepEqual(left.previouslyLater, []);
  assert.equal(left.totalScraped, 3);
  assert.equal(dropFromReview(left, new Set([row(2).profileUrl])), null);
  assert.equal(dropFromReview(null, new Set()), null);
});

test('a queue counts as staged while any bucket still has a row', () => {
  assert.equal(hasStagedRows(queue.reviewData), true);
  assert.equal(hasStagedRows({ freshProfiles: [], previouslyLater: [], previouslySkipped: [row(3)] }), true);
  assert.equal(hasStagedRows({ freshProfiles: [], previouslyLater: [], previouslySkipped: [] }), false);
  assert.equal(hasStagedRows(null), false);
});

test('only Later and Skip choices that were never saved count as unsaved', () => {
  assert.equal(hasUnsavedChoices(queue.decisions), true);
  assert.equal(hasUnsavedChoices({ a: { status: 'later', saved: true }, b: { status: 'send', saved: false } }), false);
  assert.equal(hasUnsavedChoices({}), false);
});
