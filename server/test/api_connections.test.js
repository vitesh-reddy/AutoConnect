/** `GET /api/connections` (REQ-F21 rule 23): everyone invited by this app, over real HTTP. */
import { startTestDb, clearTestDb, stopTestDb } from '../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import mongoose from 'mongoose';
import { createApp } from '../index.js';
import { Profile } from '../models/Profile.js';
import { Settings } from '../models/Settings.js';

const url = (slug) => `https://www.linkedin.com/in/${slug}`;
const day = (n) => new Date(Date.UTC(2026, 5, n, 12));
const seed = (slug, status, extra = {}) =>
  Profile.create({ profileUrl: url(slug), name: `Test ${slug}`, status, ...extra });

let server;
async function get(pathname, options) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${pathname}`, options);
  return { status: res.status, json: await res.json() };
}
const list = async (query = '') => (await get(`/api/connections${query}`)).json;
const slugs = ({ items }) => items.map((item) => item.profileUrl.split('/in/')[1]);

test.before(async () => {
  await startTestDb();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});
test.beforeEach(clearTestDb);
test.after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await stopTestDb();
});

/** Two people in every state, plus everyone who must be left out. */
async function seedEveryState() {
  await seed('acc-old', 'accepted', { sentAt: day(9), acceptedAt: day(10), inviteCheckedAt: day(12) });
  await seed('acc-new', 'accepted', { sentAt: day(1), acceptedAt: day(11), inviteCheckedAt: day(12) });
  // An old invitation with no date on record, found by a sync on a page that showed no date either.
  await seed('acc-undated', 'accepted', { inviteCheckedAt: day(12) });
  await seed('pend', 'sent', { sentAt: day(8), inviteState: 'pending', inviteCheckedAt: day(12) });
  await seed('gone', 'sent', { sentAt: day(3), inviteState: 'not_pending', inviteCheckedAt: day(12) });
  await seed('new', 'sent', { sentAt: day(12) });
  await seed('undated', 'sent');

  await seed('already-friend', 'accepted', { acceptedAt: day(5) });
  await seed('waiting', 'later');
  await seed('no-thanks', 'skipped');
  await seed('broken', 'failed');
}

test('rule 23: everyone invited by this app is listed, and nobody else', async () => {
  await seedEveryState();
  const all = await list();
  // Newest invitation first, people without a date last.
  assert.deepEqual(slugs(all), ['new', 'acc-old', 'pend', 'gone', 'acc-new', 'undated', 'acc-undated']);
  assert.equal(all.total, 7);
  assert.deepEqual(all.counts, { all: 7, accepted: 3, pending: 1, not_pending: 1, unchecked: 2 });
  assert.deepEqual([all.page, all.totalPages], [1, 1]);
});

test('rule 23: each state can be shown on its own, and the counts stay the same', async () => {
  await seedEveryState();
  const { counts } = await list();
  for (const [state, expected] of [
    ['accepted', ['acc-new', 'acc-old', 'acc-undated']],
    ['pending', ['pend']],
    ['not_pending', ['gone']],
    ['unchecked', ['new', 'undated']],
  ]) {
    const page = await list(`?state=${state}`);
    assert.deepEqual(slugs(page), expected, state);
    assert.ok(
      page.items.every((item) => item.state === state),
      state
    );
    assert.equal(page.total, expected.length, state);
    assert.deepEqual(page.counts, counts, state);
  }
});

test('an item has exactly the documented fields, also for rows saved before syncing existed', async () => {
  const profileUrl = url('old-row');
  const { insertedId } = await Profile.collection.insertOne({
    profileUrl,
    name: 'Asha Verma',
    headline: 'Designer',
    company: 'TestCo',
    location: 'Pune',
    avatarUrl: '',
    status: 'sent',
    sentAt: day(2),
    skipNote: 'private note',
    createdAt: day(2),
    updatedAt: day(2),
  });
  const { items } = await list();
  assert.deepEqual(items, [
    {
      _id: String(insertedId),
      profileUrl,
      name: 'Asha Verma',
      headline: 'Designer',
      company: 'TestCo',
      location: 'Pune',
      avatarUrl: '',
      state: 'unchecked',
      sentAt: day(2).toISOString(),
      acceptedAt: null,
      inviteCheckedAt: null,
    },
  ]);
});

test('searching looks at name, headline and company, and the counts follow the search', async () => {
  await seed('a', 'sent', { name: 'Asha Verma', sentAt: day(3) });
  await seed('b', 'sent', { headline: 'Works with ASHA daily', sentAt: day(2), inviteState: 'pending' });
  await seed('c', 'accepted', { company: 'Asha Labs', sentAt: day(1) });
  await seed('d', 'sent', { location: 'Asha Nagar', sentAt: day(4) });

  const found = await list('?q=%20asha%20');
  assert.deepEqual(slugs(found), ['a', 'b', 'c']);
  assert.deepEqual(found.counts, { all: 3, accepted: 1, pending: 1, not_pending: 0, unchecked: 1 });

  const pending = await list('?q=asha&state=pending');
  assert.deepEqual(slugs(pending), ['b']);
  assert.equal(pending.total, 1);
  assert.deepEqual(pending.counts, found.counts);

  assert.deepEqual((await list('?q=nobody')).counts, { all: 0, accepted: 0, pending: 0, not_pending: 0, unchecked: 0 });
});

test('special characters in a search are plain text', async () => {
  await seed('plus', 'sent', { company: 'C++ (Labs) [x]' });
  await seed('other', 'sent', { company: 'Cxx' });
  for (const q of ['C++', '(labs)', '[x]', '(']) {
    assert.deepEqual(slugs(await list(`?q=${encodeURIComponent(q)}`)), ['plus'], q);
  }
  assert.deepEqual(slugs(await list('?q=.*')), []);
  assert.deepEqual(slugs(await list('?q=%00zzz')), [], 'MongoDB refuses a null character in a pattern');
});

test('pages neither repeat nor drop people who share a date', async () => {
  for (let i = 0; i < 7; i++) await seed(`p${i}`, 'sent', { sentAt: day(1) });
  const pages = await Promise.all([1, 2, 3, 4].map((page) => list(`?limit=3&page=${page}`)));
  assert.deepEqual(
    pages.map((p) => p.items.length),
    [3, 3, 1, 0]
  );
  assert.equal(new Set(pages.flatMap(slugs)).size, 7);
  assert.deepEqual([pages[1].total, pages[1].page, pages[1].totalPages], [7, 2, 3]);
});

test('unusable parameters fall back to the defaults', async () => {
  for (let i = 0; i < 30; i++) await seed(`p${i}`, 'sent', { sentAt: day(1) });
  for (const query of ['?state=nonsense&page=abc&limit=xyz', '?state=constructor&page=-3&limit=0', '?page=0']) {
    const page = await list(query);
    assert.deepEqual([page.items.length, page.total, page.page, page.totalPages], [25, 30, 1, 2], query);
  }
  assert.equal((await list('?limit=5000')).items.length, 30, 'the limit is capped, not refused');
  const far = await get('/api/connections?page=99999999999999999999');
  assert.deepEqual([far.status, far.json.items], [200, []]);
});

test('rule 22: the last sync is returned here and never by /api/settings', async () => {
  assert.equal((await list()).lastSync, null, 'no settings saved yet');
  await get('/api/settings');
  assert.equal((await list()).lastSync, null, 'never synced');

  const lastSync = {
    finishedAt: day(12),
    status: 'completed',
    message: 'Sync finished. 3 newly accepted.',
    totalCount: 9,
    acceptedCount: 3,
    pendingCount: 4,
    notPendingCount: 1,
    uncheckedCount: 1,
    invitationsRead: 13,
    connectionsRead: 214,
    invitationsList: 'complete',
    connectionsList: 'partial',
  };
  await Settings.updateOne({ key: 'global' }, { $set: { lastSync } });
  assert.deepEqual((await list()).lastSync, { ...lastSync, finishedAt: day(12).toISOString() });

  const fields = ['dailySoftLimit', 'defaultMaxFetch', 'maxDelaySec', 'minDelaySec'];
  assert.deepEqual(Object.keys((await get('/api/settings')).json).sort(), fields);
  const put = await get('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ defaultMaxFetch: 40, lastSync: null }),
  });
  assert.equal(put.status, 200);
  assert.deepEqual(Object.keys(put.json).sort(), fields);
  assert.equal((await list()).lastSync.totalCount, 9, 'saving settings keeps the last sync');
});

// Last on purpose: the tests above need the connection.
test('without a database every route that needs it answers 503 and says where to look', async () => {
  await mongoose.disconnect();
  for (const path of ['connections', 'runs', 'settings', 'profiles', 'automation/daily-count']) {
    const { status, json } = await get(`/api/${path}`);
    assert.deepEqual([status, json.code], [503, 'DB_DISCONNECTED'], path);
    assert.equal(json.error, 'The database is not connected. Check your internet connection, then try again.', path);
  }
});
