import '../../test-helpers/testEnv.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyInviteModal } from '../../automation/connect/inviteDialog.js';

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

test('classifyInviteModal covers unknown fallback', () => {
  assert.deepEqual(
    classifyInviteModal({ hasSendWithoutNote: false, hasSend: false, hasEmailInput: false, bodyText: 'weird dialog' }),
    { action: 'unknown', errorReason: 'Send without a note button unavailable' }
  );
});
