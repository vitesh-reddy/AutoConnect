import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import { createApp } from '../index.js';
import { connectDb, disconnectDb, getDbState } from '../config/db.js';
import { jobManager } from '../services/jobManager.js';
import { Settings } from '../models/Settings.js';

let server;
let baseUrl;
let dbReady = false;

test.before(async () => {
  dbReady = await connectDb();
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await jobManager.abortActiveJob();
  if (server) await new Promise((resolve) => server.close(resolve));
  await disconnectDb();
});

async function apiFetch(pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    ...options,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* HTML or SSE */ }
  return { status: res.status, headers: res.headers, text, json };
}

test('health, SPA serving, JSON 404, and CORS guards', async () => {
  const health = await apiFetch('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');
  assert.equal(health.json.db, dbReady ? 'connected' : 'disconnected');
  assert.equal(typeof health.json.browserReady, 'boolean');

  const spa = await apiFetch('/');
  assert.equal(spa.status, 200);
  assert.match(spa.text, /<title>AutoConnect\b[^<]*<\/title>/);

  const missingApi = await apiFetch('/api/does-not-exist');
  assert.equal(missingApi.status, 404);
  assert.equal(missingApi.json.code, 'NOT_FOUND');

  const badCors = await apiFetch('/api/health', { headers: { Origin: 'http://evil.example' } });
  assert.equal(badCors.status, 403);
  assert.equal(badCors.json.code, 'CORS_ORIGIN_DENIED');
});

test('all route validation, 409 lock, SSE, CRUD, and pagination branches against MongoDB Atlas', async (t) => {
  if (!dbReady || getDbState() !== 'connected') {
    t.skip('MongoDB Atlas unavailable in this environment');
    return;
  }

  // Backup settings so we leave Atlas untouched.
  const originalSettings = await Settings.findOne({ key: 'global' }).lean();
  let createdProfileId = null;

  try {
    // --- Settings ---
    const got = await apiFetch('/api/settings');
    assert.equal(got.status, 200);

    const badSettings = [
      [],
      { defaultMaxFetch: 0 },
      { defaultMaxFetch: 151 },
      { minDelaySec: 4 },
      { maxDelaySec: 301 },
      { minDelaySec: 50, maxDelaySec: 20 },
      { dailySoftLimit: 250 },
      { defaultMaxFetch: 12.5 },
    ];
    for (const payload of badSettings) {
      const r = await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
      assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }

    const updated = await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ defaultMaxFetch: 42 }) });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.defaultMaxFetch, 42);

    // --- Automation validation & missing job 404s ---
    const fetchInvalid = [
      {},
      { company: '  ', location: '', role: '' },
      { company: 'Google', mode: 'XOR' },
      { company: 'Google', companyLocationOp: 'NAND' },
      { company: 'Google', maxFetch: 0 },
      { company: 'Google', maxFetch: 151 },
      { company: 'Google', maxFetch: 10.5 },
    ];
    for (const payload of fetchInvalid) {
      const r = await apiFetch('/api/automation/fetch', { method: 'POST', body: JSON.stringify(payload) });
      assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }

    assert.equal((await apiFetch('/api/automation/send', { method: 'POST', body: JSON.stringify({}) })).status, 400);
    assert.equal(
      (await apiFetch('/api/automation/send', {
        method: 'POST',
        body: JSON.stringify({ selectedProfiles: [{ profileUrl: 'https://example.com/nope', name: 'Bad' }] }),
      })).status,
      400
    );

    assert.equal((await apiFetch('/api/automation/stream/missing-id')).status, 404);
    assert.equal((await apiFetch('/api/automation/resume/missing-id', { method: 'POST' })).status, 404);
    assert.equal((await apiFetch('/api/automation/abort/missing-id', { method: 'POST' })).status, 404);

    // --- 409 lock + pause/resume + abort ---
    const locked = jobManager.startJob({
      type: 'fetch',
      runner: async ({ signal, emit }) => {
        emit('fetch_progress', { collected: 1, target: 1, page: 1 });
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      },
    });
    assert.equal(
      (await apiFetch('/api/automation/fetch', { method: 'POST', body: JSON.stringify({ company: 'Google' }) })).status,
      409
    );
    assert.equal(
      (await apiFetch('/api/automation/send', {
        method: 'POST',
        body: JSON.stringify({ selectedProfiles: [{ profileUrl: 'https://www.linkedin.com/in/x', name: 'X' }] }),
      })).status,
      409
    );
    assert.equal((await apiFetch(`/api/automation/resume/${locked.jobId}`, { method: 'POST' })).status, 409);
    assert.equal((await apiFetch(`/api/automation/abort/${locked.jobId}`, { method: 'POST' })).status, 200);
    await jobManager.abortActiveJob();

    // --- Daily count & Runs ---
    const daily = await apiFetch('/api/automation/daily-count');
    assert.equal(daily.status, 200);
    assert.equal(typeof daily.json.sentLast24h, 'number');
    assert.equal(typeof daily.json.dailySoftLimit, 'number');

    const runs = await apiFetch('/api/runs?limit=5');
    assert.equal(runs.status, 200);
    assert.ok(Array.isArray(runs.json.items));

    // --- Profiles CRUD & search edge cases ---
    assert.equal((await apiFetch('/api/profiles/skip-batch', { method: 'POST', body: JSON.stringify({}) })).status, 400);
    const longNote = 'x'.repeat(550);
    const sb = await apiFetch('/api/profiles/skip-batch', {
      method: 'POST',
      body: JSON.stringify({
        skippedProfiles: [
          {
            profileUrl: 'https://in.linkedin.com/in/__Branch-Test-User__/?foo=bar',
            name: 'Branch [Test] User',
            headline: 'QA Engineer',
            company: 'TestCo',
            location: 'Hyderabad',
            skipNote: longNote,
          },
        ],
        searchContext: { company: 'TestCo', mode: 'AND' },
      }),
    });
    assert.equal(sb.status, 200);
    assert.equal(sb.json.savedCount, 1);

    // Search with regex metacharacters `[Test]` must not throw.
    const searched = await apiFetch('/api/profiles?status=skipped&q=' + encodeURIComponent('[Test]'));
    assert.equal(searched.status, 200);
    assert.equal(searched.json.items.length, 1);
    const item = searched.json.items[0];
    createdProfileId = item._id;
    assert.equal(item.profileUrl, 'https://www.linkedin.com/in/__branch-test-user__');
    assert.equal(item.skipNote.length, 500);

    // Status counts sum cleanly (including `later`)
    assert.equal(
      searched.json.counts.all,
      searched.json.counts.sent +
        searched.json.counts.later +
        searched.json.counts.skipped +
        searched.json.counts.failed +
        searched.json.counts.accepted
    );

    // Save-decisions validation + persisting `later` & transitioning skipped -> later clears skipNote
    assert.equal((await apiFetch('/api/profiles/save-decisions', { method: 'POST', body: JSON.stringify({}) })).status, 400);
    const savedDec = await apiFetch('/api/profiles/save-decisions', {
      method: 'POST',
      body: JSON.stringify({
        laterProfiles: [
          {
            profileUrl: 'https://www.linkedin.com/in/__branch-test-user__',
            name: 'Branch [Test] User',
            headline: 'QA Engineer',
            company: 'TestCo',
            location: 'Hyderabad',
          },
        ],
        skippedProfiles: [],
        searchContext: { company: 'TestCo', mode: 'AND' },
      }),
    });
    assert.equal(savedDec.status, 200);
    assert.equal(savedDec.json.savedLaterCount, 1);
    assert.equal(savedDec.json.savedSkippedCount, 0);

    const laterList = await apiFetch('/api/profiles?status=later&q=' + encodeURIComponent('[Test]'));
    assert.equal(laterList.status, 200);
    assert.equal(laterList.json.items.length, 1);
    assert.equal(laterList.json.items[0].skipNote, '');

    // Transition back later -> skipped via PATCH
    const toSkip = await apiFetch(`/api/profiles/${createdProfileId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'skipped', skipNote: 'Moved back' }),
    });
    assert.equal(toSkip.status, 200);
    assert.equal(toSkip.json.status, 'skipped');
    assert.equal(toSkip.json.skipNote, 'Moved back');

    // Invalid IDs & >500-char PATCH validation
    assert.equal((await apiFetch('/api/profiles/not-an-id', { method: 'PATCH', body: JSON.stringify({ skipNote: 'hi' }) })).status, 400);
    assert.equal((await apiFetch('/api/profiles/000000000000000000000000', { method: 'PATCH', body: JSON.stringify({ skipNote: 'hi' }) })).status, 404);
    assert.equal((await apiFetch(`/api/profiles/${createdProfileId}`, { method: 'PATCH', body: JSON.stringify({ skipNote: 'y'.repeat(501) }) })).status, 400);

    const patched = await apiFetch(`/api/profiles/${createdProfileId}`, { method: 'PATCH', body: JSON.stringify({ skipNote: 'Updated note' }) });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.skipNote, 'Updated note');

    assert.equal((await apiFetch('/api/profiles/not-an-id', { method: 'DELETE' })).status, 400);
    assert.equal((await apiFetch('/api/profiles/000000000000000000000000', { method: 'DELETE' })).status, 404);

    const deleted = await apiFetch(`/api/profiles/${createdProfileId}`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.json.deleted, true);
    createdProfileId = null;

    // --- Bulk update & delete (must skip sent/accepted records) ---
    assert.equal((await apiFetch('/api/profiles/bulk-update', { method: 'POST', body: JSON.stringify({}) })).status, 400);
    assert.equal((await apiFetch('/api/profiles/bulk-update', { method: 'POST', body: JSON.stringify({ ids: ['bad'], status: 'later' }) })).status, 400);
    assert.equal((await apiFetch('/api/profiles/bulk-update', { method: 'POST', body: JSON.stringify({ ids: ['000000000000000000000000'], status: 'sent' }) })).status, 400);
    assert.equal((await apiFetch('/api/profiles/bulk-delete', { method: 'POST', body: JSON.stringify({}) })).status, 400);

    const bulkSeed = await apiFetch('/api/profiles/save-decisions', {
      method: 'POST',
      body: JSON.stringify({
        laterProfiles: [
          { profileUrl: 'https://www.linkedin.com/in/__bulk-test-1__', name: 'Bulk One', company: 'BulkCo' },
          { profileUrl: 'https://www.linkedin.com/in/__bulk-test-2__', name: 'Bulk Two', company: 'BulkCo' },
        ],
        skippedProfiles: [],
        searchContext: { company: 'BulkCo', mode: 'AND' },
      }),
    });
    assert.equal(bulkSeed.status, 200);
    const bulkListed = await apiFetch('/api/profiles?status=later&company=BulkCo');
    assert.equal(bulkListed.json.items.length, 2);
    const bulkIds = bulkListed.json.items.map((row) => row._id);

    const bulkSkip = await apiFetch('/api/profiles/bulk-update', {
      method: 'POST',
      body: JSON.stringify({ ids: bulkIds, status: 'skipped', skipNote: 'Bulk reason' }),
    });
    assert.equal(bulkSkip.status, 200);
    assert.equal(bulkSkip.json.updatedCount, 2);

    const bulkVerifySkipped = await apiFetch('/api/profiles?status=skipped&company=BulkCo');
    assert.equal(bulkVerifySkipped.json.items.length, 2);
    assert.equal(bulkVerifySkipped.json.items[0].skipNote, 'Bulk reason');

    const bulkLater = await apiFetch('/api/profiles/bulk-update', {
      method: 'POST',
      body: JSON.stringify({ ids: bulkIds, status: 'later' }),
    });
    assert.equal(bulkLater.status, 200);
    assert.equal(bulkLater.json.updatedCount, 2);

    // Ensure bulk-delete cannot remove a `sent` record even if its ID is supplied.
    const anySent = await apiFetch('/api/profiles?status=sent&limit=1');
    const guardIds = anySent.json.items.length > 0 ? [...bulkIds, anySent.json.items[0]._id] : bulkIds;
    const bulkDel = await apiFetch('/api/profiles/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids: guardIds }),
    });
    assert.equal(bulkDel.status, 200);
    assert.equal(bulkDel.json.deletedCount, 2);
    if (anySent.json.items.length > 0) {
      const stillThere = await apiFetch(`/api/profiles?status=sent&q=${encodeURIComponent(anySent.json.items[0].name)}`);
      assert.ok(stillThere.json.items.some((r) => r._id === anySent.json.items[0]._id));
    }
  } finally {
    if (createdProfileId) {
      await apiFetch(`/api/profiles/${createdProfileId}`, { method: 'DELETE' }).catch(() => {});
    }
    const leftoverBulk = await apiFetch('/api/profiles?company=BulkCo').catch(() => null);
    if (leftoverBulk?.json?.items?.length) {
      await apiFetch('/api/profiles/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: leftoverBulk.json.items.map((r) => r._id) }),
      }).catch(() => {});
    }
    if (originalSettings) {
      await Settings.updateOne(
        { key: 'global' },
        {
          $set: {
            defaultMaxFetch: originalSettings.defaultMaxFetch,
            minDelaySec: originalSettings.minDelaySec,
            maxDelaySec: originalSettings.maxDelaySec,
            dailySoftLimit: originalSettings.dailySoftLimit,
          },
        }
      );
    }
  }
});
