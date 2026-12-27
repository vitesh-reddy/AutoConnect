import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFocus, openApp } from '../test-helpers/app.js';
import { WORDS } from '../test-helpers/wording.js';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';

const JOB = 'job_fixture_1';
const COUNTS = { all: 3, accepted: 1, pending: 1, not_pending: 1, unchecked: 0 };
const SUMMARY = {
  totalCount: 3,
  acceptedCount: 1,
  pendingCount: 1,
  notPendingCount: 1,
  uncheckedCount: 0,
  invitationsRead: 13,
  connectionsRead: 10,
  invitationsList: 'complete',
  connectionsList: 'complete',
};
// As the server words them: only a finished sync says how much it read.
const FULL =
  'Sync finished. 1 newly accepted, 1 still pending, 1 no longer pending. Read 10 connections and 13 sent invitations.';
const STOPPED = 'Sync stopped. Saved so far: 1 newly accepted, 0 still pending.';
const OLDER =
  'Sync finished. 0 newly accepted, 3 still pending, 0 no longer pending. Read 8 connections and 11 sent invitations.';

const person = (name, state, extra = {}) => ({
  _id: name,
  name,
  profileUrl: `https://www.linkedin.com/in/${name.toLowerCase().replaceAll(' ', '-')}`,
  headline: 'Designer',
  company: 'Acme',
  location: 'Pune',
  sentAt: '2026-06-02T08:15:00.000Z',
  acceptedAt: null,
  state,
  ...extra,
});
const list = (items, lastSync = null) => ({
  items,
  total: items.length,
  page: 1,
  totalPages: 1,
  counts: COUNTS,
  lastSync,
});
const stored = (message, { status = 'completed', at = new Date().toISOString(), ...extra } = {}) => ({
  finishedAt: at,
  status,
  message,
  ...SUMMARY,
  ...extra,
});
const done = (message, status = 'completed', summary = SUMMARY) => ({ type: 'sync', status, summary, message });
const progress = (read, settled) => ({ stage: 'invitations', read, settled, total: 5 });

const LIST = 'GET /api/connections';
const button = (name) => screen.getByRole('button', { name });
const filters = () => within(screen.getByRole('group', { name: WORDS.stateFilter }));
/** The running sync in the page. While it is paused, its buttons are in a bar of their own, outside the page. */
const runningBlock = () => within(screen.getByRole('main')).getByRole('region', { name: WORDS.runningBlock });
const rowOf = (name) => {
  const rows = screen.getAllByRole('listitem').filter((row) => within(row).queryByText(name));
  assert.equal(rows.length, 1, `${rows.length} rows for ${name}`);
  return rows[0];
};
const resultBlock = () => screen.getByRole('region', { name: WORDS.resultBlock });
/** The page has two regions that are read out: what the run does, and how many people the list shows. */
const runStatus = () => screen.getAllByRole('status')[0];
const announced = () => runStatus().textContent;
const press = (element) =>
  act(async () => {
    element.focus();
    fireEvent.click(element);
  });

async function openConnections({ answer = list([person('Asha Fixture', 'pending')]), routes, ...options } = {}) {
  const app = await openApp('/connections', {
    routes: { [LIST]: answer, 'POST /api/automation/sync': { jobId: JOB }, ...routes },
    ...options,
  });
  await screen.findAllByText(/ Fixture$/, { selector: 'li *' });
  return app;
}
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve: (value) => act(async () => resolve(value)) };
};

test('a newer sync from another tab replaces the one this tab stopped earlier', async () => {
  const app = await openConnections();
  await press(button(WORDS.syncNow));
  app.routes[LIST] = list([person('Asha Fixture', 'pending')], stored(STOPPED, { status: 'aborted' }));
  await app.emit('job_done', done(STOPPED, 'aborted'));
  assert.ok(within(resultBlock()).getByText(STOPPED));

  app.routes[LIST] = list([person('Asha Fixture', 'accepted')], stored(FULL));
  await press(filters().getByRole('button', { name: new RegExp(`^${WORDS.state.accepted}`) }));
  assert.match(filters().getByRole('button', { pressed: true }).textContent, new RegExp(`^${WORDS.state.accepted}`));
  await waitFor(() => assert.ok(within(resultBlock()).getByText(FULL)));
  assert.doesNotMatch(resultBlock().textContent, /Sync stopped/);
});

test('a run the server no longer knows does not hide the result the server stored', async () => {
  await openConnections({
    answer: list([person('Asha Fixture', 'accepted')], stored(FULL)),
    // What an earlier version of the app left behind: no start time.
    session: { autoconnect_active_job_v1: { jobId: 'job_gone', type: 'sync', label: 'Connections sync', log: [] } },
    unknownRuns: ['job_gone'],
  });
  await waitFor(() => assert.ok(within(resultBlock()).getByText(FULL)), { timeout: 8000 });
  assert.ok(!resultBlock().textContent.includes(WORDS.lostContact));
});

test('contact lost with nothing newer stored says what to do, not the older result', async () => {
  const older = stored(OLDER, { at: '2026-01-05T10:00:00.000Z' });
  await openConnections({
    answer: list([person('Asha Fixture', 'pending')], older),
    unknownRuns: [JOB],
  });
  assert.ok(within(resultBlock()).getByText(OLDER));
  await press(button(WORDS.syncNow));
  await waitFor(() => assert.ok(within(resultBlock()).getByText(WORDS.lostContact)), { timeout: 8000 });
});

test('after a reload the tab still knows that its sync is newer than the stored one', async () => {
  const older = stored(OLDER, { at: '2026-01-05T10:00:00.000Z' });
  const answer = list([person('Asha Fixture', 'pending')], older);
  await openConnections({ answer });
  await press(button(WORDS.syncNow));
  cleanup();
  await openConnections({ answer, unknownRuns: [JOB] });
  await waitFor(() => assert.ok(within(resultBlock()).getByText(WORDS.lostContact)), { timeout: 8000 });
});

test('a sync whose browser never opened is shown with its time, over the older stored one', async () => {
  const older = stored(OLDER, { at: '2026-01-05T10:00:00.000Z' });
  const app = await openConnections({ answer: list([person('Asha Fixture', 'pending')], older) });
  assert.match(resultBlock().textContent, /05 Jan 2026/);
  await press(button(WORDS.syncNow));
  await app.emit('job_done', done('The browser could not be opened.', 'failed', {}));
  assert.ok(within(resultBlock()).getByText('The browser could not be opened.'));
  assert.match(resultBlock().textContent, /\d{2}:\d{2}/);
  assert.doesNotMatch(resultBlock().textContent, /05 Jan 2026|\d read|Compare|undefined/);
});

test('a finished sync shows what it read, once, when, and whether the numbers can be compared', async () => {
  await openConnections({
    answer: list([person('Asha Fixture', 'accepted')], stored(FULL, { at: '2026-01-05T10:00:00.000Z' })),
  });
  assert.ok(within(resultBlock()).getByText(FULL));
  assert.match(resultBlock().textContent, /05 Jan 2026/);
  assert.ok(resultBlock().textContent.includes(WORDS.compareBoth));
  assert.doesNotMatch(resultBlock().textContent, /\d read/, 'the message has the numbers already');
});

test('a sync that did not finish shows what it read of each list, without offering to compare', async () => {
  await openConnections({
    answer: list(
      [person('Asha Fixture', 'accepted')],
      stored(STOPPED, { status: 'aborted', connectionsList: 'partial', at: '2026-01-05T10:00:00.000Z' })
    ),
  });
  assert.ok(within(resultBlock()).getByText(STOPPED));
  assert.match(
    resultBlock().textContent,
    /05 Jan 2026.*Sent invitations: 13 read\. Connections: 10 read, not the whole list\./
  );
  assert.doesNotMatch(resultBlock().textContent, /Compare/);
});

for (const { how, message, status, own } of [
  { how: 'finishes', message: FULL, status: 'completed', own: WORDS.compareBoth },
  { how: 'is stopped', message: STOPPED, status: 'aborted', own: 'Sent invitations: 13 read. Connections: 10 read.' },
]) {
  test(`a sync that ${how} before the list is fetched again shows its own result`, async () => {
    const app = await openConnections();
    await press(button(WORDS.syncNow));
    await app.emit('job_done', done(message, status));
    assert.ok(within(resultBlock()).getByText(message));
    assert.ok(resultBlock().textContent.includes(own), resultBlock().textContent);
  });
}

test('a sync that could not start says so', async () => {
  await openConnections({ routes: { 'POST /api/automation/sync': undefined } });
  await press(button(WORDS.syncNow));
  assert.match(screen.getByRole('alert').textContent, new RegExp(`^${WORDS.couldNotStart}: .+`));
});

test('a sync that could not be stopped says so', async () => {
  await openConnections();
  await press(button(WORDS.syncNow));
  await press(button(WORDS.stop));
  assert.match(screen.getByRole('alert').textContent, new RegExp(`^${WORDS.couldNotStop}: .+`));
});

test('a result stored without its sentence still shows its time and numbers', async () => {
  const { message, ...wordless } = stored('');
  await openConnections({ answer: list([person('Asha Fixture', 'pending')], wordless) });
  assert.match(resultBlock().textContent, /\d{2}:\d{2}.*13 read.*10 read/);
  assert.doesNotMatch(resultBlock().textContent, /undefined|null/);
});

test('keyboard focus follows the run, and each change is announced once', async () => {
  const older = stored(OLDER, { at: '2026-01-05T10:00:00.000Z' });
  const app = await openConnections({ answer: list([person('Asha Fixture', 'pending')], older) });
  const status = runStatus();
  assert.equal(announced(), '');

  await press(button(WORDS.syncNow));
  const runningHeading = () => within(runningBlock()).getByRole('heading');
  assertFocus(runningHeading(), 'the running sync');
  assert.equal(announced(), WORDS.announceRunning);

  await app.emit('needs_attention', {
    reason: 'login_required',
    message: 'Sign in to LinkedIn in Chrome, then click Resume.',
  });
  assert.equal(announced(), WORDS.announcePaused('Sign in to LinkedIn in Chrome, then click Resume.'));
  assertFocus(runningHeading(), 'the paused sync');
  assert.equal(runningHeading().textContent, 'The sync is paused');
  assert.ok(!screen.queryByRole('alert'), 'the pause is announced twice');
  assert.ok(!within(runningBlock()).queryByRole('button'), 'its buttons are with the reason, once');

  app.routes[`POST /api/automation/resume/${JOB}`] = { ok: true };
  await press(screen.getByRole('button', { name: WORDS.resume }));
  await app.emit('resumed', {});
  assertFocus(runningHeading(), 'the running sync');
  assert.equal(announced(), WORDS.announceRunning);

  app.routes[`POST /api/automation/abort/${JOB}`] = { ok: true };
  await press(button(WORDS.stop));
  await app.emit('job_done', done(STOPPED, 'aborted'));
  assertFocus(within(resultBlock()).getByRole('heading'), 'the result');
  assert.equal(announced(), STOPPED);
  assert.ok(runStatus() === status, 'a region added together with its text is not read out');
});

test('the numbers that change every few seconds are shown but not announced', async () => {
  const app = await openConnections();
  await press(button(WORDS.syncNow));
  await app.emit('sync_progress', progress(12, 3));
  assert.ok(screen.getByRole('heading', { name: WORDS.readingInvitations }));
  const people = within(runningBlock()).getByText(WORDS.peopleChecked(3, 5), { exact: false });
  assert.ok(!people.closest('[aria-live], [role="status"], [role="alert"]'), 'the numbers are inside a live region');
  assert.equal(announced(), WORDS.announceRunning);
});

test('while the connection to a sync is lost the page says so, and the sync can still be stopped', async () => {
  await openConnections({
    routes: { 'GET /api/health': { db: 'connected', browserReady: true, activeJob: { jobId: JOB, type: 'sync' } } },
    unknownRuns: [JOB],
  });
  await within(runningBlock()).findByText('Reconnecting to the run.');
  assert.equal(announced(), WORDS.announceRunning);
  within(runningBlock()).getByRole('button', { name: WORDS.stop });
});

test('somebody typing in the search box keeps their place when the run ends', async () => {
  const app = await openConnections();
  await press(button(WORDS.syncNow));
  const box = screen.getByRole('searchbox', { name: WORDS.searchBox });
  act(() => box.focus());
  await app.emit('job_done', done(FULL));
  assertFocus(box, 'the search box');
  assert.equal(announced(), FULL);
});

test('opening the page during a run, or watching it end, does not move focus', async () => {
  const app = await openConnections({
    routes: { 'GET /api/health': { db: 'connected', browserReady: true, activeJob: { jobId: JOB, type: 'sync' } } },
  });
  assert.ok(runningBlock());
  assertFocus(document.body, 'the page');
  await app.emit('job_done', done(FULL));
  assertFocus(document.body, 'the page');
});

test('the list is fetched again when a run ends', async () => {
  const app = await openConnections();
  await press(button(WORDS.syncNow));
  app.routes[LIST] = list([person('Asha Fixture', 'accepted')], stored(FULL));
  assert.match(rowOf('Asha Fixture').textContent, new RegExp(WORDS.state.pending));
  await app.emit('job_done', done(FULL));
  assert.match(rowOf('Asha Fixture').textContent, new RegExp(WORDS.state.accepted));
});

test('a slow old answer does not replace a newer one', async () => {
  const app = await openConnections();
  await press(button(WORDS.syncNow));
  const slow = deferred();
  app.routes[LIST] = () => slow.promise;
  await app.emit('sync_result', { profileId: 'x', state: 'pending' });
  const before = app.requests.length;
  await waitFor(() => assert.equal(app.requests.length, before + 1), { timeout: 3000 });

  app.routes[LIST] = list([person('Asha Fixture', 'accepted')], stored(FULL));
  await app.emit('job_done', done(FULL));
  assert.match(rowOf('Asha Fixture').textContent, new RegExp(WORDS.state.accepted));
  await slow.resolve(list([person('Asha Fixture', 'pending')], stored(OLDER)));
  assert.match(rowOf('Asha Fixture').textContent, new RegExp(WORDS.state.accepted));
});

test('filtering says how many people the list shows now', async () => {
  const app = await openConnections();
  const shown = () => screen.getAllByRole('status')[1].textContent;
  assert.equal(shown(), '1 of 1 shown');
  app.routes[LIST] = list([]);
  await press(filters().getByRole('button', { name: /^Accepted/ }));
  await waitFor(() => assert.equal(shown(), 'Nobody is shown'));
});

test('"No longer pending" is explained without saying that anyone declined', async () => {
  await openConnections({ answer: list([person('Asha Fixture', 'not_pending')]) });
  const page = screen.getByRole('main').textContent.replace(/\s+/g, ' ');
  assert.ok(page.includes(WORDS.notPendingMeans), page);
  assert.doesNotMatch(page, /declined|rejected|ignored/i);
});

test('an acceptance shows its date without a time, or says that the date is not known', async () => {
  await openConnections({
    answer: list([
      person('Asha Fixture', 'accepted', { acceptedAt: '2026-07-14T09:30:00.000Z' }),
      person('Bram Fixture', 'accepted'),
      person('Chen Fixture', 'pending'),
    ]),
  });
  assert.match(rowOf('Asha Fixture').textContent, /14 Jul 2026/);
  assert.doesNotMatch(rowOf('Asha Fixture').textContent, /\d:\d{2}/);
  assert.ok(within(rowOf('Bram Fixture')).getByText(WORDS.acceptedDateUnknown));
  assert.ok(!rowOf('Chen Fixture').textContent.includes(WORDS.acceptedDateUnknown));
});

test('before the first answer nothing is claimed: no counts, no missing sync, no state of the app', async () => {
  const slow = deferred();
  const app = await openApp('/connections', {
    routes: {
      [LIST]: () => slow.promise,
      'GET /api/health': () => slow.promise.then(() => ({ db: 'connected', browserReady: true, activeJob: null })),
    },
  });
  screen.getByRole('heading', { name: 'Loading the last sync…' });
  screen.getByText('Loading people…');
  assert.ok(!screen.queryByText('No sync yet'));
  assert.equal(
    filters()
      .getAllByRole('button')
      .filter((filter) => /\d/.test(filter.textContent)).length,
    0
  );
  assert.equal(screen.getAllByText('Checking…').length, 2, 'the database and the browser');
  assert.ok(!screen.queryByText('0 of 60'));

  await slow.resolve(list([person('Asha Fixture', 'pending')]));
  await screen.findByRole('link', { name: 'Asha Fixture' });
  screen.getByRole('heading', { name: 'No sync yet' });
  await waitFor(() => screen.getByText('0 of 60'));
  assert.ok(app.requests.length > 0);
});
