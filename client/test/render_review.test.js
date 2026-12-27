import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFocus, openApp } from '../test-helpers/app.js';
import { act, fireEvent, screen, within } from '@testing-library/react';

const person = (name, extra) => ({
  name,
  profileUrl: `https://www.linkedin.com/in/${name.toLowerCase().replace(' ', '-')}`,
  headline: 'Designer',
  ...extra,
});
const ASHA = person('Asha Fixture');
const BRAM = person('Bram Fixture', { headline: 'Engineer' });
const CHEN = person('Chen Fixture');
const DINA = person('Dina Fixture');
const SEARCH = { company: 'Acme', location: 'Pune', role: 'Designer', maxFetch: 50 };
const queue = (reviewData, decisions = {}) => ({
  autoconnect_staged_review_v1: {
    reviewData: { freshProfiles: [ASHA, BRAM, CHEN], previouslyLater: [], previouslySkipped: [], ...reviewData },
    activeQuery: SEARCH,
    decisions,
    savedNotice: '',
  },
});

const openReview = ({ review, decisions, routes } = {}) =>
  openApp('/review', { session: queue(review, decisions), routes });
const click = (name, inside = screen) => act(async () => fireEvent.click(inside.getByRole('button', { name })));
const decide = (name, decision) => click(decision, within(screen.getByRole('group', { name: `Decision for ${name}` })));
const sendButton = (name) => screen.getByRole('button', { name });
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const shown = () =>
  within(screen.getByRole('list', { name: 'People to review' }))
    .getAllByRole('listitem')
    .map((row) => within(row).getByRole('link').textContent);
const urls = (people) => people.map((p) => p.profileUrl);

/** Answers a request and keeps what was sent. */
function recorder(answer) {
  const bodies = [];
  return {
    bodies,
    route: (_query, body) => {
      bodies.push(body);
      return answer;
    },
  };
}

test('sending invites only the people marked Send, and hands over the others with their reasons', async () => {
  const send = recorder({ jobId: 'job_fixture_send' });
  await openReview({ routes: { 'POST /api/automation/send': send.route } });
  await decide(BRAM.name, 'Later');
  await decide(CHEN.name, 'Skip');
  type(`Reason for skipping ${CHEN.name}`, 'Left the company');
  await click('Send 1 invite');

  assert.equal(send.bodies.length, 1);
  const [body] = send.bodies;
  assert.deepEqual(urls(body.selectedProfiles), [ASHA.profileUrl]);
  assert.deepEqual(urls(body.laterProfiles), [BRAM.profileUrl]);
  assert.deepEqual(
    body.skippedProfiles.map((p) => [p.profileUrl, p.skipNote]),
    [[CHEN.profileUrl, 'Left the company']]
  );
  assert.equal(window.location.pathname, '/activity');
});

test('choosing Skip puts the cursor in the reason field', async () => {
  await openReview();
  await decide(ASHA.name, 'Skip');
  assertFocus(screen.getByLabelText(`Reason for skipping ${ASHA.name}`), 'the reason field');
});

test('a batch over the daily limit asks first, using a count read at that moment', async () => {
  const send = recorder({ jobId: 'job_fixture_send' });
  const app = await openReview({ routes: { 'POST /api/automation/send': send.route } });
  app.routes['GET /api/automation/daily-count'] = { sentLast24h: 58, dailySoftLimit: 60 };

  await click('Send 3 invites');
  const question = screen.getByRole('dialog');
  assert.match(question.textContent, /goes over your daily limit of 60 invites/);
  assert.match(question.textContent, /Total after sending\s*61/);
  assert.equal(send.bodies.length, 0, 'invites were sent before the question was answered');

  await click('Cancel', within(question));
  assert.ok(!screen.queryByRole('dialog'));
  assert.equal(send.bodies.length, 0);

  await click('Send 3 invites');
  await click('Send 3 invites', within(screen.getByRole('dialog')));
  assert.equal(send.bodies.length, 1);
});

test('a batch that exactly reaches the daily limit is sent without a question', async () => {
  const send = recorder({ jobId: 'job_fixture_send' });
  const app = await openReview({ routes: { 'POST /api/automation/send': send.route } });
  app.routes['GET /api/automation/daily-count'] = { sentLast24h: 57, dailySoftLimit: 60 };
  await click('Send 3 invites');
  assert.ok(!screen.queryByRole('dialog'));
  assert.equal(send.bodies.length, 1);
});

test('saving stores only the people marked Later or Skip, never those left on Send', async () => {
  const save = recorder({ savedLaterCount: 1, savedSkippedCount: 1 });
  await openReview({ routes: { 'POST /api/profiles/save-decisions': save.route } });
  assert.equal(screen.getByRole('button', { name: 'All choices saved' }).disabled, true);

  await decide(BRAM.name, 'Later');
  await decide(CHEN.name, 'Skip');
  await click('Save 1 later and 1 skipped');
  assert.deepEqual(urls(save.bodies[0].laterProfiles), [BRAM.profileUrl]);
  assert.deepEqual(urls(save.bodies[0].skippedProfiles), [CHEN.profileUrl]);
  screen.getByText('Saved 1 for later and 1 skipped.');
  assert.equal(screen.getByRole('button', { name: 'All choices saved' }).disabled, true);

  await decide(BRAM.name, 'Skip');
  screen.getByRole('button', { name: 'Save 1 skipped' });
});

test('a failed save says why and keeps the choices ready to save again', async () => {
  await openReview({ routes: { 'POST /api/profiles/save-decisions': undefined } });
  await decide(BRAM.name, 'Later');
  await click('Save 1 later');
  const alert = screen.getByRole('alert');
  assert.match(alert.textContent, /No fake answer/);
  // The bar is fixed to the bottom of the window, so it grows upwards: only what comes after the buttons moves them.
  const { DOCUMENT_POSITION_FOLLOWING } = window.Node;
  for (const name of ['Send 2 invites', 'Save 1 later']) {
    const isBelow = alert.compareDocumentPosition(sendButton(name)) & DOCUMENT_POSITION_FOLLOWING;
    assert.ok(isBelow, `the error pushes "${name}" up, away from the pointer`);
  }
  assert.equal(screen.getByRole('button', { name: 'Save 1 later' }).disabled, false);
  const closing = new window.Event('beforeunload', { cancelable: true });
  assert.equal(window.dispatchEvent(closing), false, 'closing the page should warn about the unsaved choices');
});

test('a choice changed while a save is still running is offered for saving again', async () => {
  let answer;
  const waiting = new Promise((resolve) => (answer = resolve));
  await openReview({ routes: { 'POST /api/profiles/save-decisions': () => waiting } });
  await decide(ASHA.name, 'Later');
  await decide(BRAM.name, 'Later');
  await click('Save 2 later');
  await decide(BRAM.name, 'Skip');
  await act(async () => answer({ savedLaterCount: 2, savedSkippedCount: 0 }));

  const rowOf = ({ name }) => within(screen.getByRole('link', { name }).closest('li'));
  rowOf(ASHA).getByText('Saved');
  assert.equal(rowOf(BRAM).queryAllByText('Saved').length, 0, 'the server has Later, not the Skip on the screen');
  assert.equal(screen.getByRole('button', { name: 'Save 1 skipped' }).disabled, false);
  const closing = new window.Event('beforeunload', { cancelable: true });
  assert.equal(window.dispatchEvent(closing), false, 'closing the page should warn about the unsaved choice');
});

test('a send that finishes empties Review, also of the people who were not invited', async () => {
  const app = await openReview({ routes: { 'POST /api/automation/send': { jobId: 'job_fixture_send' } } });
  await decide(CHEN.name, 'Later');
  await click('Send 2 invites');
  await app.emit('send_progress', { index: 1, total: 2, ...ASHA, state: 'sent' });
  await app.emit('send_progress', { index: 2, total: 2, ...BRAM, state: 'failed', errorReason: 'No Connect button' });
  await app.emit('job_done', {
    type: 'send',
    status: 'completed',
    summary: { sentCount: 1, failedCount: 1 },
    message: '',
  });

  await app.goTo('/review');
  screen.getByRole('heading', { name: 'Nobody to review yet' });
  assert.ok(!screen.queryByRole('list', { name: 'People to review' }));
});

test('a name opens the LinkedIn profile in a new tab that learns nothing about this page', async () => {
  await openReview();
  const link = screen.getByRole('link', { name: ASHA.name });
  assert.equal(link.getAttribute('href'), ASHA.profileUrl);
  assert.equal(link.getAttribute('target'), '_blank');
  assert.deepEqual(link.getAttribute('rel').split(' ').sort(), ['noopener', 'noreferrer']);
});

test('filters and the search box narrow the list, and marking everyone changes only the people shown', async () => {
  await openReview({ decisions: { [CHEN.profileUrl]: { status: 'skip', note: '', saved: false } } });
  type('Find a name or role', 'engineer');
  assert.deepEqual(shown(), [BRAM.name]);
  assert.match(document.querySelector('.shown').textContent, /^1 of 3 people filtered by/);
  screen.getByText('1 of these invites goes to people your filter hides.');
  await click('Set this one to Later');
  type('Find a name or role', '');
  sendButton('Send 1 invite');

  await click('Set these 2 to Send'); // Not the third, who is set to Skip.
  sendButton('Send 2 invites');

  assert.ok(!screen.queryByText(/your filter hides/));
  await click(/^Skip\s*1$/, within(screen.getByRole('group', { name: 'Show people by decision' })));
  assert.deepEqual(shown(), [CHEN.name]);

  type('Find a name or role', 'nobody');
  await click('Show everyone');
  assert.deepEqual(shown(), [ASHA.name, BRAM.name, CHEN.name]);
});

test('people saved or skipped before stay hidden, and out of the batch, until they are asked for', async () => {
  await openReview({
    review: { freshProfiles: [ASHA], previouslyLater: [BRAM], previouslySkipped: [CHEN, DINA], alreadySentCount: 4 },
    decisions: {
      [BRAM.profileUrl]: { status: 'later', note: '', saved: true },
      [CHEN.profileUrl]: { status: 'skip', note: 'Not now', saved: true },
      [DINA.profileUrl]: { status: 'skip', note: '', saved: true },
    },
  });
  assert.deepEqual(shown(), [ASHA.name]);
  screen.getByText(/1 new person, 4 already invited left out/);

  fireEvent.click(screen.getByLabelText('Also show 1 person you saved for later'));
  fireEvent.click(screen.getByLabelText('Also show 2 people you skipped'));
  assert.deepEqual(shown(), [ASHA.name, BRAM.name, CHEN.name, DINA.name]);
  assert.equal(screen.getAllByText('Skipped before').length, 2, 'an earlier skip looks like a new one');
  screen.getByText('Saved before');
  sendButton('Send 1 invite');
  await decide(DINA.name, 'Send');
  sendButton('Send 2 invites');
});

for (const { command, keepsSearch } of [
  { command: 'Change search', keepsSearch: true },
  { command: 'Discard list', keepsSearch: false },
]) {
  test(`"${command}" asks first, then empties Review and ${keepsSearch ? 'keeps' : 'clears'} the search`, async () => {
    await openReview();
    await click(command);
    assert.match(screen.getByRole('dialog').textContent, /3 people will leave Review/);
    await click('Cancel', within(screen.getByRole('dialog')));
    assert.equal(shown().length, 3);

    await click(command);
    await click(command, within(screen.getByRole('dialog')));
    assert.equal(window.location.pathname, '/search');
    assert.equal(JSON.parse(sessionStorage.getItem('autoconnect_staged_review_v1'))?.reviewData ?? null, null);
    assert.deepEqual(
      ['Company', 'Location', 'Role'].map((label) => screen.getByRole('textbox', { name: label }).value),
      keepsSearch ? [SEARCH.company, SEARCH.location, SEARCH.role] : ['', '', '']
    );
  });
}

for (const [why, health] of [
  ['the database is not connected', { db: 'disconnected', browserReady: true, activeJob: null }],
  ['the browser is not installed', { db: 'connected', browserReady: false, activeJob: null }],
  [
    'another run is active',
    {
      db: 'connected',
      browserReady: true,
      activeJob: { jobId: 'job_fixture_fetch', type: 'fetch', status: 'running' },
    },
  ],
]) {
  test(`nothing can be sent when ${why}`, async () => {
    await openReview({ routes: { 'GET /api/health': health } });
    assert.equal(sendButton('Send 3 invites').disabled, true);
  });
}
