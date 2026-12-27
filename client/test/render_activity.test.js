import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFocus, openApp } from '../test-helpers/app.js';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

const JOB = 'job_fixture_3';
const JOB_KEY = 'autoconnect_active_job_v1';
const QUEUE_KEY = 'autoconnect_staged_review_v1';
const person = (name, headline) => ({
  name,
  profileUrl: `https://www.linkedin.com/in/${name.toLowerCase().replace(' ', '-')}`,
  headline,
});
const ASHA = person('Asha Fixture', 'Designer');
const BRAM = person('Bram Fixture', 'Engineer');
const CHEN = person('Chen Fixture', 'Recruiter');
const PEOPLE = [ASHA, BRAM, CHEN];
const SEARCH = {
  company: 'Acme',
  location: 'Pune',
  role: 'Designer',
  maxFetch: 50,
  queryPreview: 'Acme AND Pune AND Designer',
};
const queueOf = (freshProfiles, unsaved = false) => ({
  reviewData: { freshProfiles, previouslyLater: [], previouslySkipped: [] },
  activeQuery: SEARCH,
  decisions: Object.fromEntries(
    freshProfiles.map((p) => [p.profileUrl, { status: unsaved ? 'later' : 'send', note: '', saved: false }])
  ),
  savedNotice: '',
});
const RESUME = `/api/automation/resume/${JOB}`;
const STOP = `/api/automation/abort/${JOB}`;
const activeJob = (type) => ({
  'GET /api/health': { db: 'connected', browserReady: true, activeJob: { jobId: JOB, type } },
});

const RUN = { name: 'Current run' };
/** The run on its own page: what happens now, how far it is and Stop. */
const panel = () => within(within(screen.getByRole('main')).getByRole('region', RUN));
/** The bar at the bottom of the window: any run on the pages that do not show it, and a paused run on its own page. */
const findBar = () => screen.queryAllByRole('region', RUN).find((region) => !screen.getByRole('main').contains(region));
const pausedBar = () => within(screen.getByRole('region', { name: 'Paused run' }));
const heading = (name) => screen.getByRole('heading', { level: 2, name });
const rowOf = ({ name }) => within(screen.getByRole('link', { name }).closest('li'));
const peopleLists = () => screen.queryAllByRole('list', { name: /^People in (this|your last) run$/ });
const names = () =>
  peopleLists().flatMap((list) =>
    within(list)
      .queryAllByRole('link')
      .map((link) => link.textContent)
  );
/** What each row says about its person, without the time and the reason. */
const standings = () =>
  peopleLists().flatMap((list) => [...list.querySelectorAll('.chip')].map((chip) => chip.textContent));
/** The progress bar is only for the eye, so it has no role to find it by. */
const progress = () =>
  Math.round(
    parseFloat(within(screen.getByRole('main')).getByRole('region', RUN).querySelector('.used i').style.width)
  );
const LIVE = '[aria-live], [role="status"], [role="alert"], [role="timer"]';
const status = () => screen.getByRole('status').textContent;
const click = (name, inside = screen) => act(async () => fireEvent.click(inside.getByRole('button', { name })));

/** The page as this tab sees a send that it started from Review. */
async function openSend({ people = PEOPLE, routes, unknownRuns } = {}) {
  const app = await openApp('/activity', {
    session: {
      [QUEUE_KEY]: queueOf(people),
      [JOB_KEY]: {
        jobId: JOB,
        type: 'send',
        label: '',
        search: null,
        fromReview: true,
        batch: people,
        startedAt: Date.now(),
      },
    },
    routes: { [`POST ${RESUME}`]: { ok: true }, [`POST ${STOP}`]: { ok: true }, ...routes },
    unknownRuns,
  });
  let index = 0;
  const report = (target, state, errorReason) => {
    if (state === 'visiting') index += 1;
    return app.emit('send_progress', { index, total: people.length, ...target, state, errorReason });
  };
  return {
    ...app,
    visit: (target) => report(target, 'visiting'),
    settle: async (target, state = 'sent', errorReason = undefined) => {
      await report(target, 'visiting');
      await report(target, state, errorReason);
    },
    wait: (remainingSec, next) =>
      app.emit('delay_tick', { remainingSec, totalDelaySec: 40, nextProfileName: next.name }),
    finish: (message, extra) =>
      app.emit('job_done', { type: 'send', status: 'completed', summary: {}, message, ...extra }),
  };
}

/** The page after this tab's search has ended. `found` is what it put into Review. */
async function openFinishedSearch({ status: outcome = 'completed', message, found, queue, routes } = {}) {
  const app = await openApp('/activity', {
    session: {
      ...(queue && { [QUEUE_KEY]: queue }),
      [JOB_KEY]: { jobId: JOB, type: 'fetch', label: SEARCH.queryPreview, search: SEARCH, startedAt: Date.now() },
    },
    routes,
  });
  if (found) await app.emit('fetch_complete', queueOf(found).reviewData);
  await app.emit('job_done', {
    type: 'fetch',
    status: outcome,
    summary: found ? { freshCount: found.length, totalScraped: found.length } : {},
    message,
  });
  return app;
}

test('a send shows who is being invited, then who is next and in how many seconds', async () => {
  const send = await openSend();
  heading('Sending 3 invites');
  assert.deepEqual(
    names(),
    PEOPLE.map((p) => p.name)
  );
  rowOf(BRAM).getByText('Engineer');

  await send.visit(ASHA);
  assert.equal(panel().getByText(ASHA.name).parentElement.textContent, 'Inviting Asha Fixture now');
  assert.deepEqual(standings(), ['Inviting now', 'Waiting', 'Waiting']);
  assert.equal(progress(), 0);

  await send.settle(ASHA);
  await send.wait(34, BRAM);
  rowOf(ASHA).getByText(/^\d\d:\d\d$/);
  assert.equal(panel().getByText(BRAM.name).parentElement.textContent, 'Next invite in 34 seconds, to Bram Fixture');
  assert.deepEqual(standings(), ['Sent', 'Next, in 34 s', 'Waiting']);
  panel().getByText('1 sent, 2 to go');
  assert.equal(progress(), 33);

  await send.wait(1, BRAM);
  rowOf(BRAM).getByText('Next, in 1 s');
  assert.equal(panel().getByText(BRAM.name).parentElement.textContent, 'Next invite in 1 second, to Bram Fixture');
});

for (const { what, from, start, title } of [
  {
    what: 'a send started from Review',
    from: '/review',
    start: () => click('Send 3 invites'),
    title: 'Sending 3 invites',
  },
  {
    what: 'a search started from Search',
    from: '/search',
    start: async () => {
      await click('Find people');
      await click('Find people', within(screen.getByRole('dialog')));
    },
    title: 'Finding people',
  },
]) {
  // The status line cannot do this: it comes with the page, and a region added together with its text is not read out.
  test(`${what} puts the focus on what is running now`, async () => {
    await openApp(from, {
      session: { [QUEUE_KEY]: queueOf(PEOPLE) },
      routes: { 'POST /api/automation/send': { jobId: JOB }, 'POST /api/automation/fetch': { jobId: JOB } },
    });
    await start();
    assert.equal(window.location.pathname, '/activity');
    assertFocus(screen.getByRole('heading', { name: title }), `"${title}"`);
  });
}

test('the countdown is not announced every second', async () => {
  const send = await openSend();
  await send.settle(ASHA);
  const announced = status();
  assert.equal(announced, 'Invites are being sent.');
  await send.wait(34, BRAM);
  await send.wait(33, BRAM);
  assert.equal(status(), announced);
  assert.ok(!panel().getByText('33 seconds').closest(LIVE));
  assert.ok(!rowOf(BRAM).getByText('Next, in 33 s').closest(LIVE));
});

test('while the connection to a send is lost, no old countdown is shown as current', async () => {
  const send = await openSend({ routes: activeJob('send'), unknownRuns: [JOB] });
  await send.settle(ASHA);
  await send.wait(97, BRAM); // More than a clock can show, because the time of an invite is on the page too.

  await panel().findByText('Reconnecting to the run.');
  assert.deepEqual(standings(), ['Sent', 'Reconnecting', 'Waiting']);
  assert.equal(screen.queryAllByText(/97/).length, 0, 'the last known countdown is still on the page');
  panel().getByRole('button', { name: 'Stop run' });
});

test('everyone in a send shows how it went, and a failed person why', async () => {
  const send = await openSend();
  await send.settle(ASHA, 'failed', 'LinkedIn asked for an email address');
  await send.settle(BRAM, 'already_connected');
  await send.settle(CHEN, 'already_pending', 'Already pending on LinkedIn');
  rowOf(ASHA).getByText('Failed');
  rowOf(ASHA).getByText('LinkedIn asked for an email address');
  rowOf(BRAM).getByText('Already connected');
  rowOf(CHEN).getByText('Already invited');
  assert.ok(!rowOf(CHEN).queryByText('Already pending on LinkedIn'), 'the reason only repeats the state');
  assert.equal(progress(), 100);
  screen.getByText('1 failed, 1 already connected, 1 already invited');
});

test('somebody the server passed over without a word is shown as left out, not as waiting', async () => {
  const send = await openSend();
  await send.settle(BRAM);
  assert.deepEqual(standings(), ['Left out', 'Sent', 'Waiting']);
  rowOf(ASHA).getByText('Already invited or connected');
});

test('a paused send says why, waits, and goes on after Resume', async () => {
  const send = await openSend();
  await send.settle(ASHA);
  await send.wait(12, BRAM);
  await send.emit('needs_attention', { reason: 'login', message: 'Sign in to LinkedIn, then click Resume.' });

  assert.equal(status(), 'Run paused. Sign in to LinkedIn, then click Resume.');
  pausedBar().getByText('Sign in to LinkedIn, then click Resume.');
  const bar = screen.getByRole('region', { name: 'Paused run' });
  assert.ok(!bar.closest(LIVE) && !bar.querySelector(LIVE), 'the pause is announced twice');
  panel().getByRole('heading', { name: 'Sending is paused' });
  panel().getByText('The run waits here until you resume it.');
  assert.deepEqual(standings(), ['Sent', 'Paused', 'Waiting']);
  assert.equal(screen.queryAllByText(/12 s/).length, 0, 'no countdown while nothing counts down');
  assert.ok(!panel().queryByRole('button'), 'its buttons are with the reason, once');
  pausedBar().getByRole('button', { name: 'Stop run' });

  pausedBar().getByRole('button', { name: 'Resume' }).focus();
  await click('Resume', pausedBar());
  assert.ok(send.requests.includes(`POST ${RESUME}`));
  await send.emit('resumed', {});
  assert.ok(!screen.queryByRole('region', { name: 'Paused run' }), 'the bar of the pause is still there');
  assert.ok(!screen.queryByRole('button', { name: 'Resume' }));
  panel().getByRole('button', { name: 'Stop run' });
  assertFocus(heading('Sending 3 invites'), 'the title of the run once Resume is gone');
  assert.equal(status(), 'Invites are being sent.');
});

test('a pause while the focus is on Stop puts it on the title that says so', async () => {
  const send = await openSend();
  await send.visit(ASHA);
  panel().getByRole('button', { name: 'Stop run' }).focus();
  await send.emit('needs_attention', { reason: 'login', message: '' });
  assertFocus(heading('Sending is paused'), 'the title of the paused run once its Stop has moved');
});

test('a Stop that fails says so and leaves the run going', async () => {
  const send = await openSend({ routes: { [`POST ${STOP}`]: () => Promise.reject(new Error('Connection lost')) } });
  await send.visit(ASHA);
  panel().getByRole('button', { name: 'Stop run' }).focus();
  await click('Stop run', panel());
  assert.match(screen.getByRole('alert').textContent, /^Could not stop the run: ./);
  heading('Sending 3 invites');
  assertFocus(panel().getByRole('button', { name: 'Stop run' }), 'Stop, to try again');
});

test('a Resume that fails says so and leaves the run paused', async () => {
  const send = await openSend({ routes: { [`POST ${RESUME}`]: () => Promise.reject(new Error('Connection lost')) } });
  await send.emit('needs_attention', { reason: 'login', message: '' });
  await click('Resume', pausedBar());
  assert.match(pausedBar().getByRole('alert').textContent, /^Could not resume: ./);
  pausedBar().getByRole('button', { name: 'Resume' });
});

test('stopping a send keeps the others for Review, also after leaving the page and coming back', async () => {
  const send = await openSend();
  await send.settle(ASHA);
  await send.wait(20, BRAM);
  panel().getByText('Stopping keeps everyone not yet invited in Review.');
  panel().getByRole('button', { name: 'Stop run' }).focus();
  await click('Stop run', panel());
  assert.ok(send.requests.includes(`POST ${STOP}`));
  await send.finish('Stopped by user', { status: 'aborted' });

  const check = () => {
    heading('1 invite sent');
    screen.getByText('Stopped by you');
    assert.equal(screen.getByRole('link', { name: 'Review remaining 2 people' }).getAttribute('href'), '/review');
    screen.getByRole('link', { name: 'View in History' });
    screen.getByRole('heading', { name: 'People in your last run' });
    assert.deepEqual([names(), standings()], [[ASHA.name], ['Sent']]);
  };
  check();
  assertFocus(heading('1 invite sent'), 'the result once Stop run is gone');
  await send.goTo('/review');
  await send.goTo('/activity');
  check();
});

test('a finished send shows its numbers and leads to History, and Dismiss clears it', async () => {
  const send = await openSend();
  for (const target of PEOPLE) await send.settle(target);
  await send.finish('Run finished — 3 sent, 0 failed.', { summary: { sentCount: 3, failedCount: 0 } });

  heading('3 invites sent');
  assert.match(status(), /^3 invites sent\.$/);
  assert.ok(!screen.queryByText(/Run finished/), 'the title already has the numbers');
  assert.equal(screen.getByRole('link', { name: 'View in History' }).getAttribute('href'), '/history');
  assert.ok(!screen.queryByRole('link', { name: /^Review / }), 'nobody is left to review');

  screen.getByRole('button', { name: 'Dismiss' }).focus();
  await click('Dismiss');
  assertFocus(heading('Nothing is running'), 'the title once the result is gone');
});

test('a finished search leads to Review and offers a new one', async () => {
  await openFinishedSearch({ found: [ASHA, BRAM], message: 'LinkedIn showed 2 people, all of them new.' });
  heading('2 people found');
  screen.getByText('LinkedIn showed 2 people, all of them new.');
  assert.equal(screen.getByRole('link', { name: 'Review 2 people' }).getAttribute('href'), '/review');
  screen.getByRole('button', { name: 'New search' });
  screen.getByRole('button', { name: 'Dismiss' });
  assert.ok(!screen.queryByRole('button', { name: 'Retry search' }), 'it did not fail');
});

test('a failed search says why and can be started again with the same words', async () => {
  const bodies = [];
  await openFinishedSearch({
    status: 'failed',
    message: 'LinkedIn did not load.',
    routes: {
      'POST /api/automation/fetch': (_query, body) => {
        bodies.push(body);
        return { jobId: 'job_fixture_4' };
      },
    },
  });
  heading('Search stopped before it finished');
  screen.getByText('LinkedIn did not load.');
  screen.getByRole('button', { name: 'Retry search' }).focus();
  await click('Retry search');
  assert.deepEqual([bodies.length, bodies[0].company, bodies[0].role], [1, SEARCH.company, SEARCH.role]);
  assertFocus(heading('Finding people'), 'the title of the run once Retry search is gone');
  assert.equal(status(), 'The search is running.');
});

test('New search and Retry search ask before they clear people out of Review', async () => {
  const app = await openFinishedSearch({
    status: 'failed',
    message: 'LinkedIn did not load.',
    queue: queueOf([ASHA, BRAM], true),
  });
  const saved = sessionStorage.getItem(QUEUE_KEY);

  await click('Retry search');
  const retry = within(screen.getByRole('dialog', { name: 'Retry this search?' }));
  retry.getByText(/^2 people will leave Review/);
  await click('Cancel', retry);
  assert.equal(sessionStorage.getItem(QUEUE_KEY), saved);
  assert.ok(!app.requests.includes('POST /api/automation/fetch'));

  await click('New search');
  await click('New search', within(screen.getByRole('dialog', { name: 'Start a new search?' })));
  assert.equal(window.location.pathname, '/search');
  await waitFor(() => assert.equal(sessionStorage.getItem(QUEUE_KEY), null));
});

test('a send from another tab counts everyone in it and lists only the outcomes that arrive', async () => {
  const app = await openApp('/activity', { routes: activeJob('send') });
  heading('Sending invites');
  await app.emit('send_progress', { index: 1, total: 5, ...ASHA, state: 'sent' });
  await app.emit('send_progress', { index: 2, total: 5, ...BRAM, state: 'visiting' });
  heading('Sending 5 invites');
  assert.deepEqual([names(), standings()], [[ASHA.name], ['Sent']]);
  panel().getByText('1 sent, 4 to go');
  assert.equal(progress(), 20);
  assert.equal(panel().getByText(BRAM.name).parentElement.textContent, 'Inviting Bram Fixture now');
});

test("a send from another tab is not mixed up with this tab's earlier one", async () => {
  // Without a database this tab offers to look again, and then finds the other tab's run.
  const send = await openSend({
    people: [ASHA, BRAM],
    routes: { 'GET /api/health': { db: 'disconnected', browserReady: true, activeJob: null } },
  });
  await send.settle(ASHA);
  await send.finish('Stopped by user', { status: 'aborted' });

  Object.assign(send.routes, activeJob('send'));
  await click('Try again');
  await send.emit('send_progress', { index: 1, total: 4, ...CHEN, state: 'visiting' });
  heading('Sending 4 invites');
  assert.deepEqual(names(), []);
  panel().getByText('4 to go');
  assert.equal(progress(), 0);

  await send.goTo('/guide');
  const bar = within(findBar());
  bar.getByText('Sending 4 invites.');
  bar.getByText('0 of 4 done');
  bar.getByText(/Now inviting Chen Fixture\./);
});

for (const path of ['/connections', '/history']) {
  test(`a paused send has one Resume and one Stop on ${path}`, async () => {
    const send = await openSend();
    await send.goTo(path);
    await send.emit('needs_attention', { reason: 'login', message: 'Sign in to LinkedIn, then click Resume.' });
    assert.equal(screen.getAllByRole('button', { name: 'Resume' }).length, 1);
    assert.equal(screen.getAllByRole('button', { name: 'Stop run' }).length, 1);
  });
}

test('on another page a paused run says why at the bottom, and can be resumed or stopped there', async () => {
  const send = await openSend();
  await send.settle(ASHA);
  await send.goTo('/guide');
  within(findBar()).getByText('1 of 3 done');
  assert.equal(within(findBar()).getByRole('link', { name: 'Open Activity' }).getAttribute('href'), '/activity');
  assert.ok(!screen.queryByRole('alert'), 'a run that goes on is not announced');
  const runningBar = findBar();

  await send.emit('needs_attention', { reason: 'login', message: 'Sign in to LinkedIn, then click Resume.' });
  const pause = screen.getByRole('alert', RUN);
  assert.ok(pause !== runningBar, 'an alert role added to an element that was there is often not read out');
  assert.match(pause.textContent, /^Sending is paused\. Sign in to LinkedIn, then click Resume\./);
  await click('Resume', within(pause));
  assert.ok(send.requests.includes(`POST ${RESUME}`));
  await click('Stop run', within(pause));
  assert.ok(send.requests.includes(`POST ${STOP}`));

  await send.emit('resumed', {});
  assert.ok(!screen.queryByRole('alert'));
  within(findBar()).getByRole('button', { name: 'Stop run' });
});

test('past runs say who or what stopped them', async () => {
  const stopped = { status: 'aborted', startedAt: '2026-12-03T10:00:00.000Z', targetCount: 4, sentCount: 1 };
  const items = [
    { ...stopped, _id: 'r1', abortReason: 'Stopped by user' },
    { ...stopped, _id: 'r2', abortReason: 'The browser was closed' },
    { ...stopped, _id: 'r3' },
    { ...stopped, _id: 'r4', abortReason: 'Stopped because the result for Asha Fixture could not be saved' },
  ];
  await openApp('/activity', { routes: { 'GET /api/runs': { items } } });
  screen.getByText('Stopped by you');
  screen.getByText('Stopped: The browser was closed');
  screen.getByText('Stopped');
  screen.getByText('Stopped because the result for Asha Fixture could not be saved');
});

test('while a sync runs the page says so and leads to Connections', async () => {
  const app = await openApp('/activity', { routes: activeJob('sync') });
  await app.emit('sync_progress', { stage: 'invitations', read: 40, settled: 3, total: 8 });
  heading('Checking your invites');
  screen.getByText('3 of 8 people checked');
  screen.getByText('Reading page 1 of 2: Sent invitations, 40 rows read on this page.');
  assert.equal(screen.getByRole('link', { name: 'Open Connections' }).getAttribute('href'), '/connections');
  panel().getByRole('button', { name: 'Stop sync' });
  assert.equal(progress(), 38);
  assert.ok(!screen.queryByText(/nothing is running/i));
  assert.equal(status(), 'Sync is running.');
});

test('with nothing running the page says what to do next', async () => {
  await openApp('/activity');
  heading('Nothing is running');
  assert.equal(screen.getByRole('link', { name: 'Find people' }).getAttribute('href'), '/search');
});

test('people waiting in Review can always be reached', async () => {
  await openApp('/activity', { session: { [QUEUE_KEY]: queueOf([ASHA, BRAM]) } });
  screen.getByText('2 people are waiting in Review.');
  assert.equal(screen.getByRole('link', { name: 'Continue review' }).getAttribute('href'), '/review');
  assert.ok(!screen.queryByRole('link', { name: 'Find people' }));
});
