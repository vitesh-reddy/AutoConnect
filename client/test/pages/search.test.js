import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFocus, NO_ANSWER, openApp } from '../../test-helpers/app.js';
import { click } from '../../test-helpers/page.js';
import { person, stagedReview } from '../../test-helpers/people.js';
import { act, fireEvent, screen, within } from '@testing-library/react';

const field = (label) => screen.getByRole('textbox', { name: label });
const setting = (label) => screen.getByRole('spinbutton', { name: label });
const type = (input, value) => fireEvent.change(input, { target: { value } });
const findButton = () => screen.getByRole('button', { name: 'Find people' });
/** What the page says when people from an earlier search are still in Review. */
const waiting = () => screen.queryByRole('region', { name: 'People waiting in Review' });
const pressed = (group) =>
  within(screen.getByRole('group', { name: group })).getByRole('button', { pressed: true }).textContent;

const run = (searchParams, extra) => ({
  jobId: `job_${searchParams.company || searchParams.role}`,
  searchParams,
  ...extra,
});
const PAST_RUNS = [
  run(
    { company: 'Acme', companyLocationOp: 'OR', location: 'Pune', locationRoleOp: 'AND', role: 'Designer' },
    { fetchedCount: 24, sentCount: 12, startedAt: '2026-12-03T10:00:00.000Z' }
  ),
  run({ company: 'Globex' }, { fetchedCount: 40, sentCount: 0, startedAt: '2026-11-21T10:00:00.000Z' }),
];

const STAGED = stagedReview(
  { freshProfiles: [person('Asha Fixture'), person('Bram Fixture')] },
  {
    activeQuery: {
      company: 'Acme',
      location: '',
      role: '',
      companyLocationOp: 'AND',
      locationRoleOp: 'AND',
      maxFetch: 50,
    },
  }
);

/** A fake server that accepts a new run and keeps what it was asked for. */
function fetchRecorder() {
  const searches = [];
  return {
    searches,
    routes: {
      'POST /api/automation/fetch': (_query, body) => {
        searches.push(body);
        return { jobId: 'job_fixture_fetch' };
      },
    },
  };
}

test('a recent search fills in the whole form again, and is what gets searched', async () => {
  const { searches, routes } = fetchRecorder();
  await openApp('/search', { routes: { ...routes, 'GET /api/runs': { items: PAST_RUNS } } });
  screen.getByText('24 found, 12 sent, 03 Dec 2026');
  type(field('Company'), 'Something else');

  await click(/^Use again: People at Acme/);
  assert.equal(field('Company').value, 'Acme');
  assert.equal(field('Location').value, 'Pune');
  assert.equal(field('Role').value, 'Designer');
  assert.equal(pressed('Between company and location'), 'Or');
  assert.equal(pressed('Between location and role'), 'And');

  await click('Find people');
  assert.equal(searches.length, 1);
  const { company, companyLocationOp, location, locationRoleOp, role, maxFetch } = searches[0];
  assert.deepEqual(
    { company, companyLocationOp, location, locationRoleOp, role, maxFetch },
    { ...PAST_RUNS[0].searchParams, maxFetch: 50 }
  );
  assert.equal(window.location.pathname, '/activity');
});

test('a recent search with one field empties the others', async () => {
  await openApp('/search', { routes: { 'GET /api/runs': { items: PAST_RUNS } } });
  type(field('Location'), 'Pune');
  type(field('Role'), 'Designer');
  await click(/^Use again: People at Globex/);
  assert.equal(field('Company').value, 'Globex');
  assert.equal(field('Location').value, '');
  assert.equal(field('Role').value, '');
});

test('the page shows the search in words and as the exact query', async () => {
  await openApp('/search');
  type(field('Company'), 'Google');
  type(field('Location'), 'Hyderabad');
  screen.getByText('Find people at Google and in Hyderabad.');
  screen.getByText(
    /^LinkedIn will search for "Google" AND "Hyderabad", with its own company filter set to Google and location filter set to Hyderabad\.$/
  );
});

test('commas in location and role search for any of them, and too many are refused before the search', async () => {
  const { searches, routes } = fetchRecorder();
  await openApp('/search', { routes });
  const hint = screen.getByText(/^For more than one location or role, use commas: Pune, Mumbai\. .* "Pune, India"\.$/);
  for (const name of ['Location', 'Role']) assert.equal(field(name).getAttribute('aria-describedby'), hint.id);
  type(field('Location'), 'Chennai, Hyderabad');
  type(field('Role'), 'One, Two, Three, Four, Five, Six');
  await click('Find people');
  assert.equal(screen.getByRole('alert').textContent, 'Use up to 5 locations and 5 roles in one search.');
  assert.equal(searches.length, 0);

  type(field('Role'), 'Designer, Writer');
  screen.getByText('Find people in Chennai or Hyderabad, and working as Designer or Writer.');
  screen.getByText(/, with its own location filter set to Chennai or Hyderabad\.$/);
  await click('Find people');
  const [{ location, role, queryPreview }] = searches;
  assert.deepEqual([location, role], ['Chennai, Hyderabad', 'Designer, Writer']);
  assert.equal(queryPreview, '("Chennai" OR "Hyderabad") AND ("Designer" OR "Writer")');
});

test('And and Or are two buttons with the chosen one pressed, and what is pressed is what is searched', async () => {
  const { searches, routes } = fetchRecorder();
  await openApp('/search', { routes });
  type(field('Company'), 'Acme');
  type(field('Location'), 'Pune');
  type(field('Role'), 'Designer');
  const groups = ['Between company and location', 'Between location and role'];
  for (const name of groups) {
    const names = within(screen.getByRole('group', { name }))
      .getAllByRole('button')
      .map((button) => button.textContent);
    assert.deepEqual(names, ['And', 'Or']);
    assert.equal(pressed(name), 'And');
  }

  const [first, second] = groups.map((name) => within(screen.getByRole('group', { name })));
  await click('Or', first);
  assert.deepEqual(groups.map(pressed), ['Or', 'And'], 'only the pair that was pressed changes');
  screen.getByText('Find people at Acme or in Pune and working as Designer.');
  await click('Or', second);
  await click('And', first);
  await click('And', first); // Pressing the chosen one again keeps it.
  assert.deepEqual(groups.map(pressed), ['And', 'Or']);
  screen.getByText('Find people at Acme and in Pune or working as Designer.');

  await click('Find people');
  const [{ companyLocationOp, locationRoleOp, queryPreview }] = searches;
  assert.deepEqual([companyLocationOp, locationRoleOp], ['AND', 'OR']);
  assert.equal(queryPreview, '("Acme" AND "Pune") OR "Designer"');
});

test('with no location, the first And / Or joins company and role, and the second one is off', async () => {
  const { searches, routes } = fetchRecorder();
  await openApp('/search', { routes });
  type(field('Company'), 'Acme');
  type(field('Location'), ' , '); // A comma alone is no location.
  type(field('Role'), 'Designer');
  const [first, second] = ['Between company and location', 'Between location and role'].map((name) =>
    within(screen.getByRole('group', { name })).getAllByRole('button')
  );
  assert.deepEqual(
    [...first, ...second].map((button) => button.disabled),
    [false, false, true, true]
  );
  screen.getByText(/With no location, the first And \/ Or joins company and role\./);
  await act(async () => fireEvent.click(first[1]));
  await click('Find people');
  assert.equal(searches[0].queryPreview, '"Acme" OR "Designer"');
});

const health = (extra) => ({ 'GET /api/health': { db: 'connected', browserReady: true, activeJob: null, ...extra } });
const BLOCKED = [
  ['nothing is filled in', {}, '', 'Fill in a company, a location or a role first.'],
  [
    'the database is not connected',
    health({ db: 'disconnected' }),
    'Acme',
    'The database is not connected. You can search when it is.',
  ],
  [
    'the browser is missing',
    health({ browserReady: false }),
    'Acme',
    'The browser for LinkedIn is not installed. The bar below says how to install it.',
  ],
  [
    'a run is active',
    health({ activeJob: { jobId: 'job_fixture_sync', type: 'sync' } }),
    'Acme',
    'A run is active. You can search when it ends.',
  ],
];
for (const [situation, routes, company, reason] of BLOCKED) {
  test(`when ${situation}, the page says why it cannot search`, async () => {
    const recorder = fetchRecorder();
    await openApp('/search', { routes: { ...recorder.routes, ...routes } });
    type(field('Company'), company);
    screen.getByText(reason, { exact: false });
    assert.equal(findButton().disabled, true);
    // Enter in a field does not go through the button.
    await act(async () => fireEvent.submit(field('Company')));
    assert.equal(recorder.searches.length, 0);
  });
}

test('when the browser is missing, the bar that Search points to says how to install it', async () => {
  await openApp('/search', { routes: health({ browserReady: false }) });
  assert.match(screen.getByRole('alert').textContent, /browser for LinkedIn is not installed.*npm run ensure:browser/);
});

test('changed settings can be saved as the default, and the page says so', async () => {
  const saved = [];
  await openApp('/search', {
    routes: {
      'PUT /api/settings': (_query, body) => {
        saved.push(body);
        return body;
      },
    },
  });
  assert.ok(!screen.queryByRole('button', { name: 'Save as default' }), 'nothing has changed yet');
  await click('100', within(screen.getByRole('group', { name: 'Quick choices for people to find' })));
  type(setting('Longest wait, in seconds'), '90');
  type(setting('Daily invite limit'), '70');
  await click('Save as default');

  assert.deepEqual(saved, [{ defaultMaxFetch: 100, minDelaySec: 20, maxDelaySec: 90, dailySoftLimit: 70 }]);
  assert.equal(screen.getByRole('status').textContent, 'Saved as default.');
  assertFocus(screen.getByRole('status'), 'the notice, because the pressed button is gone');
  assert.ok(!screen.queryByRole('button', { name: 'Save as default' }));
  assert.equal(setting('People to find').value, '100');
});

test('settings that make no sense are not saved, and Undo changes brings the default back', async () => {
  const app = await openApp('/search');
  type(setting('Longest wait, in seconds'), '5');
  await click('Save as default');
  assert.match(screen.getByRole('alert').textContent, /^Wait between invites: the second number must be/);
  assert.deepEqual(
    app.requests.filter((request) => request.startsWith('PUT')),
    []
  );

  await click('Undo changes');
  assert.equal(setting('Longest wait, in seconds').value, '40');
  assert.ok(!screen.queryByRole('alert'));
});

test('an impossible wait is reported when the focus leaves the numbers, and no longer once it is fixed', async () => {
  const app = await openApp('/search');
  const focus = (element) => act(async () => element.focus());
  const reported = () => screen.queryByRole('alert')?.textContent ?? '';
  const [shortest, longest] = [setting('Shortest wait, in seconds'), setting('Longest wait, in seconds')];

  await focus(shortest);
  type(shortest, '60'); // More than the longest wait, until that one is changed too.
  await focus(longest);
  assert.equal(reported(), '', 'it complains before the second number could be typed');
  await focus(field('Company'));
  assert.match(reported(), /^Wait between invites: the second number must be .*from the first number up to 300\.$/);

  await focus(longest);
  type(longest, '90');
  await focus(field('Company'));
  assert.equal(reported(), '');
  assert.deepEqual(
    app.requests.filter((request) => request.startsWith('PUT')),
    [],
    'leaving the numbers saves nothing'
  );
});

test('a new search asks before it replaces the people who are waiting in Review', async () => {
  const { searches, routes } = fetchRecorder();
  await openApp('/search', { session: STAGED, routes });
  assert.match(waiting().textContent, /^2 people are waiting in Review\./);

  await click('Find people');
  const dialog = () => within(screen.getByRole('dialog', { name: 'Find people and empty Review?' }));
  dialog().getByText(/^2 people will leave Review/);
  assert.equal(searches.length, 0, 'it asked, but searched anyway');

  await click('Cancel', dialog());
  assert.ok(!screen.queryByRole('dialog'));
  assert.equal(searches.length, 0, 'cancelling started a search');
  assert.match(waiting().textContent, /^2 people are waiting in Review\./);

  await click('Find people');
  await click('Find people', dialog());
  assert.equal(searches.length, 1);
  assert.equal(searches[0].company, 'Acme');
  assert.equal(window.location.pathname, '/activity');
});

test('discarding the people in Review asks first, then leaves the search as it was', async () => {
  await openApp('/search', { session: STAGED });
  await click('Discard list');
  await click('Discard list', within(screen.getByRole('dialog', { name: 'Discard this list?' })));
  assert.ok(!waiting());
  assert.equal(field('Company').value, 'Acme');
  assertFocus(field('Company'), 'the first field, because the pressed button is gone');
});

test('a search that cannot start says why, keeps the focus on the button, and starts only once', async () => {
  let refuse;
  let starts = 0;
  const waiting = new Promise((_resolve, reject) => (refuse = reject));
  await openApp('/search', {
    routes: {
      'POST /api/automation/fetch': () => {
        starts += 1;
        return waiting;
      },
    },
  });
  type(field('Company'), 'Acme');
  const button = findButton();
  button.focus();
  await act(async () => fireEvent.click(button));
  assert.equal(button.textContent, 'Opening the browser…');
  assert.equal(button.disabled, false); // A browser takes the focus away from a button that gets disabled.
  await act(async () => fireEvent.click(button));
  assert.equal(starts, 1);
  assert.equal(button.textContent, 'Opening the browser…');

  await act(async () => refuse(new Error('Another run is active.')));
  assert.match(screen.getByRole('alert').textContent, /Another run is active\./);
  assertFocus(findButton(), 'Find people');
  assert.equal(window.location.pathname, '/search');
});

test('when the app itself is not running, the page says that and not a technical error', async () => {
  const noAnswer = () => {
    throw NO_ANSWER;
  };
  await openApp('/search', { routes: { 'POST /api/automation/fetch': noAnswer } });
  type(field('Company'), 'Acme');
  await act(async () => fireEvent.click(findButton()));
  assert.match(screen.getByRole('alert').textContent, /The app did not answer\. Check that it is running/);
});
