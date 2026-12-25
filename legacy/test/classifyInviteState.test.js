// Unit tests for classifyInviteState — the pure decision logic that decides what to do
// on the LinkedIn invite page. Run with: node legacy/test/classifyInviteState.test.js
const assert = require('assert');
const { classifyInviteState } = require('../script');

let passed = 0;
function check(name, actual, expected) {
  assert.deepStrictEqual(actual, expected, `${name}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  console.log(`✓ ${name}`);
  passed++;
}

// Happy paths
check('enabled "Send without a note" -> send_without_note',
  classifyInviteState({ enabledSendWithoutNote: true, enabledSend: false, disabledSendPresent: false, bodyText: '' }),
  { decision: 'send_without_note' });

check('only enabled "Send" -> send',
  classifyInviteState({ enabledSendWithoutNote: false, enabledSend: true, disabledSendPresent: false, bodyText: '' }),
  { decision: 'send' });

// THE BUG: button present but disabled must SKIP, never attempt a click.
check('disabled send button -> skip (verification required)',
  classifyInviteState({ enabledSendWithoutNote: false, enabledSend: false, disabledSendPresent: true, bodyText: 'To verify this member knows you, please enter their email.' }),
  { decision: 'skip', status: 'Send Disabled (Verification Required)' });

// Limit text takes priority over a disabled button.
check('limit text -> stop (Limit Reached)',
  classifyInviteState({ enabledSendWithoutNote: false, enabledSend: false, disabledSendPresent: true, bodyText: "You've reached the weekly invitation limit" }),
  { decision: 'stop', status: 'Limit Reached' });

check('pending text -> skip (Already Pending)',
  classifyInviteState({ enabledSendWithoutNote: false, enabledSend: false, disabledSendPresent: false, bodyText: 'Your invitation is pending' }),
  { decision: 'skip', status: 'Already Pending' });

check('nothing actionable -> skip (Send Button Not Found)',
  classifyInviteState({ enabledSendWithoutNote: false, enabledSend: false, disabledSendPresent: false, bodyText: 'some unrelated page' }),
  { decision: 'skip', status: 'Send Button Not Found' });

// False-positive protection: incidental substrings must not abort or misclassify.
check('incidental "unlimited" and "reached out" -> not Limit Reached',
  classifyInviteState({ enabledSendWithoutNote: false, enabledSend: false, disabledSendPresent: false, bodyText: 'Unlimited learning opportunities — reached out recently.' }),
  { decision: 'skip', status: 'Send Button Not Found' });

check('incidental "depending" -> not Already Pending',
  classifyInviteState({ enabledSendWithoutNote: false, enabledSend: false, disabledSendPresent: false, bodyText: 'Available depending on project scope.' }),
  { decision: 'skip', status: 'Send Button Not Found' });

console.log(`\nAll ${passed} tests passed.`);
