import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCompanyFromCard } from '../../automation/search/searchCards.js';
import { buildSearchQuery } from '../../automation/search/searchQuery.js';

test('buildSearchQuery supports between-field AND/OR switches and native LinkedIn facets', () => {
  const andKnown = buildSearchQuery({
    company: 'Google',
    location: 'Hyderabad',
    role: 'Senior Android Developer',
    mode: 'AND',
  });
  assert.equal(andKnown.keywords, '"Senior Android Developer"');
  assert.deepEqual(andKnown.companyIds, ['1441']);
  assert.deepEqual(andKnown.geoUrns, ['102767464', '105556991', '90009650']);
  assert.ok(andKnown.url.includes('network=%5B%22S%22%2C%22O%22%5D'));
  assert.equal(andKnown.companyFacetBaseUrl, null);

  const andUnknown = buildSearchQuery({
    company: 'Microsoft',
    location: 'Seattle',
    role: 'Software Engineer',
    mode: 'AND',
  });
  assert.equal(andUnknown.keywords, '"Microsoft" AND "Seattle" AND "Software Engineer"');
  assert.deepEqual(andUnknown.companyIds, []);
  assert.deepEqual(andUnknown.geoUrns, []);
  assert.equal(andUnknown.unmappedAndCompany, 'Microsoft');
  assert.ok(andUnknown.companyFacetBaseUrl);
  assert.ok(!andUnknown.companyFacetBaseUrl.includes('Microsoft'));
  assert.ok(andUnknown.companyFacetBaseUrl.includes('network=%5B%22S%22%2C%22O%22%5D'));

  const orQuery = buildSearchQuery({
    company: 'Google',
    location: 'Hyderabad',
    role: 'Software Engineer',
    mode: 'OR',
  });
  assert.equal(orQuery.keywords, '"Google" OR "Hyderabad" OR "Software Engineer"');
  assert.deepEqual(orQuery.companyIds, []);
  assert.deepEqual(orQuery.geoUrns, []);

  // Mixed between-field switches (Company AND Location OR Role)
  const mixed = buildSearchQuery({
    company: 'Google',
    companyLocationOp: 'AND',
    location: 'Hyderabad',
    locationRoleOp: 'OR',
    role: 'Senior Android',
  });
  assert.equal(mixed.mode, 'CUSTOM');
  assert.deepEqual(mixed.companyIds, []); // disabled because cross-field OR exists
  assert.deepEqual(mixed.geoUrns, []);
  assert.equal(mixed.queryPreview, '("Google" AND "Hyderabad") OR "Senior Android"');
  assert.equal(mixed.keywords, mixed.queryPreview);

  // Company -> Role with Location blank uses companyLocationOp
  const skipMiddle = buildSearchQuery({
    company: 'Google',
    companyLocationOp: 'OR',
    role: 'Android',
  });
  assert.equal(skipMiddle.keywords, '"Google" OR "Android"');
  assert.equal(skipMiddle.mode, 'OR');
});

test('extractCompanyFromCard reads Current snippet and ignores Ex- headline segments', () => {
  assert.equal(
    extractCompanyFromCard('Senior Android Dev', 'Current: Android Developer at PW (PhysicsWallah)'),
    'PW (PhysicsWallah)'
  );
  assert.equal(extractCompanyFromCard('SDE-2 @ Chalo | Ex-Google', ''), 'Chalo');
  assert.equal(extractCompanyFromCard('Ex-Google | Staff Engineer', 'Past: Engineer at Google'), '');
});

test('search helpers cover aliases, quotes, between-field AND/OR, and card company extraction', () => {
  const geoAlias = buildSearchQuery({
    company: 'Google',
    location: 'Bangalore',
    role: 'SDE',
    mode: 'AND',
  });
  assert.deepEqual(geoAlias.geoUrns, ['100811329', '105214831']);
  assert.deepEqual(geoAlias.companyIds, ['1441']);
  assert.equal(geoAlias.keywords, '"SDE"');

  const quotedRole = buildSearchQuery({
    company: 'FooCorp',
    location: 'Austin',
    role: 'Staff "Eng"',
    mode: 'AND',
  });
  assert.equal(quotedRole.keywords, '"FooCorp" AND "Austin" AND "Staff Eng"');

  const singleOr = buildSearchQuery({ company: 'Stripe', mode: 'OR' });
  assert.equal(singleOr.keywords, '"Stripe"');

  assert.equal(extractCompanyFromCard('SWE', 'Past: Engineer at Meta'), '');
  assert.equal(extractCompanyFromCard('SWE', 'Summary: loves Google'), '');
  assert.equal(extractCompanyFromCard('Senior Dev at Acme Corp', ''), 'Acme Corp');
  assert.equal(extractCompanyFromCard('Ex-Meta | Lead @ Stripe', ''), 'Stripe');
});
