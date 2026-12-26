import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bulkResultMessage,
  confirmStillSendable,
  mergeNoteDrafts,
  pickSendable,
  reconcileSelection,
  sharedSearchContext,
} from '../src/pages/lib/historyRows.js';
import { nextSearchQuery, pageWindow, withCurrentOption } from '../src/pages/lib/historyQuery.js';

const row = (_id, status, extra = {}) => ({ _id, status, ...extra });

test('only later and failed rows can be invited', () => {
  const rows = ['sent', 'accepted', 'later', 'failed', 'skipped'].map((s) => row(s, s));
  assert.deepEqual(pickSendable(rows).map((r) => r._id), ['later', 'failed']);
});

test('selection drops rows that left the list or were sent meanwhile', () => {
  const selected = new Set(['a', 'b', 'gone']);
  const next = reconcileSelection(selected, [row('a', 'later'), row('b', 'sent'), row('c', 'later')]);
  assert.deepEqual([...next], ['a']);
});

test('selection keeps its identity when nothing changed', () => {
  const selected = new Set(['a']);
  assert.equal(reconcileSelection(selected, [row('a', 'failed')]), selected);
});

test('a send is refused when any chosen row was sent, skipped or removed since the list loaded', () => {
  const chosen = [row('a', 'later'), row('b', 'later')];
  assert.equal(confirmStillSendable(chosen, [row('a', 'later'), row('b', 'sent')]), null);
  assert.equal(confirmStillSendable(chosen, [row('a', 'later'), row('b', 'skipped')]), null);
  assert.equal(confirmStillSendable(chosen, [row('a', 'later')]), null);
});

test('a send uses the current records in the chosen order', () => {
  const fresh = [row('b', 'failed', { name: 'New B' }), row('a', 'later', { name: 'New A' })];
  const ready = confirmStillSendable([row('a', 'later'), row('b', 'later')], fresh);
  assert.deepEqual(ready.map((r) => r.name), ['New A', 'New B']);
});

test('a refreshed list keeps unsaved note text and updates untouched notes', () => {
  const before = [row('a', 'skipped', { skipNote: 'old' }), row('b', 'skipped', { skipNote: 'old' })];
  const after = [row('a', 'skipped', { skipNote: 'server' }), row('b', 'skipped', { skipNote: 'server' }), row('c', 'skipped')];
  assert.deepEqual(mergeNoteDrafts({ a: 'typing', b: 'old' }, before, after), { a: 'typing', b: 'server', c: '' });
});

test('bulk result names the shortfall when some rows were not changed', () => {
  assert.equal(bulkResultMessage('Moved', 3, 3, ' to Later'), 'Moved 3 profiles to Later.');
  assert.equal(bulkResultMessage('Removed', 1, 1), 'Removed 1 profile.');
  assert.match(bulkResultMessage('Skipped', 1, 2), /^Skipped 1 of 2 profiles\. The rest changed/);
  assert.equal(bulkResultMessage('Removed', 0, 1), 'Nothing removed: this profile changed after the list loaded.');
});

test('a run is labelled with a search only when every row came from it', () => {
  const acme = { queryPreview: 'Acme', company: 'Acme' };
  assert.deepEqual(sharedSearchContext([row('a', 'later', { searchContext: acme }), row('b', 'later', { searchContext: { ...acme } })]), acme);
  assert.deepEqual(sharedSearchContext([row('a', 'later', { searchContext: acme }), row('b', 'later', { searchContext: { queryPreview: 'Globex' } })]), {});
  assert.deepEqual(sharedSearchContext([row('a', 'later', { searchContext: acme }), row('b', 'later')]), {});
  assert.deepEqual(sharedSearchContext([row('a', 'later', { searchContext: null })]), {});
  assert.deepEqual(sharedSearchContext([]), {});
});

test('a trailing space is not a new search', () => {
  assert.equal(nextSearchQuery('john ', 'john'), null);
  assert.equal(nextSearchQuery('john s', 'john'), 'john s');
  assert.equal(nextSearchQuery('  ', 'john'), '');
});

test('page window stays inside the total', () => {
  assert.deepEqual(pageWindow({ page: 1, total: 0, limit: 25 }), { start: 0, end: 0 });
  assert.deepEqual(pageWindow({ page: 3, total: 65, limit: 25 }), { start: 51, end: 65 });
  assert.deepEqual(pageWindow({ page: 1, total: 25, limit: 25 }), { start: 1, end: 25 });
  assert.deepEqual(pageWindow({ page: 9, total: 65, limit: 25 }), { start: 0, end: 0 });
});

test('an active filter missing from the facets is still offered', () => {
  const options = [{ value: 'Acme', count: 2 }];
  assert.deepEqual(withCurrentOption(options, 'Globex').map((o) => o.value), ['Globex', 'Acme']);
  assert.equal(withCurrentOption(options, 'Acme'), options);
  assert.equal(withCurrentOption(options, ''), options);
  assert.equal(withCurrentOption(options, '__none__'), options);
});
