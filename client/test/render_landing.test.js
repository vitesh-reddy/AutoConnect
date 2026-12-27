import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from '../test-helpers/app.js';
import { act, fireEvent, screen, within } from '@testing-library/react';

const PAGES = {
  Search: '/search',
  Review: '/review',
  Activity: '/activity',
  Connections: '/connections',
  History: '/history',
  Guide: '/guide',
};
const title = () => screen.getByRole('heading', { level: 1 });
const flat = (element) => element.textContent.replace(/\s+/g, ' ').trim();
const click = (name, inside = screen) => act(async () => fireEvent.click(inside.getByRole('button', { name })));

const person = (name) => ({ name, profileUrl: `https://www.linkedin.com/in/${name.toLowerCase().replace(' ', '-')}` });
const staged = (reviewData) => ({
  autoconnect_staged_review_v1: {
    reviewData: { freshProfiles: [], previouslyLater: [], previouslySkipped: [], ...reviewData },
    activeQuery: { company: 'Acme', location: '', role: '', maxFetch: 50 },
    decisions: {},
    savedNotice: '',
  },
});
const running = (type) => ({
  'GET /api/health': {
    db: 'connected',
    browserReady: true,
    activeJob: { jobId: 'job_fixture', type, status: 'running' },
  },
});

test('the bare address shows the landing page, with a link to each of the six pages', async () => {
  await openApp('/');
  assert.equal(document.title, 'AutoConnect');
  assert.match(title().textContent, /You choose who to invite/);
  const links = within(screen.getByRole('navigation', { name: 'Main navigation' })).getAllByRole('link');
  assert.deepEqual(Object.fromEntries(links.map((link) => [flat(link), link.getAttribute('href')])), PAGES);
});

test('an unknown address leads to the landing page', async () => {
  await openApp('/no-such-page?from=somewhere');
  assert.equal(window.location.pathname, '/');
  assert.match(title().textContent, /You choose who to invite/);
});

test('each step on the landing page has a link to its page', async () => {
  await openApp('/');
  const steps = within(screen.getByRole('region', { name: 'From a search to a connection' })).getAllByRole('listitem');
  assert.ok(steps.length > 0);
  for (const step of steps) {
    const name = within(step).getByRole('heading').textContent;
    const link = within(step).getByRole('link', { name: `Open ${name}` });
    assert.equal(link.getAttribute('href'), PAGES[name]);
  }
});

const TWO_WAITING = staged({ freshProfiles: [person('Asha Fixture'), person('Bram Fixture')] });
for (const [situation, { session, routes }, label, path, why] of [
  ['nothing is waiting', {}, 'Find people', '/search', /^0 of 60 invites sent/],
  [
    'people are waiting in Review',
    { session: TWO_WAITING },
    'Continue review',
    '/review',
    /^2 people are waiting for your choice\./,
  ],
  [
    'Review holds only people from earlier searches',
    { session: staged({ previouslyLater: [person('Chen Fixture')] }) },
    'Continue review',
    '/review',
    /^Your last search is still open\./,
  ],
  ['a search is running', { routes: running('fetch') }, 'Open Activity', '/activity', /a run is going on/],
  ['invites are going out', { routes: running('send') }, 'Open Activity', '/activity', /a run is going on/],
  ['a sync is running', { routes: running('sync') }, 'Open Connections', '/connections', /a run is going on/],
  [
    'a run is going on and people are waiting',
    { session: TWO_WAITING, routes: running('send') },
    'Open Activity',
    '/activity',
    /a run is going on/,
  ],
]) {
  test(`when ${situation}, the main button is "${label}"`, async () => {
    await openApp('/', { session, routes });
    // The page starts with the main button, followed by a second one, and ends with the main button again.
    const [first, second, ...rest] = within(title().parentElement).getAllByRole('link');
    const last = within(screen.getByRole('heading', { name: 'Who do you want to meet next?' }).parentElement).getByRole(
      'link'
    );
    assert.equal(rest.length, 0);
    for (const button of [first, last]) assert.deepEqual([flat(button), button.getAttribute('href')], [label, path]);
    assert.notEqual(second.getAttribute('href'), path, 'both buttons lead to the same page');
    screen.getByText((_, element) => element.tagName === 'P' && why.test(flat(element)));
  });
}

const demo = () => within(screen.getByRole('region', { name: 'Try it here' }));
const choose = (name, choice) => click(choice, within(demo().getByRole('group', { name: `Choice for ${name}` })));
const outcomes = () =>
  demo()
    .getAllByRole('listitem')
    .map((row) => flat(row).match(/(Sent|Waiting|Later|Skipped)?$/)[0]);
/** The demo sends one invite per step. */
const passTime = (t, ms) => act(async () => t.mock.timers.tick(ms));

test('the demo counts the people set to Send in its button, and needs at least one', async () => {
  await openApp('/');
  demo().getByText('These four people are invented, and nothing is sent.');
  demo().getByRole('button', { name: 'Send 2 invites' });
  await choose('Kenji Mori', 'Send');
  demo().getByRole('button', { name: 'Send 3 invites' });
  await choose('Asha Menon', 'Skip');
  await choose('Tomas Berg', 'Later');
  demo().getByRole('button', { name: 'Send 1 invite' });

  await choose('Kenji Mori', 'Send'); // A second press takes the choice back.
  assert.equal(demo().getByRole('button', { name: 'Send 0 invites' }).disabled, true);
  assert.equal(demo().getByRole('status').textContent, 'Choose Send for at least one person.');
});

test('the demo plays a send without calling the server, and can be tried again', async (t) => {
  const app = await openApp('/');
  const requestsBefore = [...app.requests];
  const streams = [];
  globalThis.EventSource = function EventSource(url) {
    streams.push(url);
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const status = () => demo().getByRole('status').textContent;

  await choose('Kenji Mori', 'Skip');
  const button = demo().getByRole('button', { name: 'Send 2 invites' });
  button.focus();
  await click('Send 2 invites', demo());
  assert.equal(status(), 'Sending 1 of 2…');
  await click('Sending…', demo()); // A second press during the send changes nothing.
  assert.deepEqual(outcomes(), ['Waiting', 'Waiting', 'Later', 'Skipped']);
  assert.equal(demo().queryAllByRole('group').length, 0, 'the choices can still be changed during the send');
  await passTime(t, 900);
  assert.equal(status(), 'Sending 2 of 2…');
  assert.deepEqual(outcomes(), ['Sent', 'Waiting', 'Later', 'Skipped']);
  await passTime(t, 900);
  assert.equal(status(), '2 invites sent. The real app waits 20 to 40 seconds between two invites.');
  assert.deepEqual(outcomes(), ['Sent', 'Sent', 'Later', 'Skipped']);

  assert.equal(document.activeElement, button, 'the keyboard lost its place in the demo');

  await click('Try again', demo());
  assert.equal(document.activeElement, button);
  assert.equal(status(), '');
  const pressed = demo()
    .getAllByRole('group')
    .map((group) => within(group).queryByRole('button', { pressed: true })?.textContent);
  assert.deepEqual(pressed, ['Send', 'Send', 'Later', undefined], 'the choices are not back at the start');
  assert.equal(demo().getByRole('button', { name: 'Send 2 invites' }).disabled, false);
  await passTime(t, 5000);
  assert.deepEqual(app.requests, requestsBefore);
  assert.deepEqual(streams, []);
  assert.equal(window.location.pathname, '/');
});

test('on a small screen the landing page has the same Menu as the other pages', async () => {
  await openApp('/');
  await click('Menu', screen);
  const menu = within(screen.getByRole('dialog', { name: 'Menu' }));
  for (const name of ['Search', 'Review', 'Activity', 'Connections', 'History', 'Guide'])
    menu.getByRole('link', { name: new RegExp(`^${name}`) });
  menu.getByRole('button', { name: 'Use dark theme' });
});
