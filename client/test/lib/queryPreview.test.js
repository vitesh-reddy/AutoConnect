import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQueryPreview, tooManyValuesError } from '../../src/lib/queryPreview.js';

const base = { company: '', companyLocationOp: 'AND', location: '', locationRoleOp: 'AND', role: '' };
const preview = (fields) => buildQueryPreview({ ...base, ...fields });

/** The previews are what `buildSearchQuery` on the server returns for the same input. */
test('the preview matches the query the server builds', () => {
  const all = { company: 'Google', location: 'Pune', role: 'Engineer' };
  const cases = [
    [{ company: ' Acme ' }, '"Acme"'],
    [{ role: 'Say "hi"' }, '"Say hi"'],
    [all, '"Google" AND "Pune" AND "Engineer"'],
    [{ ...all, companyLocationOp: 'OR', locationRoleOp: 'OR' }, '"Google" OR "Pune" OR "Engineer"'],
    [{ ...all, companyLocationOp: 'OR' }, '("Google" OR "Pune") AND "Engineer"'],
    [{ ...all, locationRoleOp: 'OR' }, '("Google" AND "Pune") OR "Engineer"'],
    [{ company: 'Acme', role: 'Engineer', companyLocationOp: 'OR' }, '"Acme" OR "Engineer"'],
    [{ location: 'Pune', role: 'Engineer', locationRoleOp: 'OR' }, '"Pune" OR "Engineer"'],
    [
      { ...all, location: 'Pune, Mumbai', role: 'Engineer, Designer' },
      '"Google" AND ("Pune" OR "Mumbai") AND ("Engineer" OR "Designer")',
    ],
    [{ ...all, location: 'Pune, Mumbai', locationRoleOp: 'OR' }, '("Google" AND ("Pune" OR "Mumbai")) OR "Engineer"'],
    [{ company: 'Acme, Inc.' }, '"Acme, Inc."'],
    [{ role: ' Engineer ,, Designer , engineer' }, '"Engineer" OR "Designer"'],
    [{ role: '"Manager, Payments", “Lead, Growth”' }, '"Manager, Payments" OR "Lead, Growth"'],
    [{ role: '5" pipe fitter' }, '"5 pipe fitter"'],
    [{ company: '“Acme”' }, '"Acme"'],
    [{ location: ' , ' }, ''],
    [{}, ''],
  ];
  for (const [fields, expected] of cases) assert.equal(preview(fields).previewText, expected);
});

test('LinkedIn filters are announced only when every active switch is AND', () => {
  const known = { company: 'google', location: 'Bangalore', role: 'Engineer' };
  assert.equal(preview(known).nativeFilters.length, 2);
  assert.equal(preview({ ...known, locationRoleOp: 'OR' }).nativeFilters.length, 0);
  assert.equal(preview({ company: 'google', locationRoleOp: 'OR' }).nativeFilters.length, 1);
  assert.deepEqual(preview({ location: 'Chennai, Hyderabad' }).nativeFilters, [
    'Location filter: Chennai or Hyderabad',
  ]);
  assert.deepEqual(preview({ location: 'Chennai, Pune' }).nativeFilters, [], 'one unknown place turns all into words');
});

test('the plain sentence and the heading say what the query says', () => {
  const either = preview({ company: 'Acme', role: 'Engineer', companyLocationOp: 'OR' });
  assert.equal(either.plainSummary, 'Find people at Acme or working as Engineer.');
  assert.equal(either.title, 'People at Acme or working as Engineer');

  const both = preview({ company: 'Acme', location: 'Pune' });
  assert.equal(both.plainSummary, 'Find people at Acme and in Pune.');
  assert.equal(both.title, 'People at Acme in Pune');
});

test('several values are joined with "or", and commas keep them apart from the other fields', () => {
  const several = preview({ company: 'Google', location: 'Pune, Mumbai, Chennai', role: 'Engineer, Designer' });
  assert.equal(
    several.plainSummary,
    'Find people at Google, and in Pune, Mumbai or Chennai, and working as Engineer or Designer.'
  );
  assert.equal(several.title, 'People at Google in Pune, Mumbai or Chennai working as Engineer or Designer');

  const named = preview({ role: 'Engineer, "Manager, Payments", Designer' });
  assert.equal(named.title, 'People working as Engineer, "Manager, Payments" or Designer');
  assert.equal(preview({ role: '"Manager, Payments"' }).title, 'People working as Manager, Payments');
  assert.equal(preview({ role: 'Engineer, Designer' }).plainSummary, 'Find people working as Engineer or Designer.');
});

test('one search takes up to five locations and five roles', () => {
  const five = 'a, b, c, d, e';
  assert.equal(tooManyValuesError({ ...base, location: five, role: five }), '');
  assert.match(tooManyValuesError({ ...base, location: `${five}, f` }), /5 locations and 5 roles/);
  assert.match(tooManyValuesError({ ...base, role: `${five}, f` }), /5 locations and 5 roles/);
});

test('a search saved without its switches still has a heading', () => {
  assert.equal(buildQueryPreview({ company: 'Acme', role: 'Engineer' }).title, 'People at Acme working as Engineer');
});
