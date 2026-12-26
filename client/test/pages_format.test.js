import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDateGroupLabel, formatDateTime, formatRunStatus, formatSearchTag } from '../src/pages/lib/format.js';
import { sendProgressView } from '../src/pages/lib/activityProgress.js';

test('missing or broken dates never print Invalid Date', () => {
  for (const value of [null, undefined, '', 'not a date']) {
    assert.equal(formatDateTime(value), '—');
    assert.equal(formatDateGroupLabel(value), 'Unknown date');
  }
});

test('date groups follow the local calendar day, not 24 hour blocks', () => {
  const now = new Date(2026, 2, 10, 0, 5);
  assert.equal(formatDateGroupLabel(new Date(2026, 2, 10, 0, 1), now), 'Today');
  assert.equal(formatDateGroupLabel(new Date(2026, 2, 9, 23, 59), now), 'Yesterday');
  assert.equal(formatDateGroupLabel(new Date(2026, 2, 8, 23, 59), now), '08 Mar 2026');
});

test('search tag falls back to the fields and tolerates a missing search', () => {
  assert.equal(formatSearchTag({ queryPreview: 'Acme AND Pune', company: 'x' }), 'Acme AND Pune');
  assert.equal(formatSearchTag({ company: 'Acme', location: '', role: 'Tester' }), 'Acme · Tester');
  assert.equal(formatSearchTag(null), '—');
  assert.equal(formatSearchTag(undefined), '—');
});

test('run status reads as words', () => {
  assert.equal(formatRunStatus('rate_limited'), 'rate limited');
  assert.equal(formatRunStatus(undefined), '');
});

test('progress leaves out the profile still being visited', () => {
  assert.deepEqual(sendProgressView({ index: 1, total: 4, state: 'visiting' }), { done: 0, total: 4, pct: 0 });
  assert.deepEqual(sendProgressView({ index: 3, total: 4, state: 'visiting' }), { done: 2, total: 4, pct: 50 });
  assert.deepEqual(sendProgressView({ index: 4, total: 4, state: 'failed' }), { done: 4, total: 4, pct: 100 });
  assert.deepEqual(sendProgressView(null), { done: 0, total: 0, pct: 0 });
});
