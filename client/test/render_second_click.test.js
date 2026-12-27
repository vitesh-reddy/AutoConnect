import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from '../test-helpers/app.js';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

const person = (id, name, status) => ({
  _id: id,
  name,
  status,
  profileUrl: `https://www.linkedin.com/in/${id}/`,
  updatedAt: '2026-12-03T10:00:00.000Z',
});
const LATER = [person('p1', 'Asha Verma', 'later'), person('p2', 'Ben Okafor', 'later')];
const FAILED = [person('p3', 'Chitra Nair', 'failed'), person('p4', 'Dev Malhotra', 'failed')];
const REVIEW = {
  autoconnect_staged_review_v1: {
    reviewData: { freshProfiles: LATER, previouslyLater: [], previouslySkipped: [] },
    activeQuery: { company: 'Acme', location: '', role: '', maxFetch: 50 },
    decisions: {},
    savedNotice: '',
  },
};

const JOB = 'job_1';
const ABORT = `POST /api/automation/abort/${JOB}`;

/** `sent` holds the names of every send, `stops` the requests that stop a run. */
async function openWith(path, items, { sentLast24h = 0, session, total = items.length, routes } = {}) {
  const sent = [];
  const app = await openApp(path, {
    session,
    routes: {
      'GET /api/profiles': { items, total, page: 1, totalPages: 1, counts: { all: total } },
      'GET /api/automation/daily-count': { sentLast24h, dailySoftLimit: 60 },
      'POST /api/automation/send': (_, body) => {
        sent.push(body.selectedProfiles.map((row) => row.name));
        return { jobId: JOB };
      },
      [ABORT]: { ok: true },
      ...routes,
    },
  });
  return { ...app, sent, stops: () => app.requests.filter((request) => request === ABORT) };
}

const wait = (ms) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/** A click of the mouse. fireEvent leaves `detail` at 0 otherwise, which is what a key gives. */
const clickAt = (element, x, y) => act(async () => fireEvent.click(element, { detail: 1, clientX: x, clientY: y }));
const pressKey = (element) => act(async () => fireEvent.click(element));
const row = (name) => within([...document.querySelectorAll('li')].find((li) => li.textContent.includes(name)));
const sendTo = (name) => row(name).getByRole('button', { name: 'Send invite' });
const removeOf = (name) => row(name).getByRole('button', { name: 'Remove' });

const SENDS = /^(Send|Retry) (invite|(\d+|all \d+|the first \d+) invites?)$/;
const STOPS = /^(Stop run|Stop sync|Stopping…)$/;

/** The names of the buttons with this mark, in order, after checking that exactly the buttons it is for have it. */
function marked(attribute, names) {
  const buttons = [...document.querySelectorAll('button')].map((el) => [
    el.textContent.trim(),
    el.hasAttribute(attribute),
  ]);
  for (const [name, isMarked] of buttons) {
    assert.equal(isMarked, names.test(name), `"${name}" is ${isMarked ? '' : 'not '}marked with ${attribute}`);
  }
  return buttons.filter(([, isMarked]) => isMarked).map(([name]) => name);
}
const sendingButtons = () => marked('data-sends', SENDS);
const stoppingButtons = () => marked('data-stops', STOPS);

test('every button that sends is marked for the guard', async () => {
  await openWith('/review', LATER, { session: REVIEW, sentLast24h: 60 });
  assert.deepEqual(sendingButtons(), ['Send 2 invites'], 'in the bar');
  await pressKey(screen.getByRole('button', { name: 'Send 2 invites' }));
  assert.ok(within(screen.getByRole('dialog')).getByRole('button', { name: 'Send 2 invites' }));
  assert.deepEqual(sendingButtons(), ['Send 2 invites', 'Send 2 invites'], 'also in the 24-hour question');
});

for (const [list, people, inRow, forList, whenChosen] of [
  ['later', LATER, 'Send invite', 'Send all 2 invites', 'Send 2 invites'],
  ['failed', FAILED, 'Retry invite', 'Retry all 2 invites', 'Retry 2 invites'],
  ['later', LATER.slice(1), 'Send invite', 'Send 1 invite', 'Send 1 invite'],
  ['failed', FAILED.slice(1), 'Retry invite', 'Retry 1 invite', 'Retry 1 invite'],
]) {
  test(`every button that sends is marked in History: ${list}, ${people.length} in the list`, async () => {
    await openWith(`/history?status=${list}`, people);
    const inRows = people.map(() => inRow);
    assert.deepEqual(sendingButtons(), [forList, ...inRows]);
    await pressKey(screen.getByRole('checkbox', { name: 'Select this page' }));
    assert.deepEqual(sendingButtons(), [...inRows, whenChosen]);
  });
}

test('the button for the first 100 of a longer list is marked too', async () => {
  await openWith('/history?status=later', LATER, { total: 130 });
  assert.deepEqual(sendingButtons(), ['Send the first 100 invites', 'Send invite', 'Send invite']);
});

const PAUSE = { reason: 'login', message: 'Sign in to LinkedIn, then click Resume.' };
const openDuringRun = (path, type, routes) =>
  openWith(path, LATER, {
    routes: {
      'GET /api/health': { db: 'connected', browserReady: true, activeJob: { jobId: JOB, type } },
      'GET /api/connections': { items: [], total: 0, page: 1, totalPages: 1, counts: { all: 0 }, lastSync: null },
      ...routes,
    },
  });

for (const [where, path, type, label] of [
  ['a send on its own page', '/activity', 'send', 'Stop run'],
  ['a search on its own page', '/activity', 'fetch', 'Stop run'],
  ['a sync on its own page', '/connections', 'sync', 'Stop sync'],
  ['a sync on Activity', '/activity', 'sync', 'Stop sync'],
  ['a send in the dock', '/history', 'send', 'Stop run'],
  ['a search in the dock', '/history', 'fetch', 'Stop run'],
  ['a sync in the dock', '/history', 'sync', 'Stop sync'],
]) {
  test(`Stop is marked for the guard, running and paused: ${where}`, async () => {
    const { emit } = await openDuringRun(path, type, { [ABORT]: () => new Promise(() => {}) });
    assert.deepEqual(stoppingButtons(), [label], 'while it runs');
    await emit('needs_attention', PAUSE);
    assert.ok(screen.getByRole('button', { name: 'Resume' }));
    assert.deepEqual(stoppingButtons(), [label], 'while it is paused');
    await pressKey(screen.getByRole('button', { name: label }));
    assert.deepEqual(stoppingButtons(), ['Stopping…'], 'while it stops');
  });
}

test('a quick second click at the same spot does not send, a later one does', async () => {
  const { sent } = await openWith('/history', LATER);
  await clickAt(screen.getByRole('heading', { level: 1 }), 20, 20); // The guard compares with the last click, not the first.
  await clickAt(removeOf('Asha Verma'), 300, 200);
  await clickAt(sendTo('Ben Okafor'), 304, 203);
  assert.deepEqual(sent, []);

  await wait(720);
  await clickAt(sendTo('Ben Okafor'), 304, 203);
  await waitFor(() => assert.deepEqual(sent, [['Ben Okafor']]));
});

test('a quick second click changes nobody else: not in History, not a choice in Review, and opens no profile', async () => {
  const changes = [];
  const routes = {
    'POST /api/profiles/bulk-update': (_, body) => {
      changes.push(body);
      return { updatedCount: body.ids.length };
    },
  };
  const app = await openWith('/history', LATER, { routes, session: REVIEW });
  const heading = () => screen.getByRole('heading', { level: 1 });
  await clickAt(heading(), 300, 200);
  await clickAt(row('Asha Verma').getByRole('button', { name: 'Skip' }), 300, 200);
  assert.deepEqual(changes, []);
  const profile = screen.getByRole('link', { name: 'Asha Verma' });
  assert.equal(fireEvent.click(profile, { detail: 2, clientX: 300, clientY: 200 }), false, 'the profile opens');

  await app.goTo('/review');
  const choice = () => screen.getByRole('group', { name: 'Decision for Asha Verma' });
  await clickAt(heading(), 300, 200);
  await clickAt(within(choice()).getByRole('button', { name: 'Later' }), 300, 200);
  assert.equal(within(choice()).getByRole('button', { pressed: true }).textContent, 'Send');
  await wait(720);
  await clickAt(within(choice()).getByRole('button', { name: 'Later' }), 300, 200);
  assert.equal(within(choice()).getByRole('button', { pressed: true }).textContent, 'Later');
});

test('a quick click somewhere else sends', async () => {
  const { sent } = await openWith('/history', LATER);
  await clickAt(removeOf('Asha Verma'), 300, 200);
  await clickAt(sendTo('Ben Okafor'), 300, 260);
  await waitFor(() => assert.deepEqual(sent, [['Ben Okafor']]));
});

test('the keyboard sends without waiting', async () => {
  const { sent } = await openWith('/history', LATER);
  await clickAt(removeOf('Asha Verma'), 0, 0);
  await pressKey(sendTo('Ben Okafor'));
  await waitFor(() => assert.deepEqual(sent, [['Ben Okafor']]));
});

test('a quick second click still works on a button that sends nothing', async () => {
  await openWith('/history', LATER);
  await clickAt(removeOf('Asha Verma'), 300, 200);
  await clickAt(row('Asha Verma').getByRole('button', { name: 'Cancel' }), 300, 200);
  assert.ok(sendTo('Asha Verma'), 'Cancel did not work');
});

test('a double click beside a dialog closes it and does not send to the person underneath', async () => {
  const { sent } = await openWith('/history', LATER);
  await clickAt(screen.getByRole('button', { name: 'Past runs' }), 900, 60);
  const beside = screen.getByRole('dialog').parentElement;
  await act(async () => fireEvent.mouseDown(beside, { detail: 1, clientX: 300, clientY: 200 }));
  assert.ok(!screen.queryByRole('dialog'));
  // The dialog closes on the press, so a browser reports no first click, only the second one (seen in Chromium).
  await act(async () => fireEvent.click(sendTo('Asha Verma'), { detail: 2, clientX: 300, clientY: 200 }));
  await wait(50);
  assert.deepEqual(sent, []);
});

test('the second click of a double click that sends does not stop the run it started', async () => {
  const { sent, stops } = await openWith('/history?status=later', LATER);
  await clickAt(screen.getByRole('button', { name: 'Send all 2 invites' }), 300, 200);
  await clickAt(await screen.findByRole('button', { name: 'Stop run' }), 304, 203);
  assert.deepEqual(sent, [['Asha Verma', 'Ben Okafor']]);
  assert.deepEqual(stops(), []);

  await wait(720);
  await clickAt(screen.getByRole('button', { name: 'Stop run' }), 304, 203);
  assert.deepEqual(stops(), [ABORT]);
});

test('a quick second click at the same spot does not stop a run in the dock, one somewhere else does', async () => {
  const { stops } = await openDuringRun('/history', 'send');
  await clickAt(removeOf('Asha Verma'), 300, 200);
  await clickAt(screen.getByRole('button', { name: 'Stop run' }), 304, 203);
  assert.deepEqual(stops(), []);
  await clickAt(screen.getByRole('button', { name: 'Stop run' }), 304, 260);
  assert.deepEqual(stops(), [ABORT]);
});

test('the keyboard stops a run without waiting', async () => {
  const { stops } = await openDuringRun('/history', 'send');
  await clickAt(removeOf('Asha Verma'), 0, 0);
  await pressKey(screen.getByRole('button', { name: 'Stop run' }));
  assert.deepEqual(stops(), [ABORT]);
});
