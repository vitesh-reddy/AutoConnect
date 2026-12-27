import '../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCompanyFromCard } from '../automation/search/searchCards.js';
import { buildSearchQuery } from '../automation/search/searchQuery.js';
import { classifyInviteModal } from '../automation/connect/inviteDialog.js';
import { interruptibleDelay } from '../automation/delay.js';
import { JobManager } from '../services/jobManager.js';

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

test('classifyInviteModal handles blank sends, email prompts, pending, and weekly limits', () => {
  assert.deepEqual(
    classifyInviteModal({ hasSendWithoutNote: true, hasSend: false, hasEmailInput: false, bodyText: '' }),
    { action: 'send_without_note' }
  );
  assert.deepEqual(
    classifyInviteModal({ hasSendWithoutNote: false, hasSend: true, hasEmailInput: false, bodyText: '' }),
    { action: 'send' }
  );
  assert.equal(
    classifyInviteModal({ hasSendWithoutNote: false, hasSend: false, hasEmailInput: true, bodyText: '' }).action,
    'email_required'
  );
  assert.equal(
    classifyInviteModal({
      hasSendWithoutNote: false,
      hasSend: false,
      hasEmailInput: false,
      bodyText: 'How do you know this person?',
    }).action,
    'email_required'
  );
  assert.equal(
    classifyInviteModal({
      hasSendWithoutNote: true,
      hasSend: false,
      hasEmailInput: false,
      bodyText: "You've reached the weekly invitation limit",
    }).action,
    'rate_limited'
  );
  assert.equal(
    classifyInviteModal({
      hasSendWithoutNote: false,
      hasSend: false,
      hasEmailInput: false,
      bodyText: 'Your invitation is pending',
    }).action,
    'already_pending'
  );
});

test('interruptibleDelay aborts immediately when signal fires', async () => {
  const controller = new AbortController();
  const ticks = [];
  const start = Date.now();
  setTimeout(() => controller.abort(), 50);

  await assert.rejects(() => interruptibleDelay(10, controller.signal, (rem) => ticks.push(rem)), {
    name: 'AbortError',
  });
  assert.ok(Date.now() - start < 1000);
  assert.equal(ticks[0], 10);
});

test('JobManager enforces 409 lock and resolves pause/resume and abort cleanly', async () => {
  const manager = new JobManager();
  let paused = false;
  let resumed = false;

  const { jobId } = manager.startJob({
    type: 'fetch',
    runner: async ({ requestManualAttention, emit }) => {
      emit('fetch_progress', { collected: 1, target: 1, page: 1 });
      paused = true;
      await requestManualAttention({ reason: 'login_required', message: 'Sign in' });
      resumed = true;
    },
  });

  assert.throws(
    () => manager.startJob({ type: 'send', runner: async () => {} }),
    (err) => err.status === 409 && err.code === 'JOB_CONFLICT'
  );

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(paused, true);
  assert.equal(manager.getActiveJobSummary().state, 'paused_for_attention');

  manager.resumeJob(jobId);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(resumed, true);
  assert.equal(manager.getActiveJobSummary(), null);

  // Abort while paused must never deadlock.
  const second = manager.startJob({
    type: 'send',
    runner: async ({ requestManualAttention }) => {
      await requestManualAttention({ reason: 'captcha_frame', message: 'Solve' });
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  manager.abortJob(second.jobId);
  await manager.abortActiveJob();
  assert.equal(manager.getActiveJobSummary(), null);
});
