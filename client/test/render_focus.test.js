import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFocus, openApp } from '../test-helpers/app.js';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

const person = (name, extra) => ({
  name,
  profileUrl: `https://www.linkedin.com/in/${name.toLowerCase().replace(' ', '-')}`,
  headline: 'Designer',
  ...extra,
});
const ASHA = person('Asha Fixture');
const BRAM = person('Bram Fixture');
const REVIEW = {
  autoconnect_staged_review_v1: {
    reviewData: { freshProfiles: [ASHA, BRAM], previouslyLater: [], previouslySkipped: [] },
    activeQuery: { company: 'Acme', location: '', role: '', maxFetch: 50 },
    decisions: {},
    savedNotice: '',
  },
};
const HISTORY = {
  'GET /api/profiles': {
    items: [ASHA, BRAM].map((row, i) => ({
      ...row,
      _id: `p${i}`,
      status: 'later',
      updatedAt: '2026-12-03T10:00:00.000Z',
    })),
    total: 2,
    page: 1,
    totalPages: 1,
    counts: { all: 2 },
  },
};

const title = () => screen.getByRole('heading', { level: 1 });
const button = (name, inside = screen) => inside.getByRole('button', { name });
const press = (element) =>
  act(async () => {
    element.focus();
    fireEvent.click(element);
  });
/** Longer than the page waits before it looks for a better place for the focus. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 90)));

test('a page change puts the focus on the title of the page and names the page in the tab', async () => {
  await openApp('/search');
  assertFocus(document.body, 'the page: opening the app moves nothing');
  assert.equal(document.title, 'Search - AutoConnect');

  await press(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Guide' }));
  assert.equal(window.location.pathname, '/guide');
  assertFocus(title(), 'the title of the Guide');
  assert.equal(document.title, 'Guide - AutoConnect');

  await press(within(screen.getByRole('complementary')).getByRole('link', { name: 'AutoConnect' }));
  assert.equal(window.location.pathname, '/');
  assertFocus(title(), 'the title of the landing page');
  assert.equal(document.title, 'AutoConnect');
});

test('when a pressed control disappears, the focus goes to the title', async () => {
  await openApp('/review', { session: REVIEW });
  fireEvent.change(screen.getByLabelText('Find a name or role'), { target: { value: 'nobody' } });
  await press(button('Show everyone'));
  assert.ok(!screen.queryByRole('button', { name: 'Show everyone' }));
  await waitFor(() => assertFocus(title(), 'the title'));
});

test('a control that was only disabled for a while gets the focus back', async () => {
  await openApp('/review', { session: REVIEW });
  const send = button('Send 2 invites');
  send.focus();
  send.blur(); // A browser does this when the button is disabled, jsdom does not.
  send.disabled = true;
  await act(async () => {}); // The page notices.
  assertFocus(document.body, 'nothing');
  send.disabled = false;
  await settle();
  assertFocus(send, 'the same button');
});

test('focus that the user took away with the mouse stays away', async () => {
  await openApp('/review', { session: REVIEW });
  fireEvent.change(screen.getByLabelText('Find a name or role'), { target: { value: 'nobody' } });
  const clear = button('Show everyone');
  clear.focus();
  fireEvent.pointerDown(title());
  clear.blur();
  await act(async () => fireEvent.click(clear));
  await settle();
  assertFocus(document.body, 'the page');
});

test('Go past this list moves the keyboard past everyone in it', async () => {
  await openApp('/review', { session: REVIEW });
  await press(button('Go past this list'));
  const list = screen.getByRole('list', { name: 'People to review' });
  const focused = document.activeElement;
  assert.equal(focused.textContent, 'End of the list');
  assert.ok(list.compareDocumentPosition(focused) & window.Node.DOCUMENT_POSITION_FOLLOWING);
});

test('the page scrolls again after a wider window closed the menu under an open question', async (t) => {
  let grow;
  let answerCount;
  window.matchMedia = () => ({
    matches: true,
    addEventListener: (_, listener) => (grow = listener),
    removeEventListener() {},
  });
  t.after(() => delete window.matchMedia);
  const app = await openApp('/review', { session: REVIEW });
  app.routes['GET /api/automation/daily-count'] = () => new Promise((resolve) => (answerCount = resolve));

  await press(button('Send 2 invites'));
  await press(button('Menu'));
  const menu = screen.getByRole('dialog', { name: 'Menu' });
  assert.ok(menu.contains(document.activeElement), 'the keyboard is not in the menu');
  assert.equal(document.body.style.overflow, 'hidden');

  await act(async () => answerCount({ sentLast24h: 59, dailySoftLimit: 60 })); // Only now does the app know that it has to ask.
  const question = screen.getByRole('dialog', { name: /goes over your daily limit/ });
  await act(async () => grow());
  assert.ok(!screen.queryByRole('dialog', { name: 'Menu' }), 'a wide window has no menu');
  assert.equal(document.body.style.overflow, 'hidden', 'the question is still open');
  await press(button('Cancel', within(question)));
  assert.ok(!screen.queryByRole('dialog'));
  assert.equal(document.body.style.overflow, '');
});

test('the menu of a small screen closes with Escape or a chosen page, and gives the focus back', async () => {
  await openApp('/search');
  await press(button('Menu'));
  await act(async () => fireEvent.keyDown(document.activeElement, { key: 'Escape' }));
  assert.ok(!screen.queryByRole('dialog'));
  assertFocus(button('Menu'), 'the button that opened it');

  await press(button('Menu'));
  await press(within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('link', { name: 'Guide' }));
  assert.ok(!screen.queryByRole('dialog'));
  assert.equal(window.location.pathname, '/guide');
  await waitFor(() => assertFocus(title(), 'the title of the Guide'));
});

test('a question closes once its action has a result, which the bar at the bottom then shows', async () => {
  await openApp('/history?status=later', {
    routes: { ...HISTORY, 'POST /api/profiles/bulk-update': { updatedCount: 2 } },
  });
  await press(screen.getByRole('checkbox', { name: 'Select this page' }));
  await press(button('Skip 2'));
  await press(button('Skip 2 people', within(screen.getByRole('dialog', { name: 'Skip 2 people?' }))));
  await waitFor(() => assert.ok(!screen.queryByRole('dialog')));
  const [announced, shown] = screen.getAllByText('Skipped 2 people.');
  assert.equal(announced.getAttribute('role'), 'status');
  button('Close', within(shown.parentElement)); // The one that can be seen stays until it is closed.
});

test('a second Stop is not sent while the first one waits for its answer', async () => {
  const app = await openApp('/search', {
    session: { autoconnect_active_job_v1: { jobId: 'job_1', type: 'fetch' } },
    routes: {
      'GET /api/health': { db: 'connected', browserReady: true, activeJob: { jobId: 'job_1', type: 'fetch' } },
      'POST /api/automation/abort/job_1': () => new Promise(() => {}),
    },
  });
  const dock = within(screen.getByRole('region', { name: 'Current run' }));
  await press(button(/^Stop/, dock));
  await press(button(/^Stop/, dock));
  assert.equal(app.requests.filter((request) => request === 'POST /api/automation/abort/job_1').length, 1);
});

test('Stop does not wait for a Resume that gets no answer, and its late failure is not reported', async () => {
  let refuse;
  const app = await openApp('/activity', {
    session: { autoconnect_active_job_v1: { jobId: 'job_1', type: 'fetch' } },
    routes: {
      'GET /api/health': { db: 'connected', browserReady: true, activeJob: { jobId: 'job_1', type: 'fetch' } },
      'POST /api/automation/resume/job_1': () => new Promise((_, reject) => (refuse = reject)),
      'POST /api/automation/abort/job_1': {},
    },
  });
  await app.emit('needs_attention', { reason: 'login', message: '' });
  await press(button('Resume'));
  await press(button('Stop run'));
  assert.ok(app.requests.includes('POST /api/automation/abort/job_1'));
  await act(async () => refuse(new Error('Too late.')));
  assert.ok(!screen.queryByText(/Too late/));
});
