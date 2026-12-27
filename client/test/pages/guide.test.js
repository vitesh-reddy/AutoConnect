import test from 'node:test';
import assert from 'node:assert/strict';
import { openApp } from '../../test-helpers/app.js';
import { flatText } from '../../test-helpers/page.js';
import { screen, within } from '@testing-library/react';

const target = (link) => link.getAttribute('href');
const main = () => within(screen.getByRole('main'));
const section = (name) => within(screen.getByRole('region', { name }));

test('every contents link leads to the section that it names', async () => {
  await openApp('/guide');
  const links = within(screen.getByRole('navigation', { name: 'On this page' })).getAllByRole('link');
  const headings = main().getAllByRole('heading', { level: 2 });

  for (const link of links) {
    const place = document.getElementById(target(link).replace(/^#/, ''));
    assert.ok(place, `"${flatText(link)}" points to ${target(link)}, which is not on the page`);
    const [first] = within(place).getAllByRole('heading');
    assert.ok(headings.includes(first), `"${flatText(link)}" does not lead to a section with a heading`);
    assert.equal(flatText(first), flatText(link));
  }
  const listed = links.map(flatText);
  assert.deepEqual(
    headings.map(flatText).filter((title) => !listed.includes(title)),
    [],
    'every section is listed in the contents'
  );
});

test('the text links to the pages that it explains', async () => {
  await openApp('/guide');
  const links = main().getAllByRole('link');

  for (const [name, path] of [
    ['Search', '/search'],
    ['Review', '/review'],
    ['Activity', '/activity'],
    ['History', '/history'],
    ['Connections', '/connections'],
  ]) {
    const named = links.filter((link) => flatText(link) === name);
    assert.ok(named.length > 0, `there is no link to ${name}`);
    for (const link of named) assert.equal(target(link), path);
  }
});

test('the Guide says that a sync changes nothing on LinkedIn, and that it still carries a risk', async () => {
  await openApp('/guide');
  section('See who accepted').getByText(/Sync now reads .* It never sends, accepts or withdraws anything\./);
  section('Keep your account safe').getByText(
    /LinkedIn's terms do not allow automation .* sending invites, searching and syncing .* always some risk to your account/
  );
});

test('the Guide is about using the app, not about setting it up', async () => {
  await openApp('/guide');
  const text = flatText(screen.getByRole('main'));
  for (const word of [/\bnpm\b/i, /\.env\b/i, /\bNode(\.?js)?\b/i, /\bAtlas\b/i, /\bMongoDB\b/i])
    assert.doesNotMatch(text, word);
});

test('every option that the Guide explains has the same name on Search', async () => {
  const app = await openApp('/guide');
  const explained = section('Find people').getAllByRole('term').map(flatText);
  assert.deepEqual(explained, ['And, Or', 'People to find', 'Wait between invites', 'Daily invite limit']);

  await app.goTo('/search');
  const search = main();
  const [andOr, ...settings] = explained;
  for (const name of andOr.split(', ')) assert.equal(search.getAllByRole('button', { name }).length, 2, name);
  for (const name of settings) {
    const found = [...search.queryAllByRole('spinbutton', { name }), ...search.queryAllByRole('group', { name })];
    assert.equal(found.length, 1, `Search has no option called "${name}"`);
  }
  search.getByRole('button', { name: 'Find people' }); // The Guide says to press it.
});
