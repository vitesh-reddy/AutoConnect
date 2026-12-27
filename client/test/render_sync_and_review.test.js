import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from '../test-helpers/app.js';
import { WORDS } from '../test-helpers/wording.js';
import { act, fireEvent, screen, within } from '@testing-library/react';

const JOB = 'job_fixture_2';
const QUEUE_KEY = 'autoconnect_staged_review_v1';
const staged = (name) => ({
  name,
  profileUrl: `https://www.linkedin.com/in/${name.toLowerCase().replace(' ', '-')}`,
  headline: 'Designer',
});
const ASHA = staged('Asha Fixture');
const BRAM = staged('Bram Fixture');
const QUEUE = {
  reviewData: { freshProfiles: [ASHA, BRAM], previouslyLater: [], previouslySkipped: [] },
  activeQuery: { company: 'Acme', location: 'Pune', role: 'Designer', maxFetch: 50 },
  decisions: {
    [ASHA.profileUrl]: { status: 'send', note: '', saved: false },
    [BRAM.profileUrl]: { status: 'later', note: '', saved: false },
  },
  savedNotice: '',
};

/** The browser asks before closing the page only while there is something to lose. */
const wouldWarnOnClose = () => !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }));
const marked = (name) =>
  within(screen.getByRole('group', { name: WORDS.decisionFor(name) })).getByRole('button', { pressed: true })
    .textContent;

async function runSync({ routes } = {}) {
  const app = await openApp('/connections', {
    session: { [QUEUE_KEY]: QUEUE },
    routes: {
      'GET /api/connections': { items: [], total: 0, page: 1, totalPages: 1, counts: { all: 0 }, lastSync: null },
      'POST /api/automation/sync': { jobId: JOB },
      ...routes,
    },
  });
  const savedQueue = sessionStorage.getItem(QUEUE_KEY);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: WORDS.syncNow })));
  assert.equal(sessionStorage.getItem(QUEUE_KEY), savedQueue, 'starting a sync changed the saved queue');
  const before = app.requests.length;
  await app.emit('job_done', { type: 'sync', status: 'completed', summary: {}, message: 'Sync finished.' });
  return { app, savedQueue, afterTheRun: () => app.requests.slice(before) };
}

test('a sync leaves the Review queue, its unsaved marks and its saved copy alone', async () => {
  const { app, savedQueue } = await runSync();
  assert.equal(sessionStorage.getItem(QUEUE_KEY), savedQueue);
  assert.equal(wouldWarnOnClose(), true);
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
