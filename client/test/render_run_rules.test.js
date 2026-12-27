import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from '../test-helpers/app.js';
import { act, fireEvent, screen, within } from '@testing-library/react';

const QUEUE_KEY = 'autoconnect_staged_review_v1';
const person = (name) => ({
  name,
  profileUrl: `https://www.linkedin.com/in/${name.toLowerCase().replace(' ', '-')}`,
  headline: 'Designer',
});
const ASHA = person('Asha Fixture');
const BRAM = person('Bram Fixture');
const CHEN = person('Chen Fixture');
const DINA = person('Dina Fixture');
const found = (...freshProfiles) => ({ freshProfiles, previouslyLater: [], previouslySkipped: [] });
const QUEUE = {
  [QUEUE_KEY]: {
    reviewData: found(ASHA, BRAM, CHEN),
    activeQuery: { company: 'Acme', location: 'Pune', role: 'Designer', maxFetch: 50 },
    decisions: {},
    savedNotice: '',
  },
};
const SETTINGS = { defaultMaxFetch: 50, minDelaySec: 20, maxDelaySec: 40, dailySoftLimit: 60 };

const click = (name, inside = screen) => act(async () => fireEvent.click(inside.getByRole('button', { name })));
const decide = (name, decision) => click(decision, within(screen.getByRole('group', { name: `Decision for ${name}` })));
const inReview = () =>
  within(screen.getByRole('list', { name: 'People to review' }))
    .getAllByRole('listitem')
    .map((row) => within(row).getByRole('link').textContent);
/** The browser asks before closing the page only while there is something to lose. */
const warnsOnClose = () => !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }));
const startsOf = (requests) => requests.filter((r) => /^POST \/api\/automation\/(fetch|send|sync)$/.test(r));

test('a new search empties Review as soon as it has started, before it finds anybody', async () => {
  const app = await openApp('/search', {
    session: QUEUE,
    routes: { 'POST /api/automation/fetch': { jobId: 'job_fixture_fetch' } },
  });
  await click('Find people');
  await click('Find people', within(screen.getByRole('dialog')));

  assert.equal(sessionStorage.getItem(QUEUE_KEY), null, 'a reload would bring the previous people back');
  await app.goTo('/review');
  screen.getByRole('heading', { name: 'Nobody to review yet' });
  assert.ok(!screen.queryByRole('list', { name: 'People to review' }));
});

test('waits typed on the Search page are saved before the invites are sent', async () => {
  const saved = [];
  const app = await openApp('/search', {
    session: QUEUE,
    routes: {
      'PUT /api/settings': (_query, body) => {
        saved.push(body);
        return { ...SETTINGS, ...body };
      },
      'POST /api/automation/send': { jobId: 'job_fixture_send' },
    },
  });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Longest wait, in seconds' }), { target: { value: '90' } });
  await app.goTo('/review');
  await click('Send 3 invites');

  assert.deepEqual(saved, [{ minDelaySec: 20, maxDelaySec: 90, dailySoftLimit: 60 }]);
  assert.deepEqual(
    app.requests.filter((request) => !request.startsWith('GET')),
    ['PUT /api/settings', 'POST /api/automation/send'],
    'the server paces a run from its saved settings, so they have to be there first'
  );
});

for (const { first, path, start, second, elsewhere, startAgain } of [
  {
    first: 'a search',
    path: '/search',
    start: async () => {
      await click('Find people');
      await click('Find people', within(screen.getByRole('dialog')));
    },
    second: 'a sync',
    elsewhere: '/connections',
    startAgain: () => click('Sync now'),
  },
  {
    first: 'a send',
    path: '/review',
    start: () => click('Send 3 invites'),
    second: 'the same send',
    elsewhere: '/review',
    startAgain: () => click('Send 3 invites'),
  },
]) {
  test(`while ${first} is still starting, ${second} cannot be started after leaving the page`, async () => {
    let answer;
    const waiting = new Promise((resolve) => (answer = resolve));
    const app = await openApp(path, {
      session: QUEUE,
      routes: {
        'GET /api/connections': { items: [], total: 0, page: 1, totalPages: 1, counts: { all: 0 }, lastSync: null },
        'POST /api/automation/fetch': () => waiting,
        'POST /api/automation/send': () => waiting,
        'POST /api/automation/sync': { jobId: 'job_fixture_sync' },
      },
    });
    await start();
    assert.equal(startsOf(app.requests).length, 1);

    await app.goTo('/guide');
    await app.goTo(elsewhere);
    await startAgain();
    assert.equal(startsOf(app.requests).length, 1, 'a second run was started');
    assert.match(screen.getAllByRole('alert')[0].textContent, /Another run is already starting/);
    await act(async () => answer({ jobId: 'job_fixture_first' }));
  });
}

test('a search from another tab does not replace the people and choices in this one', async () => {
  const activeJob = { jobId: 'job_fixture_elsewhere', type: 'fetch', status: 'running' };
  const app = await openApp('/review', {
    session: QUEUE,
    routes: { 'GET /api/health': { db: 'connected', browserReady: true, activeJob } },
  });
  await decide(BRAM.name, 'Later');
  await app.emit('fetch_complete', found(DINA));
  await app.emit('job_done', {
    type: 'fetch',
    status: 'completed',
    summary: { freshCount: 1 },
    message: 'Fetched 1 profile.',
  });

  assert.deepEqual(inReview(), [ASHA.name, BRAM.name, CHEN.name]);
  screen.getByRole('button', { name: 'Save 1 later' });
  await app.goTo('/activity');
  assert.ok(screen.getAllByText(/This tab kept its own Review queue/).length > 0);
});

test('choices handed over with a send are not called unsaved when the run is stopped', async () => {
  const app = await openApp('/review', {
    session: QUEUE,
    routes: { 'POST /api/automation/send': { jobId: 'job_fixture_send' } },
  });
  await decide(CHEN.name, 'Later');
  assert.equal(warnsOnClose(), true);
  await click('Send 2 invites');
  await app.emit('send_progress', { index: 1, total: 2, ...ASHA, state: 'sent' });
  await app.emit('job_done', { type: 'send', status: 'aborted', summary: {}, message: 'Stopped by user' });

  await app.goTo('/review');
  assert.deepEqual(inReview(), [BRAM.name], 'only the person who was not reached is left');
  assert.equal(warnsOnClose(), false, 'the page warns about choices that the run has saved');
});
