/** Saving choices about people, and changing or removing them in History. */
import { clearTestDb, startTestDb, stopTestDb } from '../../test-helpers/db.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Profile } from '../../models/Profile.js';
import { startServer } from '../../test-helpers/app.js';
import { person, seed, url } from '../../test-helpers/people.js';

const MISSING_ID = '000000000000000000000000';
const reload = (doc) => Profile.findById(doc._id).lean();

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

test('save-decisions needs a decision, and moving a skipped profile to later clears its note', async () => {
  assert.equal((await api('POST', '/api/profiles/save-decisions', {})).status, 400);

  await seed('undecided', 'skipped', { skipNote: 'Old reason' });
  const saved = await api('POST', '/api/profiles/save-decisions', {
    laterProfiles: [person('undecided')],
    skippedProfiles: [],
    searchContext: { company: 'TestCo', mode: 'AND' },
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json, { savedLaterCount: 1, savedSkippedCount: 0 });

  const later = await api('GET', '/api/profiles?status=later');
  assert.equal(later.json.items.length, 1);
  assert.equal(later.json.items[0].skipNote, '');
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

test('skip-batch normalises URLs, trims long notes and is searchable with regex characters', async () => {
  assert.equal((await api('POST', '/api/profiles/skip-batch', {})).status, 400);

  const saved = await api('POST', '/api/profiles/skip-batch', {
    skippedProfiles: [
      person('ignored', {
        profileUrl: 'https://in.linkedin.com/in/__Branch-Test-User__/?foo=bar',
        name: 'Branch [Test] User',
        skipNote: 'x'.repeat(550),
      }),
    ],
    searchContext: { company: 'TestCo', mode: 'AND' },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.savedCount, 1);

  const searched = await api('GET', `/api/profiles?status=skipped&q=${encodeURIComponent('[Test]')}`);
  assert.equal(searched.status, 200);
  assert.equal(searched.json.items.length, 1);
  assert.equal(searched.json.items[0].profileUrl, 'https://www.linkedin.com/in/__branch-test-user__');
  assert.equal(searched.json.items[0].skipNote.length, 500);
});

test('pictures of mutual connections that are not text are dropped, and the people are still saved', async () => {
  const mutualAvatars = [{ src: 'x' }, 'https://media.licdn.com/m1.jpg', null];
  const saved = await api('POST', '/api/profiles/skip-batch', {
    skippedProfiles: [person('a', { mutualAvatars }), person('b')],
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.savedCount, 2);
  const stored = await Profile.findOne({ profileUrl: person('a').profileUrl }).lean();
  assert.deepEqual(stored.mutualAvatars, ['https://media.licdn.com/m1.jpg']);
});

test('PATCH moves a later profile to skipped, edits its note and validates input', async () => {
  const doc = await seed('patch-me', 'later');

  const toSkip = await api('PATCH', `/api/profiles/${doc._id}`, { status: 'skipped', skipNote: 'Moved back' });
  assert.equal(toSkip.status, 200);
  assert.equal(toSkip.json.status, 'skipped');
  assert.equal(toSkip.json.skipNote, 'Moved back');

  const patched = await api('PATCH', `/api/profiles/${doc._id}`, { skipNote: 'Updated note' });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.skipNote, 'Updated note');

  assert.equal((await api('PATCH', '/api/profiles/not-an-id', { skipNote: 'hi' })).status, 400);
  assert.equal((await api('PATCH', `/api/profiles/${MISSING_ID}`, { skipNote: 'hi' })).status, 404);
  assert.equal((await api('PATCH', `/api/profiles/${doc._id}`, { skipNote: 'y'.repeat(501) })).status, 400);
  assert.equal((await Profile.findById(doc._id)).skipNote, 'Updated note');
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

test('DELETE un-skips a profile and validates its id', async () => {
  const doc = await seed('unskip-me', 'skipped');
  assert.equal((await api('DELETE', '/api/profiles/not-an-id')).status, 400);
  assert.equal((await api('DELETE', `/api/profiles/${MISSING_ID}`)).status, 404);

  const deleted = await api('DELETE', `/api/profiles/${doc._id}`);
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.json, { deleted: true, id: String(doc._id) });
  assert.equal(await Profile.countDocuments(), 0);
});

test('bulk routes validate ids and target status', async () => {
  assert.equal((await api('POST', '/api/profiles/bulk-update', {})).status, 400);
  assert.equal((await api('POST', '/api/profiles/bulk-update', { ids: ['bad'], status: 'later' })).status, 400);
  assert.equal((await api('POST', '/api/profiles/bulk-update', { ids: [MISSING_ID], status: 'sent' })).status, 400);
  assert.equal((await api('POST', '/api/profiles/bulk-delete', {})).status, 400);
});

test('bulk update moves profiles between later and skipped', async () => {
  const docs = [await seed('bulk-1', 'later'), await seed('bulk-2', 'later')];
  const ids = docs.map((d) => String(d._id));

  const skip = await api('POST', '/api/profiles/bulk-update', { ids, status: 'skipped', skipNote: 'Bulk reason' });
  assert.equal(skip.status, 200);
  assert.equal(skip.json.updatedCount, 2);
  const skipped = await api('GET', '/api/profiles?status=skipped&company=TestCo');
  assert.deepEqual(
    skipped.json.items.map((r) => r.skipNote),
    ['Bulk reason', 'Bulk reason']
  );

  const later = await api('POST', '/api/profiles/bulk-update', { ids, status: 'later' });
  assert.equal(later.status, 200);
  assert.equal(later.json.updatedCount, 2);
  assert.equal(await Profile.countDocuments({ status: 'later', skipNote: '' }), 2);
});

test('bulk update and delete never touch sent or accepted profiles', async () => {
  const later = await seed('bulk-later', 'later');
  const failed = await seed('bulk-failed', 'failed');
  const sent = await seed('bulk-sent', 'sent', { sentAt: new Date() });
  const accepted = await seed('bulk-accepted', 'accepted', { acceptedAt: new Date() });
  const ids = [later, failed, sent, accepted].map((d) => String(d._id));

  const updated = await api('POST', '/api/profiles/bulk-update', { ids, status: 'skipped' });
  assert.equal(updated.json.updatedCount, 2);
  const deleted = await api('POST', '/api/profiles/bulk-delete', { ids });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.json.deletedCount, 2);

  const left = await Profile.find().sort({ status: 1 }).lean();
  assert.deepEqual(
    left.map((p) => p.status),
    ['accepted', 'sent']
  );
});
