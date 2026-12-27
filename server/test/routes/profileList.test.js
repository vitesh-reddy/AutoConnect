/** `GET /api/profiles`: the filters, counts, order and pages of History. */
import { clearTestDb, startTestDb, stopTestDb } from '../../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Profile } from '../../models/Profile.js';
import { startServer } from '../../test-helpers/app.js';
import { person, seed } from '../../test-helpers/people.js';

let app;
let api;

test.before(async () => {
  await startTestDb();
  app = await startServer();
  api = app.api;
});
test.beforeEach(clearTestDb);
test.after(async () => {
  await app.stop();
  await stopTestDb();
});

test('status counts cover every status and add up to the total', async () => {
  await seed('a', 'sent', { sentAt: new Date() });
  await seed('b', 'later');
  await seed('c', 'later');
  await seed('d', 'skipped');
  await seed('e', 'failed');
  await seed('f', 'accepted');
  const { json } = await api('GET', '/api/profiles?status=later');
  assert.deepEqual(json.counts, { all: 6, sent: 1, later: 2, skipped: 1, failed: 1, accepted: 1 });
  assert.equal(json.total, 2);
});

test('every count in History is how many people that choice would list next to the other filters', async () => {
  const at = (company, location) => ({ company, location });
  await seed('a', 'sent', { sentAt: new Date(), ...at('Acme', 'Pune') });
  await seed('b', 'later', at('Acme', 'Pune'));
  await seed('c', 'later', at('Globex', 'Pune'));
  await seed('d', 'later', at('Globex', 'Delhi'));
  await seed('e', 'skipped', { ...at('', 'Pune'), skipNote: 'Acme before' });
  await seed('f', 'failed', at('Acme', ''));
  await seed('g', 'later', at('globex', 'DELHI'));
  const list = async (query) => (await api('GET', `/api/profiles?${new URLSearchParams(query)}`)).json;

  const inPune = await list({ location: 'Pune' });
  assert.equal(inPune.total, 4);
  assert.deepEqual(inPune.counts, { all: 4, sent: 1, later: 2, skipped: 1, failed: 0, accepted: 0 });
  assert.deepEqual(inPune.facets.companies, [
    { value: 'Acme', count: 2 },
    { value: 'Globex', count: 1 },
  ]);
  assert.equal(inPune.facets.blankCompanyCount, 1);
  assert.deepEqual(
    inPune.facets.locations,
    [
      { value: 'Pune', count: 4 },
      { value: 'Delhi', count: 2 },
    ],
    'the other places can still be chosen'
  );
  assert.equal(inPune.facets.blankLocationCount, 1);

  for (const others of [
    {},
    { location: 'Pune' },
    { company: 'Acme' },
    { q: 'acme' },
    { range: 'today' },
    { company: 'Globex', location: 'Pune', range: '7d' },
    { location: '__none__' },
  ]) {
    for (const status of ['all', 'sent', 'accepted', 'later', 'skipped', 'failed']) {
      const { counts, total, facets } = await list({ ...others, status });
      assert.equal(counts[status], total, `${status} with ${JSON.stringify(others)}`);
      for (const { value, count } of facets.locations) {
        assert.equal(
          (await list({ ...others, status, location: value })).total,
          count,
          `${value} with ${JSON.stringify(others)}, ${status}`
        );
      }
    }
  }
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
