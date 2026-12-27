import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDateGroupLabel, formatDateTime, formatSearchTag, runStatus } from '../src/pages/lib/format.js';

test('missing or broken dates never print Invalid Date', () => {
  for (const value of [null, undefined, '', 'not a date']) {
    assert.equal(formatDateTime(value), 'Date not known');
    assert.equal(formatDateGroupLabel(value), 'Date not known');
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
  assert.equal(formatSearchTag({ company: 'Acme', location: '', role: 'Tester' }), 'Acme, Tester');
  assert.equal(formatSearchTag(null), '');
  assert.equal(formatSearchTag(undefined), '');
});

test('run status reads as words', () => {
  assert.deepEqual(runStatus('completed'), { text: 'Finished', isProblem: false });
  assert.deepEqual(runStatus('rate_limited'), { text: 'Stopped by a LinkedIn limit', isProblem: true });
  assert.deepEqual(runStatus('some_new_status'), { text: 'some new status', isProblem: false });
  assert.equal(runStatus(undefined).text, 'Status not known');
});
