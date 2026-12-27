import test from 'node:test';
import assert from 'node:assert/strict';
import { assertFocus, openApp } from '../test-helpers/app.js';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

const person = (id, name, status) => ({
  _id: id,
  name,
  status,
  profileUrl: `https://www.linkedin.com/in/${id}/`,
  updatedAt: '2026-12-03T10:00:00.000Z',
});

async function openHistory(path, { routes = {}, statuses = ['later', 'later', 'failed'] } = {}) {
  let db = ['Asha Verma', 'Ben Okafor', 'Chitra Nair'].map((name, i) => person(`p${i + 1}`, name, statuses[i]));
  return openApp(path, {
    routes: {
      'GET /api/profiles': (params) => {
        const status = params.get('status') || 'all';
        const limit = Number(params.get('limit'));
        const page = Number(params.get('page'));
        const found = db.filter((row) => status === 'all' || row.status === status);
        return {
          items: found.slice((page - 1) * limit, page * limit),
          total: found.length,
          page,
          totalPages: Math.max(1, Math.ceil(found.length / limit)),
          counts: { all: db.length },
        };
      },
      'POST /api/profiles/bulk-update': (_, { ids, status }) => {
        db = db.map((row) => (ids.includes(row._id) ? { ...row, status } : row));
        return { updatedCount: ids.length };
      },
      'POST /api/profiles/bulk-delete': (_, { ids }) => {
        db = db.filter((row) => !ids.includes(row._id));
        return { deletedCount: ids.length };
      },
      ...routes,
    },
  });
}

const button = (name) => screen.getByRole('button', { name });
const press = (element) =>
  act(async () => {
    element.focus();
    fireEvent.click(element);
  });
const rowOf = (name) => [...document.querySelectorAll('li')].find((row) => row.textContent.includes(name));
const inRow = (name, label) => within(rowOf(name)).getByRole('button', { name: label });
const nameLink = (name) => screen.getByRole('link', { name });
const title = () => screen.getByRole('heading', { level: 1 });

test('asking to remove someone moves the keyboard to Cancel, and Cancel moves it back', async () => {
  await openHistory('/history');
  await press(inRow('Ben Okafor', 'Remove'));
  assert.ok(within(rowOf('Ben Okafor')).getByRole('group', { name: 'Remove from History?' }));
  assertFocus(inRow('Ben Okafor', 'Cancel'), 'Cancel');
  await press(inRow('Ben Okafor', 'Cancel'));
  assertFocus(inRow('Ben Okafor', 'Remove'), 'the Remove button that came back');
});

test('Escape answers the question about removing someone like Cancel does', async () => {
  await openHistory('/history');
  await press(inRow('Ben Okafor', 'Remove'));
  await act(async () => fireEvent.keyDown(document.activeElement, { key: 'Escape' }));
  assertFocus(inRow('Ben Okafor', 'Remove'), 'the Remove button that came back');
});

test('when a row leaves the list, the keyboard goes to the row that took its place', async () => {
  await openHistory('/history');
  await press(inRow('Asha Verma', 'Remove'));
  await press(inRow('Asha Verma', 'Remove'));
  await waitFor(() => assert.equal(rowOf('Asha Verma'), undefined));
  assertFocus(nameLink('Ben Okafor'), 'the next person');
});

test('when the last row leaves the list, the keyboard goes to the heading', async () => {
  await openHistory('/history?status=failed');
  await press(inRow('Chitra Nair', 'Skip'));
  await waitFor(() => assert.equal(rowOf('Chitra Nair'), undefined));
  assertFocus(title(), 'the heading');
});

test('buttons that remove themselves hand the keyboard to the heading', async () => {
  await openHistory('/history?status=later');
  await press(screen.getByRole('checkbox', { name: 'Select Asha Verma' }));
  await press(button('Clear selection'));
  assertFocus(title(), 'the heading after Clear selection');

  await act(async () => fireEvent.change(screen.getByRole('combobox', { name: 'Date' }), { target: { value: '7d' } }));
  await press(button('Clear filters'));
  await waitFor(() => assert.ok(!screen.queryByRole('button', { name: 'Clear filters' })));
  assertFocus(title(), 'the heading after Clear filters');

  await press(screen.getByRole('checkbox', { name: 'Select Asha Verma' }));
  await press(button('Skip 1'));
  await press(button('Skip 1 person'));
  await waitFor(() => assert.ok(!screen.queryByText('1 selected')));
  assertFocus(title(), 'the heading after a bulk action');
});

test('Try again keeps the keyboard on the page, whether it works or not', async () => {
  let isDown = true;
  const answer = { items: [person('p1', 'Asha Verma', 'later')], total: 1, page: 1, totalPages: 1, counts: { all: 1 } };
  await openHistory('/history', {
    routes: {
      'GET /api/profiles': () => {
        if (isDown) throw new Error('The database is away.');
        return answer;
      },
    },
  });
  assert.match(screen.getByRole('alert').textContent, /This list could not be loaded\. The database is away\./);
  await press(button('Try again'));
  assertFocus(title(), 'the heading after it failed again');
  isDown = false;
  await press(button('Try again'));
  await waitFor(() => assert.ok(rowOf('Asha Verma')));
  assertFocus(title(), 'the heading of the list');
});

test('only one button that sends is on offer, for the selection or for the whole list', async () => {
  await openHistory('/history?status=later');
  const sendButtons = () =>
    screen
      .getAllByRole('button', { name: /^(Send|Retry) / })
      .filter((el) => !el.closest('li')) // Every row has one of its own.
      .map((el) => el.textContent);
  assert.deepEqual(sendButtons(), ['Send all 2 invites']);
  await press(screen.getByRole('checkbox', { name: 'Select this page' }));
  assert.deepEqual(sendButtons(), ['Send 2 invites']);
});

test('selecting a whole page says how to reach the other pages', async () => {
  const items = Array.from({ length: 25 }, (_, i) => person(`q${i}`, `Person ${i}`, 'later'));
  await openHistory('/history?status=later', {
    routes: { 'GET /api/profiles': { items, total: 60, page: 1, totalPages: 3, counts: { all: 60 } } },
  });
  const hint = /one page of 60.*clear the selection and use “Send all 60 invites”/;
  assert.ok(!screen.queryByText(hint));
  await press(screen.getByRole('checkbox', { name: 'Select this page' }));
  assert.ok(screen.getByText(hint));
  await press(button('Clear selection'));
  assert.ok(button('Send all 60 invites'), 'the button that the hint names');
});

test('an empty History says what will be here and leads to Search', async () => {
  await openHistory('/history', {
    routes: { 'GET /api/profiles': { items: [], total: 0, page: 1, totalPages: 1, counts: { all: 0 } } },
  });
  assert.ok(screen.getByText('Everyone you invite, save for later or skip is listed here.'));
  assert.equal(screen.getByRole('link', { name: 'Find people' }).getAttribute('href'), '/search');
});
