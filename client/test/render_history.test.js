import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openApp } from '../test-helpers/app.js';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

// Everything a redesign may rename or give another role. The tests below never change for that.
const WORDS = {
  send: 'Send invite',
  retry: 'Retry invite',
  confirmRemove: 'Remove',
  unskip: 'Undo skip',
  confirmUnskip: 'Undo skip',
  statusRole: 'button',
  statusChosen: 'aria-pressed',
  search: 'Find a name, company or note',
  company: 'Company',
  location: 'Location',
  range: 'Date',
  sort: 'Order',
  limit: 'People per page',
  selectPage: 'Select this page',
  selectGroup: (group) => `Select everyone listed under ${group}`,
  noteOf: (name) => `Reason for skipping ${name}`,
  bulkLater: (n) => `Move ${n} to Later`,
  bulkSkip: (n) => `Skip ${n}`,
  bulkRemove: (n) => `Remove ${n}`,
  bulkSend: (n) => `Send ${n} ${n === 1 ? 'invite' : 'invites'}`,
  sendFirst: 'Send the first 100 invites',
  retryFirst: 'Retry the first 100 invites',
  sendAll: (n) => `Send all ${n} invites`,
  retryOne: 'Retry 1 invite',
  oneRun: /One run sends up to 100\./,
  overCap: /over your daily limit of 60 invites/,
  inRun: /In this run/,
  clearSelection: 'Clear selection',
  skipDialog: (n) => `Skip ${n} people?`,
  skipDialogNote: 'Reason, if you want to keep one',
  skipDialogConfirm: (n) => `Skip ${n} people`,
  removeDialog: (n) => `Remove ${n} people?`,
  removeDialogConfirm: (n) => `Remove ${n} people`,
  empty: 'Nobody matches these filters',
};

const ALL_COUNTS = ['sent', 'later', 'skipped', 'failed', 'accepted'];

const person = (id, name, status, more = {}) => ({
  _id: id,
  name,
  status,
  profileUrl: `https://www.linkedin.com/in/${id}/`,
  headline: 'Buyer',
  company: 'Acme',
  location: 'Pune',
  updatedAt: '2026-12-03T10:00:00.000Z',
  searchContext: { keywords: 'buyers' },
  ...more,
});

const PEOPLE = [
  person('p1', 'Asha Verma', 'later'),
  person('p2', 'Ben Okafor', 'later', { company: 'Globex' }),
  person('p3', 'Chitra Nair', 'later'),
  person('p4', 'Dev Malhotra', 'skipped', { skipNote: 'Wrong city' }),
  person('p5', 'Elif Kaya', 'failed', { errorReason: 'The Connect button was missing.' }),
  person('p6', 'Farid Haidari', 'sent', { sentAt: '2026-12-01T10:00:00.000Z' }),
];

/** The app on /history with a small database behind it. `sent` and `changes` record what the page asked for. */
async function openHistory(path = '/history', { people = PEOPLE, routes = {}, sentLast24h = 0 } = {}) {
  let db = people.map((row) => ({ ...row }));
  const lists = [];
  const sent = [];
  const changes = [];

  const list = (params) => {
    const limit = Number(params.get('limit'));
    const page = Number(params.get('page'));
    // The header asks for one row only to read the counts.
    if (limit !== 1) lists.push(Object.fromEntries(params));
    const status = params.get('status') || 'all';
    const company = params.get('company') || '';
    const q = (params.get('q') || '').toLowerCase();
    const inAnyStatus = db.filter(
      (row) =>
        (!company || (company === '__none__' ? !row.company : row.company === company)) &&
        row.name.toLowerCase().includes(q)
    );
    const found = inAnyStatus.filter((row) => status === 'all' || row.status === status);
    return {
      items: found.slice((page - 1) * limit, page * limit),
      total: found.length,
      page,
      totalPages: Math.max(1, Math.ceil(found.length / limit)),
      counts: Object.fromEntries([
        ['all', inAnyStatus.length],
        ...ALL_COUNTS.map((name) => [name, inAnyStatus.filter((row) => row.status === name).length]),
      ]),
      facets: {
        companies: [
          { value: 'Acme', count: 5 },
          { value: 'Globex', count: 1 },
        ],
        locations: [{ value: 'Pune', count: 6 }],
        blankCompanyCount: 2,
      },
    };
  };

  const app = await openApp(path, {
    routes: {
      'GET /api/profiles': list,
      'GET /api/automation/daily-count': { sentLast24h, dailySoftLimit: 60 },
      'POST /api/automation/send': (_, body) => {
        sent.push(body);
        return { jobId: 'job-1' };
      },
      'POST /api/profiles/bulk-update': (_, body) => {
        changes.push({ update: body });
        db = db.map((row) => (body.ids.includes(row._id) ? { ...row, ...body, _id: row._id } : row));
        return { updatedCount: body.ids.length };
      },
      'POST /api/profiles/bulk-delete': (_, body) => {
        changes.push({ remove: body.ids });
        db = db.filter((row) => !body.ids.includes(row._id));
        return { deletedCount: body.ids.length };
      },
      'PATCH /api/profiles/p4': (_, body) => {
        changes.push({ note: body });
        db = db.map((row) => (row._id === 'p4' ? { ...row, ...body } : row));
        return db.find((row) => row._id === 'p4');
      },
      ...routes,
    },
  });
  return { ...app, lists, sent, changes, list };
}

const press = (element, options) =>
  act(async () => {
    element.focus();
    fireEvent.click(element, options);
  });
const type = (element, value) => act(async () => fireEvent.change(element, { target: { value } }));
/** The row is looked up again each time: its buttons are replaced while it asks for a confirmation. A faded row of the last list is out of reach. */
const rowOf = (name) =>
  [...document.querySelectorAll('tr, li')].find((row) => row.textContent.includes(name) && !row.closest('[inert]'));
const inRow = (name, button) => within(rowOf(name)).getByRole('button', { name: button });
const button = (name) => screen.getByRole('button', { name });
const checkbox = (name) => screen.getByRole('checkbox', { name });
const statusFilter = (label) => screen.getByRole(WORDS.statusRole, { name: new RegExp(`^${label}.*\\d`) });
const urlParams = () => Object.fromEntries(new URLSearchParams(window.location.search));
/** What the dock and Activity call the run: it is kept with the run this tab follows. */
const runLabel = () => JSON.parse(sessionStorage.getItem('autoconnect_active_job_v1'))?.label;
const names = () => PEOPLE.map((row) => row.name).filter((name) => rowOf(name));

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('sending one person goes out at once under the soft cap', async () => {
  const { sent } = await openHistory();
  await press(inRow('Asha Verma', WORDS.send));
  await waitFor(() => assert.equal(sent.length, 1));
  assert.deepEqual(
    sent[0].selectedProfiles.map((row) => row.name),
    ['Asha Verma']
  );
  await waitFor(() => assert.equal(runLabel(), 'Later: Asha Verma'));
});

test('sending one person over the soft cap asks first, and Cancel sends nothing', async () => {
  const { sent } = await openHistory('/history', { sentLast24h: 60 });
  await press(inRow('Elif Kaya', WORDS.retry));
  let dialog = await screen.findByRole('dialog', { name: WORDS.overCap });
  assert.equal(sent.length, 0);
  await press(within(dialog).getByRole('button', { name: 'Cancel' }));
  assert.ok(!screen.queryByRole('dialog'));
  assert.equal(sent.length, 0);

  await press(inRow('Elif Kaya', WORDS.retry));
  dialog = await screen.findByRole('dialog');
  await press(within(dialog).getByRole('button', { name: 'Send 1 invite' }));
  await waitFor(() => assert.equal(sent.length, 1));
  await waitFor(() => assert.equal(runLabel(), 'Retry Elif Kaya'));
});

test('the 24-hour question counts invites sent after the page loaded', async () => {
  const { sent, routes } = await openHistory('/history', { sentLast24h: 3 });
  routes['GET /api/automation/daily-count'] = { sentLast24h: 60, dailySoftLimit: 60 };
  await press(inRow('Asha Verma', WORDS.send));
  assert.match(screen.getByRole('dialog').textContent, /Total after sending\s*61/);
  assert.equal(sent.length, 0);
});

test('the 24-hour question closes once it is answered, also when the send then fails', async () => {
  const start = deferred();
  await openHistory('/history', { sentLast24h: 60, routes: { 'POST /api/automation/send': () => start.promise } });
  await press(inRow('Asha Verma', WORDS.send));
  await press(within(screen.getByRole('dialog')).getByRole('button', { name: WORDS.bulkSend(1) }));
  assert.equal(screen.queryAllByRole('dialog').length, 0, 'the question is still open while the run starts');

  await act(async () => start.resolve(Promise.reject(new Error('The browser did not start.'))));
  assert.match(screen.getByRole('alert').textContent, /The browser did not start\./);
  assert.equal(screen.queryAllByRole('dialog').length, 0);
});

test('nothing is sent when the person changed after the list loaded', async () => {
  const { sent, routes, list } = await openHistory();
  routes['GET /api/profiles'] = (params) => {
    const res = list(params);
    return { ...res, items: res.items.map((row) => (row._id === 'p1' ? { ...row, status: 'sent' } : row)) };
  };
  await press(inRow('Asha Verma', WORDS.send));
  assert.match((await screen.findByRole('alert')).textContent, /Nothing was sent/);
  assert.equal(sent.length, 0);
});

test('an error stands above the buttons in the bar, and replaces what the action before it said', async (t) => {
  const { routes } = await openHistory('/history?status=later');
  const notices = () => screen.queryAllByText(/Skipped 1 person/);
  // Chosen first: a new selection closes the notice, and then the error would have nothing to replace.
  for (const name of ['Asha Verma', 'Ben Okafor']) await press(checkbox(`Select ${name}`));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await press(inRow('Chitra Nair', 'Skip'));
  await act(async () => t.mock.timers.tick(60_000));
  assert.equal(notices().length, 2, 'the notice stays until the next action, in the bar and for a screen reader');
  assert.equal(notices().filter((el) => el.getAttribute('role') === 'status').length, 1);
  t.mock.timers.reset();

  routes['POST /api/profiles/bulk-update'] = () => {
    throw new Error('Not saved.');
  };
  await press(button(WORDS.bulkSkip(2)));
  assert.equal(notices().length, 2, 'only asking does not replace it');
  await press(within(screen.getByRole('dialog')).getByRole('button', { name: WORDS.skipDialogConfirm(2) }));
  const alert = await screen.findByRole('alert');
  assert.match(alert.textContent, /Not saved/);
  assert.equal(notices().length, 0);
  // The bar is fixed to the bottom of the window and grows upwards. A button that sends stays where it is only while
  // the text comes before it.
  const send = button(WORDS.bulkSend(2));
  assert.ok(send.parentElement.contains(alert), 'the error is in the bar with the buttons');
  assert.ok(alert.compareDocumentPosition(send) & window.Node.DOCUMENT_POSITION_FOLLOWING);
});

test('people in the current run cannot be changed or chosen', async () => {
  const { sent, goTo } = await openHistory();
  await press(inRow('Asha Verma', WORDS.send));
  await waitFor(() => assert.equal(sent.length, 1));
  await goTo('/history');
  await waitFor(() => assert.match(rowOf('Asha Verma').textContent, WORDS.inRun));
  assert.ok(!within(rowOf('Asha Verma')).queryByRole('button'));
  assert.ok(!within(rowOf('Asha Verma')).queryByRole('checkbox'));
  assert.equal(inRow('Ben Okafor', WORDS.send).disabled, true, 'one run at a time');
});

test('Remove asks in the row before it removes', async () => {
  const { changes } = await openHistory();
  await press(inRow('Ben Okafor', 'Remove'));
  assert.deepEqual(changes, []);
  await press(inRow('Ben Okafor', 'Cancel'));
  assert.deepEqual(changes, []);
  assert.ok(inRow('Ben Okafor', WORDS.send), 'Cancel brings the row back');

  await press(inRow('Ben Okafor', 'Remove'));
  await press(inRow('Ben Okafor', WORDS.confirmRemove));
  assert.deepEqual(changes, [{ remove: ['p2'] }]);
  await waitFor(() => assert.equal(rowOf('Ben Okafor'), undefined));
  assert.match(
    screen
      .getAllByRole('status')
      .map((el) => el.textContent)
      .join(),
    /Removed 1 person/
  );
});

test('Undo skip asks first too, and Later does not', async () => {
  const { changes } = await openHistory();
  await press(inRow('Dev Malhotra', WORDS.unskip));
  assert.deepEqual(changes, []);
  await press(inRow('Dev Malhotra', 'Cancel'));
  await press(inRow('Dev Malhotra', 'Later'));
  assert.deepEqual(changes, [{ update: { ids: ['p4'], status: 'later' } }]);
  await press(inRow('Chitra Nair', 'Skip'));
  assert.deepEqual(changes.at(-1), { update: { ids: ['p3'], status: 'skipped' } });
  await press(inRow('Chitra Nair', WORDS.unskip));
  await press(inRow('Chitra Nair', WORDS.confirmUnskip));
  assert.deepEqual(changes.at(-1), { remove: ['p3'] });
});

test('the reason for a skip is saved on Enter and put back on Escape', async () => {
  const { changes } = await openHistory();
  const note = () => screen.getByRole('textbox', { name: WORDS.noteOf('Dev Malhotra') });
  assert.equal(note().value, 'Wrong city');

  note().focus();
  await type(note(), 'Typed by mistake');
  await act(async () => fireEvent.keyDown(note(), { key: 'Escape' }));
  assert.equal(note().value, 'Wrong city');
  assert.deepEqual(changes, []);

  note().focus();
  await type(note(), '  Moved to Oslo ');
  await act(async () => fireEvent.keyDown(note(), { key: 'Enter' }));
  assert.deepEqual(changes, [{ note: { skipNote: 'Moved to Oslo' } }]);
  await waitFor(() => assert.match(rowOf('Dev Malhotra').textContent, /Saved/));
  assert.equal(note().value, 'Moved to Oslo');
});

test('a reason that could not be saved says so and keeps the text', async () => {
  const { routes } = await openHistory();
  delete routes['PATCH /api/profiles/p4'];
  const note = screen.getByRole('textbox', { name: WORDS.noteOf('Dev Malhotra') });
  note.focus();
  await type(note, 'Moved to Oslo');
  await act(async () => fireEvent.blur(note));
  await waitFor(() => assert.match(rowOf('Dev Malhotra').textContent, /No fake answer for PATCH/));
  assert.equal(note.value, 'Moved to Oslo');
});

test('bulk Skip takes a note and leaves out people who are skipped already', async () => {
  const { changes } = await openHistory();
  for (const name of ['Asha Verma', 'Dev Malhotra', 'Elif Kaya']) await press(checkbox(`Select ${name}`));
  assert.ok(screen.getAllByText(/^3 selected$/).length > 0);
  assert.ok(button(WORDS.bulkLater(2)));
  await press(button(WORDS.bulkSkip(2)));
  const dialog = screen.getByRole('dialog', { name: WORDS.skipDialog(2) });
  await type(within(dialog).getByRole('textbox', { name: WORDS.skipDialogNote }), ' Not hiring ');
  assert.deepEqual(changes, []);
  await press(within(dialog).getByRole('button', { name: WORDS.skipDialogConfirm(2) }));
  assert.deepEqual(changes, [{ update: { ids: ['p1', 'p5'], status: 'skipped', skipNote: 'Not hiring' } }]);
  await waitFor(() => assert.ok(!screen.queryByText(/^\d selected$/)));
  assert.ok(screen.getAllByText('Skipped 2 people.').length > 0, 'the result stays when the selection goes');
});

test('bulk Remove asks first', async () => {
  const { changes } = await openHistory();
  for (const name of ['Asha Verma', 'Elif Kaya']) await press(checkbox(`Select ${name}`));
  await press(button(WORDS.bulkRemove(2)));
  const dialog = screen.getByRole('dialog', { name: WORDS.removeDialog(2) });
  assert.deepEqual(changes, []);
  await press(within(dialog).getByRole('button', { name: WORDS.removeDialogConfirm(2) }));
  assert.deepEqual(changes, [{ remove: ['p1', 'p5'] }]);
});

test('Send for a selection sends exactly those people', async () => {
  const { sent } = await openHistory();
  for (const name of ['Asha Verma', 'Chitra Nair']) await press(checkbox(`Select ${name}`));
  await press(button(WORDS.bulkSend(2)));
  await waitFor(() => assert.equal(sent.length, 1));
  assert.deepEqual(
    sent[0].selectedProfiles.map((row) => row._id),
    ['p1', 'p3']
  );
  await waitFor(() => assert.equal(runLabel(), 'Send 2 saved for later'));
});

test('sending a whole list takes the first 100 of every page, through the soft cap', async () => {
  const people = Array.from({ length: 130 }, (_, i) => person(`x${i}`, `Invented Person ${i}`, 'later'));
  const { sent, lists } = await openHistory('/history?status=later', { people });
  await press(button(WORDS.sendFirst));
  const dialog = await screen.findByRole('dialog');
  assert.equal(sent.length, 0);
  await press(within(dialog).getByRole('button', { name: 'Send 100 invites' }));
  await waitFor(() => assert.equal(sent.length, 1));
  assert.equal(sent[0].selectedProfiles.length, 100);
  await waitFor(() => assert.equal(runLabel(), 'Saved for later queue'));
  assert.equal(lists.at(-1).limit, '100');
});

test('retrying a whole list sends the failed people', async () => {
  const { sent } = await openHistory('/history?status=failed');
  await press(button(WORDS.retryOne));
  await waitFor(() => assert.equal(sent.length, 1));
  assert.deepEqual(
    sent[0].selectedProfiles.map((row) => row._id),
    ['p5']
  );
  await waitFor(() => assert.equal(runLabel(), 'Retry failed queue'));
});

for (const [status, label] of [
  ['later', WORDS.sendFirst],
  ['failed', WORDS.retryFirst],
]) {
  test(`more than 100 people: the button names the first 100, and the page says why (${status})`, async () => {
    const people = Array.from({ length: 101 }, (_, i) => person(`x${i}`, `Invented Person ${i}`, status));
    await openHistory(`/history?status=${status}`, { people });
    assert.ok(button(label));
    assert.ok(screen.getByText(WORDS.oneRun));
  });
}

test('exactly 100 people are still "all", without a word about the limit of one run', async () => {
  const people = Array.from({ length: 100 }, (_, i) => person(`x${i}`, `Invented Person ${i}`, 'later'));
  await openHistory('/history?status=later', { people });
  assert.ok(button(WORDS.sendAll(100)));
  assert.ok(!screen.queryByText(WORDS.oneRun));
});

for (const [status, label] of [
  ['later', WORDS.bulkSend(1)],
  ['failed', WORDS.retryOne],
]) {
  test(`a list of one person offers one invite, not "all 1" (${status})`, async () => {
    await openHistory(`/history?status=${status}`, { people: [person('x1', 'Invented Person', status)] });
    assert.ok(button(label));
    assert.ok(!screen.queryByRole('button', { name: /\ball\b.*invite|invites/ }));
  });
}

test('a slow answer for an earlier filter never replaces the newer list', async () => {
  const { routes, list } = await openHistory();
  const slow = deferred();
  let slowAsked = 0;
  routes['GET /api/profiles'] = (params) => {
    if (params.get('status') !== 'failed') return list(params);
    slowAsked += 1;
    return slow.promise.then(() => list(params));
  };
  await press(statusFilter('Failed'));
  assert.equal(slowAsked, 1);
  assert.deepEqual(names(), [], 'rows of the earlier filter are out of reach while the next list loads');
  await press(statusFilter('Later'));
  assert.deepEqual(names(), ['Asha Verma', 'Ben Okafor', 'Chitra Nair']);
  await act(async () => {
    slow.resolve();
    await new Promise((done) => setTimeout(done, 20));
  });
  assert.deepEqual(names(), ['Asha Verma', 'Ben Okafor', 'Chitra Nair']);
  assert.deepEqual(urlParams(), { status: 'later' });
});

test('every filter ends up in the URL and in the request', async () => {
  const { lists } = await openHistory('/history?page=2&limit=50');
  await press(statusFilter('Later'));
  assert.deepEqual(urlParams(), { status: 'later', limit: '50' }, 'a new filter starts at page 1');
  await type(screen.getByRole('combobox', { name: WORDS.company }), 'Acme');
  await type(screen.getByRole('combobox', { name: WORDS.location }), '__none__');
  await type(screen.getByRole('combobox', { name: WORDS.range }), '7d');
  await type(screen.getByRole('combobox', { name: WORDS.sort }), 'name_asc');
  await press(button('By company'));
  const chosen = { status: 'later', company: 'Acme', location: '__none__', range: '7d', sort: 'name_asc' };
  assert.deepEqual(urlParams(), { ...chosen, view: 'company', limit: '50' });
  assert.deepEqual(lists.at(-1), { ...chosen, page: '1', limit: '50' });

  await type(screen.getByRole('searchbox', { name: WORDS.search }), ' chitra ');
  assert.equal(urlParams().q, undefined, 'typing waits a moment');
  await waitFor(() => assert.equal(urlParams().q, 'chitra'));
  await waitFor(() => assert.deepEqual(names(), ['Chitra Nair']));
  assert.equal(lists.at(-1).q, 'chitra');
});

test('a link with filters opens with those filters, and Clear filters drops them', async () => {
  const { goTo, lists } = await openHistory();
  await goTo('/history?status=later&company=__none__&q=zed');
  assert.deepEqual(lists.at(-1), { status: 'later', company: '__none__', q: 'zed', page: '1', limit: '25' });
  assert.equal(statusFilter('Later').getAttribute(WORDS.statusChosen), 'true');
  assert.equal(statusFilter('Failed').getAttribute(WORDS.statusChosen), 'false');
  assert.equal(screen.getByRole('combobox', { name: WORDS.company }).value, '__none__');
  assert.equal(screen.getByRole('searchbox', { name: WORDS.search }).value, 'zed');
  assert.ok(screen.getByText(WORDS.empty));
  await press(screen.getAllByRole('button', { name: 'Clear filters' })[0]);
  assert.deepEqual(urlParams(), { status: 'later' }, 'the status is a choice of its own');
  await waitFor(() => assert.deepEqual(names(), ['Asha Verma', 'Ben Okafor', 'Chitra Nair']));
});

const shownLine = () => document.querySelector('.shown').textContent;

test('a filter says on the page that it hides people, and each one can be taken off', async () => {
  await openHistory();
  assert.equal(shownLine(), '6 people');
  await type(screen.getByRole('combobox', { name: WORDS.company }), 'Globex');
  await waitFor(() => assert.deepEqual(names(), ['Ben Okafor']));
  assert.match(shownLine(), /^1 of 6 people filtered by/);
  assert.match(
    statusFilter('All').textContent,
    /^All 1$/,
    'the number on the chosen status is the number of people listed'
  );
  assert.match(statusFilter('Failed').textContent, /^Failed 0$/);

  await type(screen.getByRole('searchbox', { name: WORDS.search }), 'zed');
  await waitFor(() => screen.getByText(WORDS.empty));
  await press(button('Remove the filter Search: “zed”'));
  await waitFor(() => assert.deepEqual(names(), ['Ben Okafor']));
  assert.equal(screen.getByRole('searchbox', { name: WORDS.search }).value, '');

  await press(button('Remove the filter Company: Globex'));
  await waitFor(() => assert.equal(names().length, PEOPLE.length));
  assert.equal(shownLine(), '6 people');
  assert.deepEqual(urlParams(), {});
});

test('a list that is loading says so, keeps the last rows out of reach, and an empty status explains itself', async () => {
  const { routes, list } = await openHistory();
  const slow = deferred();
  routes['GET /api/profiles'] = (params) => slow.promise.then(() => list(params));
  await press(statusFilter('Accepted'));
  assert.equal(shownLine(), 'Loading people…');
  const old = screen.getByRole('link', { name: 'Asha Verma' });
  assert.ok(old.closest('[inert]'), 'the rows of the last list can still be used');
  assert.equal(old.closest('[aria-busy]').getAttribute('aria-busy'), 'true');

  await act(async () => slow.resolve());
  await waitFor(() => screen.getByRole('heading', { name: 'Nobody has accepted yet' }));
  assert.ok(!screen.queryByRole('link', { name: 'Asha Verma' }));
  await press(button('Show everyone'));
  await waitFor(() => assert.equal(names().length, PEOPLE.length));
});

test('sending to one person does not look like sending to everyone', async () => {
  const slow = deferred();
  const { routes } = await openHistory('/history?status=later');
  routes['GET /api/automation/daily-count'] = () => slow.promise.then(() => ({ sentLast24h: 0, dailySoftLimit: 60 }));
  await press(inRow('Asha Verma', 'Send invite'));
  within(rowOf('Asha Verma')).getByText('Starting…');
  button(WORDS.sendAll(3));
  await act(async () => slow.resolve());
});

test('while the number of everyone saved is unknown, the line does not make one up', async () => {
  const { routes, list } = await openHistory('/history?q=zed', { people: [] });
  assert.match(shownLine(), /^0 (of 0 )?people filtered by/);
  routes['GET /api/profiles'] = (params) => {
    if (params.get('limit') === '1') throw new Error('No answer');
    return list(params);
  };
  assert.doesNotMatch(shownLine(), /null/);
});

test('the person being changed says so until the row shows the change', async () => {
  const slow = deferred();
  const slowList = deferred();
  const { routes, list } = await openHistory('/history?status=later', {
    routes: { 'POST /api/profiles/bulk-update': () => slow.promise.then(() => ({ updatedCount: 1 })) },
  });
  routes['GET /api/profiles'] = (params) => slowList.promise.then(() => list(params));
  await press(inRow('Asha Verma', 'Skip'));
  within(rowOf('Asha Verma')).getByText('Saving…');
  assert.ok(!within(rowOf('Ben Okafor')).queryByText('Saving…'));
  await act(async () => slow.resolve());
  within(rowOf('Asha Verma')).getByText('Saving…');
  assert.ok(!screen.queryByText(/^Skipped 1/), 'it says that it is done while the row says that it is not');
  await act(async () => slowList.resolve());
  await waitFor(() => assert.ok(!screen.queryByText('Saving…')));
  screen.getAllByText(/^Skipped 1/);
});

test('paging and rows per page live in the URL too', async () => {
  const people = Array.from({ length: 60 }, (_, i) => person(`x${i}`, `Invented Person ${i}`, 'later'));
  const { lists } = await openHistory('/history', { people });
  await press(button('Next'));
  assert.deepEqual(urlParams(), { page: '2' });
  assert.equal(lists.at(-1).page, '2');
  await type(screen.getByRole('combobox', { name: WORDS.limit }), '50');
  assert.deepEqual(urlParams(), { limit: '50' });
});

test('checkboxes: shift-click takes the range, page and group show a part selection', async () => {
  await openHistory('/history?view=company');
  // By company the order on screen is Asha, Chitra, Dev, Elif (Acme), then Ben (Globex).
  await press(checkbox('Select Asha Verma'));
  await press(checkbox('Select Dev Malhotra'), { shiftKey: true });
  assert.equal(checkbox('Select Chitra Nair').checked, true);
  assert.equal(checkbox('Select Elif Kaya').checked, false);
  assert.equal(checkbox(WORDS.selectPage).indeterminate, true);
  assert.equal(checkbox(WORDS.selectGroup('Acme')).indeterminate, true);
  assert.equal(checkbox(WORDS.selectGroup('Globex')).indeterminate, false);

  await press(checkbox(WORDS.selectGroup('Acme')));
  assert.equal(checkbox('Select Elif Kaya').checked, true);
  assert.equal(checkbox(WORDS.selectGroup('Acme')).checked, true);
  assert.equal(checkbox(WORDS.selectPage).indeterminate, true);
  await press(checkbox(WORDS.selectPage));
  assert.equal(checkbox('Select Ben Okafor').checked, true);
  assert.equal(checkbox(WORDS.selectPage).checked, true);
  await press(button(WORDS.clearSelection));
  assert.equal(checkbox('Select Ben Okafor').checked, false);
  assert.equal(checkbox(WORDS.selectPage).indeterminate, false);
});

const commands = (name) => [...inRow(name, 'Remove').parentElement.children];
const labels = (name) => commands(name).map((el) => el.textContent);
const columns = (name) => commands(name).map((el) => el.style.gridArea);
/** The columns that the style sheet gives the buttons of a row. The tests do not load it, so it is read here. */
function columnsInStyles(selector) {
  const css = fs.readFileSync(new URL('../src/styles/people-columns.css', import.meta.url), 'utf8');
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `people-columns.css has no rule for ${selector}`);
  return css
    .slice(start, css.indexOf('}', start))
    .match(/grid-template: '([^']+)'/)[1]
    .split(' ');
}

test('among everyone, every button has a column of its own, so the sending buttons stand in one column', async () => {
  await openHistory();
  assert.deepEqual(labels('Elif Kaya'), [WORDS.retry, 'Later', 'Skip', 'Remove']);
  assert.deepEqual(columns('Elif Kaya'), ['send', 'later', 'skip', 'remove']);
  assert.deepEqual(labels('Asha Verma'), [WORDS.send, 'Skip', 'Remove'], 'someone in Later is not offered Later');
  assert.deepEqual(columns('Asha Verma'), ['send', 'skip', 'remove']);
  assert.ok(rowOf('Asha Verma').parentElement.matches('.people:not(.later, .skipped)'));
  assert.deepEqual(columnsInStyles('.people .acts'), ['send', 'later', 'skip', 'remove']);
});

test('a list of only Later people has no empty column', async () => {
  await openHistory('/history?status=later');
  assert.deepEqual(labels('Asha Verma'), [WORDS.send, 'Skip', 'Remove']);
  assert.ok(rowOf('Asha Verma').parentElement.matches('.people.later'));
  assert.deepEqual(columnsInStyles('.people.later li .acts'), columns('Asha Verma'));
});
