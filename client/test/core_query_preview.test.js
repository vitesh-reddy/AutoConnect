import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQueryPreview } from '../src/utils/queryPreview.js';

const base = { company: '', companyLocationOp: 'AND', location: '', locationRoleOp: 'AND', role: '' };
const preview = (fields) => buildQueryPreview({ ...base, ...fields });

// Expected strings are what server/automation/search.js `buildSearchQuery` returns for the same input.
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
    [{}, ''],
  ];
  for (const [fields, expected] of cases) assert.equal(preview(fields).previewText, expected);
});

test('LinkedIn filters are announced only when every active switch is AND', () => {
  const known = { company: 'google', location: 'Bangalore', role: 'Engineer' };
  assert.equal(preview(known).nativeFilters.length, 2);
  assert.equal(preview({ ...known, locationRoleOp: 'OR' }).nativeFilters.length, 0);
  assert.equal(preview({ company: 'google', locationRoleOp: 'OR' }).nativeFilters.length, 1);
});

test('the plain sentence reads the same as the query', () => {
  assert.equal(
    preview({ company: 'Acme', role: 'Engineer', companyLocationOp: 'OR' }).plainSummary,
    'Find people at Acme or with role Engineer.'
  );
});
