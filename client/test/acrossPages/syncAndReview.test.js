import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from '../../test-helpers/app.js';
import { click, decisionGroup, warnsOnClose } from '../../test-helpers/page.js';
import { person, QUEUE_KEY, stagedReview } from '../../test-helpers/people.js';
import { WORDS } from '../../test-helpers/wording.js';

const JOB = 'job_fixture_2';
const ASHA = person('Asha Fixture');
const BRAM = person('Bram Fixture');
const QUEUE = stagedReview(
  { freshProfiles: [ASHA, BRAM] },
  {
    activeQuery: { company: 'Acme', location: 'Pune', role: 'Designer', maxFetch: 50 },
    decisions: {
      [ASHA.profileUrl]: { status: 'send', note: '', saved: false },
      [BRAM.profileUrl]: { status: 'later', note: '', saved: false },
    },
  }
);

const marked = (name) => decisionGroup(name).getByRole('button', { pressed: true }).textContent;

async function runSync({ routes } = {}) {
  const app = await openApp('/connections', {
    session: QUEUE,
    routes: {
      'GET /api/connections': { items: [], total: 0, page: 1, totalPages: 1, counts: { all: 0 }, lastSync: null },
      'POST /api/automation/sync': { jobId: JOB },
      ...routes,
    },
  });
  const savedQueue = sessionStorage.getItem(QUEUE_KEY);
  await click(WORDS.syncNow);
  assert.equal(sessionStorage.getItem(QUEUE_KEY), savedQueue, 'starting a sync changed the saved queue');
  const before = app.requests.length;
  await app.emit('job_done', { type: 'sync', status: 'completed', summary: {}, message: 'Sync finished.' });
  return { app, savedQueue, afterTheRun: () => app.requests.slice(before) };
}

test('a sync leaves the Review queue, its unsaved marks and its saved copy alone', async () => {
  const { app, savedQueue } = await runSync();
  assert.equal(sessionStorage.getItem(QUEUE_KEY), savedQueue);
  assert.equal(warnsOnClose(), true);
  await app.goTo('/review');
  assert.equal(marked(ASHA.name), 'Send');
  assert.equal(marked(BRAM.name), WORDS.later);
});

test('finishing a sync does not do what finishing a send does', async () => {
  // A finished send drops everyone History lists as sent from Review, and reads the send counts again.
  const { app, savedQueue, afterTheRun } = await runSync({
    routes: { 'GET /api/profiles': { items: [ASHA], total: 1, counts: { all: 1 } } },
  });
  assert.deepEqual(
    afterTheRun().filter((request) => !request.startsWith('GET /api/connections')),
    []
  );
  assert.equal(sessionStorage.getItem(QUEUE_KEY), savedQueue);
  await app.goTo('/review');
  assert.equal(marked(ASHA.name), 'Send');
});
