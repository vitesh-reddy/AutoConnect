/** `/api/profiles` and `/api/settings` edge cases: protected statuses, bad input, paging and filters. */
import { startTestDb, clearTestDb, stopTestDb } from '../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import { createApp } from '../index.js';
import { JobManager } from '../services/jobManager.js';
import { Profile } from '../models/Profile.js';
import { Settings } from '../models/Settings.js';

const url = (slug) => `https://www.linkedin.com/in/${slug}`;
const person = (slug, extra = {}) => ({ profileUrl: url(slug), name: `Test ${slug}`, company: 'TestCo', ...extra });
const seed = (slug, status, extra = {}) => Profile.create({ ...person(slug), status, ...extra });
const reload = (doc) => Profile.findById(doc._id).lean();

let server;
let base;

async function api(method, pathname, body) {
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

test.before(async () => {
  await startTestDb();
  server = http.createServer(createApp({ jobs: new JobManager() }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(clearTestDb);
test.after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await stopTestDb();
});

for (const status of ['sent', 'accepted']) {
  test(`a "${status}" row cannot be moved to another status or removed`, async () => {
    const doc = await seed('invited', status, { sentAt: new Date() });
    for (const next of ['later', 'skipped']) {
      const moved = await api('PATCH', `/api/profiles/${doc._id}`, { status: next, skipNote: 'x' });
      assert.equal(moved.status, 409, next);
      assert.equal(moved.json.code, 'STATUS_LOCKED');
    }
    const removed = await api('DELETE', `/api/profiles/${doc._id}`);
    assert.equal(removed.status, 409);
    assert.equal(removed.json.code, 'STATUS_LOCKED');

    const after = await reload(doc);
    assert.equal(after.status, status);
    assert.equal(after.skipNote, '');
  });
}

test('later, failed and skipped rows can be moved and removed', async () => {
  for (const status of ['later', 'failed', 'skipped']) {
    const doc = await seed(`p-${status}`, status, { errorReason: status === 'failed' ? 'Timed out' : null });
    const moved = await api('PATCH', `/api/profiles/${doc._id}`, { status: 'later' });
    assert.equal(moved.status, 200, status);
    assert.equal(moved.json.status, 'later');
    assert.equal(moved.json.errorReason, null);
    assert.equal((await api('DELETE', `/api/profiles/${doc._id}`)).status, 200, status);
    assert.equal(await reload(doc), null);
  }
});

test('save-decisions and skip-batch never replace an invitation, and count only what they saved', async () => {
  await seed('invited', 'sent', { sentAt: new Date() });
  await seed('connected', 'accepted');
  const both = [person('invited'), person('connected')];

  const saved = await api('POST', '/api/profiles/save-decisions', {
    laterProfiles: [...both, person('later')],
    skippedProfiles: [...both, person('skipped')],
  });
  assert.deepEqual(saved.json, { savedLaterCount: 1, savedSkippedCount: 1 });
  const skipped = await api('POST', '/api/profiles/skip-batch', { skippedProfiles: both });
  assert.deepEqual(skipped.json, { savedCount: 0 });

  const rows = await Profile.find().sort({ profileUrl: 1 }).lean();
  assert.deepEqual(
    rows.map((r) => [r.profileUrl, r.status]),
    [
      [url('connected'), 'accepted'],
      [url('invited'), 'sent'],
      [url('later'), 'later'],
      [url('skipped'), 'skipped'],
    ]
  );
});

test('unusable entries in saved decisions are ignored instead of crashing the request', async () => {
  const saved = await api('POST', '/api/profiles/save-decisions', {
    laterProfiles: [null, 'text', 7, person('ok')],
    skippedProfiles: [null],
    searchContext: null,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.deepEqual(saved.json, { savedLaterCount: 1, savedSkippedCount: 0 });
});

test('a PATCH with nothing to change, or an unknown status, is refused and leaves the row alone', async () => {
  const doc = await seed('p1', 'later');
  for (const [body, code] of [
    [{}, 'EMPTY_UPDATE'],
    [{ name: 'Other' }, 'EMPTY_UPDATE'],
    [{ status: 'sent' }, 'INVALID_STATUS'],
    [{ status: 'nonsense', skipNote: 'x' }, 'INVALID_STATUS'],
  ]) {
    const res = await api('PATCH', `/api/profiles/${doc._id}`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.json.code, code);
  }
  assert.deepEqual(await reload(doc), doc.toObject());
});

test('a null note clears the note, one at a time or in bulk', async () => {
  const one = await seed('one', 'skipped', { skipNote: 'Wrong city' });
  const two = await seed('two', 'skipped', { skipNote: 'Recruiter' });

  assert.equal((await api('PATCH', `/api/profiles/${one._id}`, { skipNote: null })).status, 200);
  const bulk = await api('POST', '/api/profiles/bulk-update', { ids: [two._id], status: 'skipped', skipNote: null });
  assert.equal(bulk.status, 200);

  assert.deepEqual([(await reload(one)).skipNote, (await reload(two)).skipNote], ['', '']);
});

test('paging through rows with the same date shows every row exactly once', async () => {
  const at = new Date('2026-01-05T10:00:00Z');
  await Profile.collection.insertMany(
    Array.from({ length: 130 }, (_, i) => ({
      ...person(`p${i}`, { name: 'Same Name' }),
      status: i % 2 ? 'later' : 'skipped',
      createdAt: at,
      updatedAt: at,
    }))
  );
  for (const sort of ['newest', 'oldest', 'name_asc', 'company_asc']) {
    for (const [status, total] of [
      ['all', 130],
      ['later', 65],
    ]) {
      const seen = [];
      for (let page = 1; page <= Math.ceil(total / 25); page++) {
        const res = await api('GET', `/api/profiles?sort=${sort}&status=${status}&page=${page}`);
        seen.push(...res.json.items.map((item) => item.profileUrl));
      }
      assert.equal(new Set(seen).size, total, `${sort}/${status}`);
      assert.equal(seen.length, total);
    }
  }
});

test('sorting and the date filter use the date History shows for each status', async () => {
  const now = Date.now();
  const daysAgo = (n) => new Date(now - n * 24 * 60 * 60 * 1000);
  // Imported rows all get the import time as updatedAt, whenever the invitation was sent.
  const rows = [
    { ...person('sent-old'), status: 'sent', sentAt: daysAgo(40), updatedAt: daysAgo(0) },
    { ...person('sent-recent'), status: 'sent', sentAt: daysAgo(2), updatedAt: daysAgo(0) },
    {
      ...person('accepted-recent'),
      status: 'accepted',
      sentAt: daysAgo(50),
      acceptedAt: daysAgo(1),
      updatedAt: daysAgo(0),
    },
    { ...person('accepted-undated'), status: 'accepted', sentAt: daysAgo(50), acceptedAt: null, updatedAt: daysAgo(4) },
    { ...person('later'), status: 'later', sentAt: null, updatedAt: daysAgo(3) },
  ];
  await Profile.collection.insertMany(rows);

  const slugs = async (query) =>
    (await api('GET', `/api/profiles?${query}`)).json.items.map((item) => item.profileUrl.split('/').pop());
  const newest = ['accepted-recent', 'sent-recent', 'later', 'accepted-undated', 'sent-old'];
  assert.deepEqual(await slugs('sort=newest'), newest);
  assert.deepEqual(await slugs('sort=oldest'), [...newest].reverse());

  const week = (await api('GET', '/api/profiles?range=7d')).json;
  assert.equal(week.total, 4);
  assert.deepEqual(await slugs('range=7d'), newest.slice(0, 4));
  assert.equal(
    Object.keys(week.items[0]).some((key) => key.startsWith('shown')),
    false,
    'no helper field is returned'
  );
});

test('odd paging and sorting values fall back to something usable', async () => {
  await Promise.all(['a', 'b', 'c'].map((slug) => seed(slug, 'later')));
  for (const [query, page, count] of [
    ['page=0', 1, 3],
    ['page=-4', 1, 3],
    ['page=abc', 1, 3],
    ['limit=0', 1, 3],
    ['limit=-1', 1, 1],
    ['limit=100000', 1, 3],
    ['sort=constructor', 1, 3],
    ['sort=__proto__', 1, 3],
    ['page=2&page=3', 2, 0],
  ]) {
    const res = await api('GET', `/api/profiles?${query}`);
    assert.equal(res.status, 200, `${query}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.page, page, query);
    assert.equal(res.json.items.length, count, query);
  }
  for (const page of ['99999999999999999999', '9007199254740991']) {
    const res = await api('GET', `/api/profiles?page=${page}`);
    assert.equal(res.status, 200, `${page}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.items.length, 0);
    assert.equal(res.json.total, 3);
  }
});

test('filters are treated as plain text, never as query operators or patterns', async () => {
  await seed('plain', 'later', { company: 'Acme' });
  await seed('regex', 'skipped', { company: 'A.*(e' });
  const total = async (query) => (await api('GET', `/api/profiles?${query}`)).json.total;

  assert.equal(await total('company=A.*'), 0);
  assert.equal(await total(`company=${encodeURIComponent('A.*(e')}`), 1);
  assert.equal(await total(`q=${encodeURIComponent('.*')}`), 1);
  assert.equal(await total('company[$ne]=Acme'), 0);
  assert.equal(await total('q[$regex]=.'), 0);
  assert.equal(await total('status[$ne]=later'), 2, 'an unknown status means "all"');
  for (const field of ['q', 'company', 'location']) {
    assert.equal(await total(`${field}=%00zzz`), 0, `${field}: MongoDB refuses a null character in a pattern`);
  }
});

test('settings accept whole numbers only', async () => {
  for (const bad of [true, [20], '', ' ', null, {}, 20.5, '20abc', 0]) {
    const res = await api('PUT', '/api/settings', { dailySoftLimit: bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.json.code, 'INVALID_SETTINGS');
  }
  assert.equal((await api('GET', '/api/settings')).json.dailySoftLimit, 60);
  assert.equal((await api('PUT', '/api/settings', { dailySoftLimit: '45' })).json.dailySoftLimit, 45);
});

test('many first requests at once create one settings document', async () => {
  const responses = await Promise.all(Array.from({ length: 25 }, () => api('GET', '/api/settings')));
  assert.deepEqual([...new Set(responses.map((r) => r.status))], [200]);
  assert.equal(await Settings.countDocuments(), 1);
});
