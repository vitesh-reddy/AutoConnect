/**
 * Send flow against real Chromium. Every page is a local fixture with invented people; buttons
 * report themselves through `hit(...)`, so the tests assert what the app actually clicked.
 */
import '../test-helpers/testEnv.js';
import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { launchFixtureBrowser } from '../test-helpers/browser.js';
import { SELECTORS } from '../automation/selectors.js';
import { runConnectBatch } from '../automation/connect/connect.js';

const ORIGIN = 'https://www.linkedin.com';
const INVITE_PATH = '/preload/custom-invite/';
const WAIT_SCALE = 0.05;

let fx;
before(async () => {
  fx = await launchFixtureBrowser();
});
after(() => fx.close());
beforeEach(() => {
  for (const key of Object.keys(fx.pages)) delete fx.pages[key];
  fx.requests.length = 0;
});

const html = (body, title = 'LinkedIn') => `<!doctype html><title>${title}</title>
<script>
  const hit = (what) => fetch('/__hit?' + encodeURIComponent(what), { keepalive: true });
  const show = (id) => { document.getElementById(id).hidden = false; };
  const add = (markup) => document.body.insertAdjacentHTML('beforeend', markup);
</script>${body}`;

// LinkedIn nests button labels in spans, which exact-text selectors on the button itself miss.
const button = (label, onclick = '', aria = '') =>
  `<button ${aria ? `aria-label="${aria}"` : ''} onclick="${onclick}"><span>${label}</span></button>`;

const card = (name, actions) =>
  `<section class="artdeco-card pv-top-card"><div><h1>${name}</h1></div><div>${actions}</div></section>`;

const inviteDialog = (extra = '', onSend = `hit('SEND'); this.closest('[role=dialog]').remove()`) =>
  `<div role="dialog" id="invite" class="artdeco-modal"><h2>Add a note to your invitation?</h2>${extra}
    ${button('Add a note', `hit('ADD NOTE')`)}
    <button aria-label="Send without a note" onclick="${onSend}"><span>Send without a note</span></button>
    <button aria-label="Dismiss" onclick="hit('DISMISS'); this.closest('[role=dialog]').remove()">x</button></div>`;

/** Connect button that opens the hidden dialog passed alongside it. */
const connectButton = (name, onclick = `hit('CONNECT'); show('dlg')`) =>
  button('Connect', onclick, `Invite ${name} to connect`);
const hidden = (markup, id = 'dlg') => `<div id="${id}" hidden>${markup}</div>`;
const moreMenu = (items) => ({
  trigger: button('More', `hit('MORE'); show('menu')`, 'More actions'),
  // Rendered at the end of the body, outside the top card, as LinkedIn does for some layouts.
  menu: `<div id="menu" role="menu" hidden>${items}</div>`,
});
const item = (label, what = label, aria = '') =>
  `<div role="menuitem" tabindex="0" ${aria ? `aria-label="${aria}"` : ''} onclick="hit('${what}')"><p>${label}</p></div>`;

const hits = () =>
  fx.requests.filter((r) => r.includes('/__hit?')).map((r) => decodeURIComponent(r.split('/__hit?')[1]));
const visits = () =>
  fx.requests.filter((r) => !r.includes('/__hit?')).map((r) => decodeURIComponent(r.replace(ORIGIN, '')));

const person = (slug, name = 'Asha Verma') => ({ profileUrl: `${ORIGIN}/in/${slug}`, name });

async function send(profiles, options = {}) {
  const saved = [];
  const events = [];
  const pauses = [];
  const unconfirmed = [];
  const result = await runConnectBatch(
    options.page || fx.page,
    { profiles, minDelaySec: options.delaySec ?? 0, maxDelaySec: options.delaySec ?? 0 },
    {
      signal: options.signal || new AbortController().signal,
      emit: (name, data) => {
        events.push({ name, ...data });
        options.onEmit?.(name, data);
      },
      requestManualAttention: async (issue) => {
        pauses.push(issue.reason);
        if (!options.onPause) throw new Error(`Unexpected pause: ${issue.reason}`);
        await options.onPause(issue);
      },
      onProfileComplete: async (row) => {
        saved.push({ slug: row.profile.profileUrl.split('/in/')[1], state: row.state, errorReason: row.errorReason });
        if (row.mayBeSent) unconfirmed.push(row.profile.name);
        await options.onSave?.(row);
      },
      waitScale: WAIT_SCALE,
    }
  );
  return { result, saved, events, pauses, unconfirmed };
}

/** Visits one profile and returns what was saved for it. */
async function sendOne(body, { slug = 'asha-verma', name, title, ...options } = {}) {
  fx.pages[`/in/${slug}`] ??= html(body, title);
  const run = await send([person(slug, name)], options);
  return { ...run, row: run.saved[0] && { state: run.saved[0].state, errorReason: run.saved[0].errorReason } };
}

const SENT = { state: 'sent', errorReason: null };
const CONNECTED = { state: 'already_connected', errorReason: null };
const PENDING = { state: 'already_pending', errorReason: 'Already pending on LinkedIn' };
const failed = (errorReason) => ({ state: 'failed', errorReason });
const MAYBE_SENT = failed('LinkedIn did not confirm this invite, so it may have gone out. A retry checks that first.');
const UNAVAILABLE = failed('Connect button unavailable');

describe('REQ-F09 profile states', () => {
  test('direct Connect button sends without a note', async () => {
    const { row, result } = await sendOne(
      `<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(inviteDialog())}`
    );
    assert.deepEqual(row, SENT);
    assert.deepEqual(hits(), ['CONNECT', 'SEND']);
    assert.deepEqual(result, { status: 'completed', abortReason: null, sentCount: 1, failedCount: 0 });
  });

  test('an unlabelled Connect button in the top card is used', async () => {
    const { row } = await sendOne(
      `<main>${card('Asha Verma', button('Connect', `hit('CONNECT'); show('dlg')`))}</main>${hidden(inviteDialog())}`
    );
    assert.deepEqual(row, SENT);
  });

  test('invite link opens the invite page and sends from there', async () => {
    fx.pages[INVITE_PATH] = html(`<main>${inviteDialog()}</main>`);
    const { row } = await sendOne(
      `<main>${card('Asha Verma', `<a href="${INVITE_PATH}?vanityName=asha-verma"><span>Connect</span></a>`)}</main>`
    );
    assert.deepEqual(row, SENT);
    assert.deepEqual(hits(), ['SEND']);
    assert.deepEqual(visits(), ['/in/asha-verma', `${INVITE_PATH}?vanityName=asha-verma`]);
  });

  test('an invite page without a dialog around its buttons still sends', async () => {
    fx.pages[INVITE_PATH] = html(
      `<main><p>Add a note?</p>${button('Send without a note', `hit('SEND'); this.remove()`)}</main>`
    );
    const { row } = await sendOne(
      `<main>${card('Asha Verma', `<a href="${INVITE_PATH}?vanityName=asha-verma">Connect</a>`)}</main>`
    );
    assert.deepEqual(row, SENT);
    assert.deepEqual(hits(), ['SEND']);
  });

  for (const label of ['Send now', 'Send']) {
    test(`a dialog that only offers "${label}" is used`, async () => {
      const dialog = `<div role="dialog"><button aria-label="${label}" onclick="hit('SEND'); this.closest('[role=dialog]').remove()"><span>Send</span></button></div>`;
      const { row } = await sendOne(`<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(dialog)}`);
      assert.deepEqual(row, SENT);
      assert.deepEqual(hits(), ['CONNECT', 'SEND']);
    });
  }

  test('a profile that turns Pending without showing a dialog is recorded as sent', async () => {
    const { row } = await sendOne(
      `<main>${card('Asha Verma', connectButton('Asha Verma', `hit('CONNECT'); this.removeAttribute('aria-label'); this.firstChild.textContent = 'Pending'`))}</main>`
    );
    assert.deepEqual(row, SENT);
    assert.deepEqual(hits(), ['CONNECT']);
  });

  for (const [text, expected] of [
    ['Your invitation is pending', PENDING],
    ['Something LinkedIn has never shown before', failed('Send without a note button unavailable')],
  ]) {
    test(`a dialog saying "${text}" is dismissed and recorded as ${expected.state}`, async () => {
      const dialog = `<div role="dialog"><p>${text}</p><button aria-label="Dismiss" onclick="hit('DISMISS'); this.closest('[role=dialog]').remove()">x</button></div>`;
      const { row } = await sendOne(`<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(dialog)}`);
      assert.deepEqual(row, expected);
      assert.deepEqual(hits(), ['CONNECT', 'DISMISS']);
    });
  }

  test('a primary Follow button does not hide Connect in the More menu', async () => {
    const more = moreMenu(
      item('Follow') +
        `<div role="button" tabindex="0" aria-label="Invite Asha Verma to connect" onclick="hit('MENU CONNECT'); show('dlg')"><svg></svg><span>Connect</span></div>`
    );
    const { row } = await sendOne(
      `<main>${card('Asha Verma', button('Follow', `hit('FOLLOW')`) + more.trigger)}</main>${more.menu}${hidden(inviteDialog())}`
    );
    assert.deepEqual(row, SENT);
    assert.deepEqual(hits(), ['MORE', 'MENU CONNECT', 'SEND']);
  });

  test('Pending is recorded without clicking anything', async () => {
    const { row, result } = await sendOne(`<main>${card('Asha Verma', button('Pending', `hit('PENDING')`))}</main>`);
    assert.deepEqual(row, PENDING);
    assert.deepEqual(hits(), []);
    assert.equal(result.sentCount, 0);
  });

  test('Pending shown only in the More menu is recognised', async () => {
    const more = moreMenu(item('Pending') + item('Report / Block'));
    const { row } = await sendOne(`<main>${card('Asha Verma', button('Message') + more.trigger)}</main>${more.menu}`);
    assert.deepEqual(row, PENDING);
    assert.deepEqual(hits(), ['MORE']);
  });

  test('an existing connection is left alone', async () => {
    const more = moreMenu(item('Send profile in a message') + item('Remove connection'));
    const { row } = await sendOne(`<main>${card('Asha Verma', button('Message') + more.trigger)}</main>${more.menu}`);
    assert.deepEqual(row, CONNECTED);
    assert.deepEqual(hits(), ['MORE'], 'must never click "Remove connection"');
  });

  test('a 1st-degree badge is enough to report a connection', async () => {
    const { row } = await sendOne(`<main>${card('Asha Verma', `<span>· 1st</span>${button('Message')}`)}</main>`);
    assert.deepEqual(row, CONNECTED);
  });

  test('an email demand is dismissed and recorded as failed', async () => {
    const demand = inviteDialog(
      '<p>To verify this member knows you, please enter their email to connect.</p><input type="email">'
    );
    const { row } = await sendOne(`<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(demand)}`);
    assert.deepEqual(row, failed('Email verification required'));
    assert.deepEqual(hits(), ['CONNECT', 'DISMISS']);
  });

  test('"How do you know" counts as an email demand', async () => {
    const { row } = await sendOne(
      `<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden('<div role="dialog"><h2>How do you know this member?</h2><button>Connect</button></div>')}`
    );
    assert.deepEqual(row, failed('Email verification required'));
  });

  test('no Connect anywhere is recorded as unavailable', async () => {
    const more = moreMenu(item('Report / Block'));
    const { row } = await sendOne(`<main>${card('Asha Verma', button('Follow') + more.trigger)}</main>${more.menu}`);
    assert.deepEqual(row, UNAVAILABLE);
    fx.pages['/in/empty'] = html('<main></main>');
    assert.deepEqual((await send([person('empty')])).saved[0].errorReason, 'Connect button unavailable');
  });

  for (const [when, body] of [
    [
      'on opening the profile',
      `<main>${card('Asha Verma', '')}</main><div role="dialog">You've reached the weekly invitation limit</div>`,
    ],
    [
      'instead of the invite dialog',
      `<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden('<div role="dialog">You’ve reached the weekly invitation limit</div>')}`,
    ],
    [
      'as a toast after Send',
      `<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(inviteDialog('', `hit('SEND'); this.closest('[role=dialog]').remove(); setTimeout(() => add('<div role=alert>Weekly invitation limit reached</div>'), 20)`))}`,
    ],
  ]) {
    test(`a weekly limit ${when} halts the run and leaves the profile unsent`, async () => {
      fx.pages['/in/asha-verma'] = html(body);
      const { result, saved, events } = await send([person('asha-verma'), person('ravi-iyer', 'Ravi Iyer')]);
      assert.deepEqual(result, {
        status: 'rate_limited',
        abortReason: 'Weekly invitation limit reached',
        sentCount: 0,
        failedCount: 0,
      });
      assert.deepEqual(saved, []);
      assert.ok(!visits().includes('/in/ravi-iyer'));
      assert.equal(events.at(-1).state, 'failed');
    });
  }

  // It covers the page, so nothing under it can be clicked until it is closed.
  const nearLimit = (
    then = '',
    close = `<button aria-label="Dismiss" onclick="hit('DISMISS'); this.closest('[role=dialog]').remove(); ${then}">x</button>`
  ) =>
    `<div role="dialog" id="near" style="position:fixed;inset:0;background:#fff"><h2>You’re close to the weekly invitation limit</h2>${close}</div>`;
  const gotIt = button('Got it', `hit('DISMISS'); this.closest('[role=dialog]').remove()`);
  const openBoth = `hit('CONNECT'); show('dlg'); show('warn')`;
  const flip = `hit('CONNECT'); this.outerHTML = '<button>Pending</button>'; show('warn')`;
  for (const [when, body, expected] of [
    [
      'on opening the profile',
      (name) => `<main>${card(name, connectButton(name))}</main>${nearLimit()}${hidden(inviteDialog())}`,
      ['DISMISS', 'CONNECT', 'SEND'],
    ],
    [
      'before the invite dialog',
      (name) =>
        `<main>${card(name, connectButton(name, `hit('CONNECT'); show('warn')`))}</main>${hidden(nearLimit(`show('dlg')`), 'warn')}${hidden(inviteDialog())}`,
      ['CONNECT', 'DISMISS', 'SEND'],
    ],
    [
      'over the invite dialog',
      (name) =>
        `<main>${card(name, connectButton(name, openBoth))}</main>${hidden(inviteDialog())}${hidden(nearLimit(), 'warn')}`,
      ['CONNECT', 'DISMISS', 'SEND'],
    ],
    [
      'with only a "Got it" button',
      (name) =>
        `<main>${card(name, connectButton(name, openBoth))}</main>${hidden(inviteDialog())}${hidden(nearLimit('', gotIt), 'warn')}`,
      ['CONNECT', 'DISMISS', 'SEND'],
    ],
    [
      'after a Connect that sent directly',
      (name) => `<main>${card(name, connectButton(name, flip))}</main>${hidden(nearLimit(), 'warn')}`,
      ['CONNECT', 'DISMISS'],
    ],
  ]) {
    test(`a warning ${when} that the limit is near is closed, and everyone is still invited`, async () => {
      fx.pages['/in/asha-verma'] = html(body('Asha Verma'));
      fx.pages['/in/ravi-iyer'] = html(body('Ravi Iyer'));
      const { result, saved } = await send([person('asha-verma'), person('ravi-iyer', 'Ravi Iyer')]);
      assert.deepEqual(saved, [
        { slug: 'asha-verma', ...SENT },
        { slug: 'ravi-iyer', ...SENT },
      ]);
      assert.deepEqual(hits(), [...expected, ...expected]);
      assert.deepEqual(result, { status: 'completed', abortReason: null, sentCount: 2, failedCount: 0 });
    });
  }

  test('a warning that the limit is near with nothing behind it is a plain failure', async () => {
    const { row, unconfirmed } = await sendOne(
      `<main>${card('Asha Verma', connectButton('Asha Verma', `hit('CONNECT'); show('warn')`))}</main>${hidden(nearLimit(), 'warn')}`
    );
    assert.deepEqual(row, failed('Invitation modal did not appear'));
    assert.deepEqual(unconfirmed, []);
  });

  test('an invite dialog that mentions a near limit is used, not closed, even while its button is not ready', async () => {
    const ready = `hit('CONNECT'); show('dlg'); setTimeout(() => { document.querySelector('[aria-label^=Send]').disabled = false; }, 60)`;
    const { row } = await sendOne(
      `<main>${card('Asha Verma', connectButton('Asha Verma', ready))}</main>${hidden(inviteDialog('<p>You are nearing your weekly invitation limit.</p>')).replace('<button aria-label="Send', '<button disabled aria-label="Send')}`
    );
    assert.deepEqual(row, SENT);
    assert.deepEqual(hits(), ['CONNECT', 'SEND']);
  });

  test('a weekly limit shown as the whole invite page halts the run', async () => {
    fx.pages[INVITE_PATH] = html(
      '<main><section><h1>You have reached the weekly invitation limit</h1></section></main>'
    );
    const { result, saved } = await sendOne(
      `<main>${card('Asha Verma', `<a href="${INVITE_PATH}?vanityName=asha-verma">Connect</a>`)}</main>`
    );
    assert.equal(result.status, 'rate_limited');
    assert.deepEqual(saved, []);
  });
});

describe('only the target can be invited', () => {
  const stranger = (control) => `<section><h2>People you may know</h2><p>Nila Rao</p>${control}</section>`;
  const strangerLink = `<a href="${INVITE_PATH}?vanityName=nila-rao" aria-label="Invite Nila Rao to connect">Connect</a>`;
  const own = card('Asha Verma', button('Follow'));

  for (const [what, body] of [
    ['invite link in another section', `<main>${own}${stranger(strangerLink)}</main>`],
    [
      'labelled button in another section',
      `<main>${own}${stranger(connectButton('Nila Rao', `hit('STRANGER')`))}</main>`,
    ],
    ['unlabelled button in another section', `<main>${own}${stranger(button('Connect', `hit('STRANGER')`))}</main>`],
    [
      'button in a section nested in the top card',
      `<main><section><h1>Asha Verma</h1>${button('Follow')}${stranger(button('Connect', `hit('STRANGER')`))}</section></main>`,
    ],
    ['button when the page has no top card', `<main>${stranger(button('Connect', `hit('STRANGER')`))}</main>`],
    [
      'slug that merely starts with the target slug',
      `<main>${own}${stranger(`<a href="${INVITE_PATH}?vanityName=asha-verma-2">Connect</a>`)}</main>`,
    ],
  ]) {
    test(`a stranger's ${what} is never used`, async () => {
      fx.pages[INVITE_PATH] = html(`<main>${inviteDialog()}</main>`);
      const { row } = await sendOne(body);
      assert.deepEqual(row, UNAVAILABLE);
      assert.deepEqual(hits(), []);
      assert.deepEqual(visits(), ['/in/asha-verma']);
    });
  }

  test("a stranger's Connect inside the top card is refused with a clear reason", async () => {
    const { row } = await sendOne(`<main>${card('Asha Verma', connectButton('Nila Rao', `hit('STRANGER')`))}</main>`);
    assert.deepEqual(row, failed('Could not confirm that the Connect button belongs to this profile'));
    assert.deepEqual(hits(), []);
  });

  test('Pending on a stranger does not mark the target as sent', async () => {
    const { row } = await sendOne(`<main>${own}${stranger(button('Pending'))}</main>`);
    assert.deepEqual(row, UNAVAILABLE);
  });

  test('the vanityName comparison ignores case and percent-encoding', async () => {
    fx.pages[INVITE_PATH] = html(`<main>${inviteDialog()}</main>`);
    fx.pages['/in/zoë-lind'] = html(
      `<main>${card('Zoë Lind', `<a href="${INVITE_PATH}?vanityName=Zo%C3%AB-Lind">Connect</a>`)}</main>`
    );
    const { saved } = await send([person('zoë-lind', 'Zoë Lind')]);
    assert.deepEqual(saved, [{ slug: 'zoë-lind', ...SENT }]);
    assert.equal(visits().filter((v) => v.startsWith('/in/')).length, 1, 'non-ASCII profiles load once');
  });

  test('a renamed slug is followed when it is still the same person', async () => {
    fx.pages[INVITE_PATH] = html(`<main>${inviteDialog()}</main>`);
    const body = `<script>history.replaceState(null, '', '/in/asha-verma-pmp')</script>
      <main>${card('Asha Verma (She/Her)', `<a href="${INVITE_PATH}?vanityName=asha-verma-pmp">Connect</a>`)}</main>`;
    const { row } = await sendOne(body, { slug: 'asha-verma-old' });
    assert.deepEqual(row, SENT);
  });

  test('landing on somebody else sends nothing', async () => {
    const { row } = await sendOne(
      `<script>history.replaceState(null, '', '/in/nila-rao')</script><main>${card('Nila Rao', connectButton('Nila Rao'))}</main>${hidden(inviteDialog())}`
    );
    assert.deepEqual(row, failed('LinkedIn redirected to a different profile'));
    assert.deepEqual(hits(), []);
  });

  test('no Connect selector matches a remove, disconnect or withdraw control', async () => {
    const labels = ['Remove connection', 'Disconnect', 'Withdraw', 'Remove your connection to Asha Verma'];
    fx.pages['/in/decoys'] = html(
      `<main>${labels.map((l) => item(l) + button(l) + button(l, '', l) + `<div role="button" aria-label="${l}"><span>${l}</span></div>`).join('')}</main>`
    );
    await fx.page.goto(`${ORIGIN}/in/decoys`);
    for (const selector of [...SELECTORS.primaryConnect, ...SELECTORS.menuConnect]) {
      assert.equal(await fx.page.locator(selector).count(), 0, selector);
    }
  });
});

describe('what counts as evidence', () => {
  test('Message without a connection (Open Profile, InMail) is not a connection', async () => {
    const more = moreMenu(item('Report / Block'));
    const { row } = await sendOne(
      `<main>${card('Asha Verma', button('Message', '', 'Message Asha Verma') + more.trigger)}</main>${more.menu}`
    );
    assert.deepEqual(row, UNAVAILABLE);
  });

  const posts = `<section><h2>Activity</h2><p>Rate limit reached again. How do you know when an invitation is pending? You've reached the limit!</p></section>
    <div class="msg-overlay-conversation-bubble" role="dialog">I reached the weekly invitation limit, lol ${button('Send', `hit('CHAT SEND')`)}</div>`;

  test('words in posts and chats neither halt the run nor fail the profile', async () => {
    const { row, result } = await sendOne(
      `<main>${card('Asha Verma', connectButton('Asha Verma'))}${posts}</main>${hidden(inviteDialog())}`
    );
    assert.deepEqual(row, SENT);
    assert.equal(result.status, 'completed');
    assert.deepEqual(hits(), ['CONNECT', 'SEND']);
  });

  test('posts behind the invite page and a chat Send button are ignored', async () => {
    fx.pages[INVITE_PATH] = html(`<main>${card('Asha Verma', '')}${posts}</main>`);
    const { row, result } = await sendOne(
      `<main>${card('Asha Verma', `<a href="${INVITE_PATH}?vanityName=asha-verma">Connect</a>`)}</main>`
    );
    assert.equal(result.status, 'completed');
    assert.deepEqual(row, failed('Invitation modal did not appear'));
    assert.deepEqual(hits(), []);
  });

  test('a dialog that was already open is not taken for the invite dialog', async () => {
    const share = `<div role="dialog">Share this profile ${button('Send', `hit('SHARE SEND')`)}</div>`;
    const { row } = await sendOne(
      `${share}<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(inviteDialog())}`
    );
    assert.deepEqual(row, SENT);
    assert.deepEqual(hits(), ['CONNECT', 'SEND']);
  });

  test('an invite link that ends up elsewhere is a failure', async () => {
    fx.pages[INVITE_PATH] = html(`<script>location.replace('/feed/')</script>`);
    fx.pages['/feed/'] = html(`<main>${button('Send', `hit('FEED SEND')`)}</main>`);
    const { row } = await sendOne(
      `<main>${card('Asha Verma', `<a href="${INVITE_PATH}?vanityName=asha-verma">Connect</a>`)}</main>`
    );
    assert.deepEqual(row, failed('LinkedIn did not open the invitation page'));
    assert.deepEqual(hits(), []);
  });

  for (const [what, onSend, expected] of [
    [
      'an error toast',
      `hit('SEND'); this.closest('[role=dialog]').remove(); add('<div role=alert>Something went wrong. Please try again.</div>')`,
      failed('LinkedIn could not send the invitation'),
    ],
    [
      'a "not sent" toast',
      `hit('SEND'); this.closest('[role=dialog]').remove(); add('<div role=alert>Invitation not sent to Asha Verma. You can resend an invitation 3 weeks after withdrawing it.</div>')`,
      failed('LinkedIn could not send the invitation'),
    ],
    [
      'an email demand',
      `hit('SEND'); this.closest('[role=dialog]').remove(); add('<div role=dialog>Please enter their email to connect</div>')`,
      failed('Email verification required'),
    ],
    ['a dialog that never closes', `hit('SEND')`, MAYBE_SENT],
    [
      'a warning that the limit is near',
      `hit('SEND'); this.closest('[role=dialog]').remove(); add('<div role=alert>You’re approaching the weekly invitation limit.</div>')`,
      SENT,
    ],
    [
      'a confirmation toast while the dialog stays',
      `hit('SEND'); add('<div role=alert>Your invitation has been sent</div>')`,
      SENT,
    ],
  ]) {
    test(`after Send, ${what} is recorded as ${expected.state}`, async () => {
      const { row } = await sendOne(
        `<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(inviteDialog('', onSend))}`
      );
      assert.deepEqual(row, expected);
    });
  }
});

describe('interruptions', () => {
  const ready = (name) => html(`<main>${card(name, connectButton(name))}</main>${hidden(inviteDialog())}`);

  for (const [what, close] of [
    ['window is closed', (own) => own.page.close()],
    ['browser exits', (own) => own.browser.close()],
  ]) {
    test(`when the ${what} mid-run, untried profiles are not recorded as failed`, async () => {
      const own = await launchFixtureBrowser({
        '/in/asha-verma': ready('Asha Verma'),
        '/in/ravi-iyer': ready('Ravi Iyer'),
      });
      try {
        const { result, saved } = await send(
          [person('asha-verma'), person('ravi-iyer', 'Ravi Iyer'), person('nila-rao', 'Nila Rao')],
          {
            page: own.page,
            onEmit: (name, data) => {
              if (data.name === 'Ravi Iyer' && data.state === 'visiting') close(own);
            },
          }
        );
        assert.deepEqual(result, {
          status: 'aborted',
          abortReason: 'The browser window was closed before the run finished',
          sentCount: 1,
          failedCount: 0,
        });
        assert.deepEqual(saved, [{ slug: 'asha-verma', ...SENT }]);
      } finally {
        await own.close();
      }
    });
  }

  const checkpoint = { '/checkpoint/challenge/': html('<main>Verify it is you</main>') };
  const solve = () => fx.page.goto(`${ORIGIN}/feed/`);

  test('a checkpoint after Connect returns to the same profile and finishes it', async () => {
    let challenged = false;
    Object.assign(fx.pages, checkpoint, { '/feed/': html('<main>Feed</main>') });
    fx.pages['/in/asha-verma'] = () =>
      challenged
        ? ready('Asha Verma')
        : html(
            `<main>${card('Asha Verma', connectButton('Asha Verma', `location.href='/checkpoint/challenge/'`))}</main>`
          );
    const { saved, pauses } = await send([person('asha-verma')], {
      onPause: async () => {
        challenged = true;
        await solve();
      },
    });
    assert.deepEqual(pauses, ['checkpoint_or_captcha']);
    assert.deepEqual(saved, [{ slug: 'asha-verma', ...SENT }]);
    assert.deepEqual(hits(), ['CONNECT', 'SEND']);
  });

  test('a checkpoint after Send checks the profile again and counts its Pending as sent', async () => {
    let sent = false;
    Object.assign(fx.pages, checkpoint, { '/feed/': html('<main>Feed</main>') });
    fx.pages['/in/asha-verma'] = () =>
      sent
        ? html(`<main>${card('Asha Verma', button('Pending'))}</main>`)
        : html(
            `<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(inviteDialog('', `location.href='/checkpoint/challenge/'`))}`
          );
    const { saved, result } = await send([person('asha-verma')], {
      onPause: async () => {
        sent = true;
        await solve();
      },
    });
    assert.deepEqual(saved, [{ slug: 'asha-verma', ...SENT }]);
    assert.equal(result.sentCount, 1);
  });

  describe('a run that breaks off after Send was clicked (ADR-007)', () => {
    const TWO = [person('asha-verma'), person('ravi-iyer', 'Ravi Iyer')];
    const TO_CHECKPOINT = `hit('SEND'); location.href='/checkpoint/challenge/'`;
    const afterSend = (onSend) =>
      html(`<main>${card('Asha Verma', connectButton('Asha Verma'))}</main>${hidden(inviteDialog('', onSend))}`);
    const abortError = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const stopAtPause = (stop) => async () => {
      stop.abort();
      throw abortError();
    };
    beforeEach(() => {
      fx.pages['/checkpoint/challenge/'] = html('<main>Verify it is you</main>');
      fx.pages['/feed/'] = html('<main>Feed</main>');
    });

    test('Stop during a checkpoint saves the invite as possibly sent, and nobody else', async () => {
      const stop = new AbortController();
      fx.pages['/in/asha-verma'] = afterSend(TO_CHECKPOINT);
      const { result, saved, unconfirmed, events } = await send(TWO, {
        signal: stop.signal,
        onPause: stopAtPause(stop),
      });
      assert.deepEqual(hits(), ['CONNECT', 'SEND']);
      assert.deepEqual(saved, [{ slug: 'asha-verma', ...MAYBE_SENT }]);
      assert.deepEqual(unconfirmed, ['Asha Verma']);
      assert.deepEqual(result, { status: 'aborted', abortReason: 'Stopped by user', sentCount: 0, failedCount: 1 });
      const last = events.at(-1);
      assert.deepEqual([last.name, last.state, last.failedCount], ['Asha Verma', 'failed', 1]);
      assert.ok(!events.some((e) => e.name === 'delay_tick'));
    });

    test('Stop during a checkpoint before Send saves nobody', async () => {
      const stop = new AbortController();
      fx.pages['/in/asha-verma'] = html('<script>location.href="/checkpoint/challenge/"</script>');
      const { result, saved } = await send(TWO, { signal: stop.signal, onPause: stopAtPause(stop) });
      assert.deepEqual(saved, []);
      assert.deepEqual(result, { status: 'aborted', abortReason: 'Stopped by user', sentCount: 0, failedCount: 0 });
    });

    test('a window closed right after Send saves the invite as possibly sent', async () => {
      const own = await launchFixtureBrowser({ '/in/asha-verma': afterSend(`hit('SEND')`) });
      try {
        const run = send(TWO, { page: own.page });
        while (!own.requests.some((r) => r.includes('SEND'))) await new Promise((r) => setTimeout(r, 5));
        await own.page.close();
        const { result, saved, unconfirmed } = await run;
        assert.deepEqual(saved, [{ slug: 'asha-verma', ...MAYBE_SENT }]);
        assert.deepEqual(unconfirmed, ['Asha Verma']);
        assert.deepEqual(
          [result.status, result.abortReason],
          ['aborted', 'The browser window was closed before the run finished']
        );
      } finally {
        await own.close();
      }
    });

    test('a window closed while the Send button is still covered saves nobody', async () => {
      const cover = '<div style="position:fixed;inset:0"></div>';
      const own = await launchFixtureBrowser({
        '/in/asha-verma':
          html(`<main>${card('Asha Verma', connectButton('Asha Verma', `hit('CONNECT'); show('dlg'); show('cover')`))}</main>
          ${hidden(inviteDialog())}${hidden(cover, 'cover')}`),
      });
      try {
        const run = send(TWO, { page: own.page });
        while (!own.requests.some((r) => r.includes('CONNECT'))) await new Promise((r) => setTimeout(r, 5));
        await new Promise((r) => setTimeout(r, 400));
        await own.page.close();
        const { result, saved } = await run;
        assert.ok(!own.requests.some((r) => r.includes('SEND')));
        assert.deepEqual(saved, []);
        assert.equal(result.status, 'aborted');
      } finally {
        await own.close();
      }
    });

    for (const [what, second] of [
      ['does not load', null],
      ['shows neither Pending nor Connect', html(`<main>${card('Asha Verma', button('Message'))}</main>`)],
    ]) {
      test(`after Resume, a profile that ${what} is saved as possibly sent and the run goes on`, async () => {
        const drop = (route) => route.abort('connectionreset');
        fx.pages['/in/asha-verma'] = afterSend(TO_CHECKPOINT);
        fx.pages['/in/ravi-iyer'] = ready('Ravi Iyer');
        try {
          const { result, saved, unconfirmed } = await send(TWO, {
            onPause: async () => {
              if (second) fx.pages['/in/asha-verma'] = second;
              else await fx.context.route('**/in/asha-verma', drop);
              await fx.page.goto(`${ORIGIN}/feed/`);
            },
            onSave: ({ state }) => state === 'failed' && !second && fx.page.waitForURL(/^chrome-error:/),
          });
          assert.deepEqual(saved, [
            { slug: 'asha-verma', ...MAYBE_SENT },
            { slug: 'ravi-iyer', ...SENT },
          ]);
          assert.deepEqual(unconfirmed, ['Asha Verma']);
          assert.deepEqual(result, { status: 'completed', abortReason: null, sentCount: 1, failedCount: 1 });
        } finally {
          await fx.context.unroute('**/in/asha-verma', drop);
        }
      });
    }

    for (const [what, action, expected, doubtful] of [
      ['Pending', button('Pending'), SENT, []],
      ['not Pending', button('Message'), MAYBE_SENT, ['Asha Verma']],
    ]) {
      test(`after Resume, a limit notice on a profile that is ${what} does not lose the invite`, async () => {
        const limit = '<div role=alert>You’ve reached the weekly invitation limit</div>';
        fx.pages['/in/asha-verma'] = afterSend(TO_CHECKPOINT);
        fx.pages['/in/ravi-iyer'] = html(`<main>${card('Ravi Iyer', connectButton('Ravi Iyer'))}</main>${limit}`);
        const { result, saved, unconfirmed } = await send(TWO, {
          onPause: async () => {
            fx.pages['/in/asha-verma'] = html(`<main>${card('Asha Verma', action)}</main>${limit}`);
            await fx.page.goto(`${ORIGIN}/feed/`);
          },
        });
        assert.deepEqual(saved, [{ slug: 'asha-verma', ...expected }]);
        assert.deepEqual(unconfirmed, doubtful);
        assert.equal(result.status, 'rate_limited');
        assert.deepEqual(hits(), ['CONNECT', 'SEND']);
      });
    }

    test('after Resume, a limit answer to a second Connect saves nobody', async () => {
      const answer = `hit('CONNECT AGAIN'); add('<div role=alert>You’ve reached the weekly invitation limit</div>')`;
      fx.pages['/in/asha-verma'] = afterSend(TO_CHECKPOINT);
      const { result, saved } = await send(TWO, {
        onPause: async () => {
          fx.pages['/in/asha-verma'] = html(`<main>${card('Asha Verma', connectButton('Asha Verma', answer))}</main>`);
          await fx.page.goto(`${ORIGIN}/feed/`);
        },
      });
      assert.deepEqual(saved, []);
      assert.equal(result.status, 'rate_limited');
      assert.deepEqual(hits(), ['CONNECT', 'SEND', 'CONNECT AGAIN']);
    });

    test('a Send that LinkedIn never answers is saved as possibly sent', async () => {
      fx.pages['/in/asha-verma'] = afterSend(`hit('SEND')`);
      const { saved, unconfirmed } = await send([person('asha-verma')]);
      assert.deepEqual(saved, [{ slug: 'asha-verma', ...MAYBE_SENT }]);
      assert.deepEqual(unconfirmed, ['Asha Verma']);
    });

    test('a checkpoint after every Send is saved as possibly sent', async () => {
      fx.pages['/in/asha-verma'] = afterSend(TO_CHECKPOINT);
      const { saved, unconfirmed } = await send([person('asha-verma')], {
        onPause: () => fx.page.goto(`${ORIGIN}/feed/`),
      });
      assert.deepEqual(saved, [{ slug: 'asha-verma', ...MAYBE_SENT }]);
      assert.deepEqual(unconfirmed, ['Asha Verma']);
    });

    test('after Resume, an answer to a second Send replaces the doubt about the first', async () => {
      fx.pages['/in/asha-verma'] = afterSend(TO_CHECKPOINT);
      const { saved, unconfirmed } = await send([person('asha-verma')], {
        onPause: async () => {
          fx.pages['/in/asha-verma'] = afterSend(
            `hit('SEND'); this.closest('[role=dialog]').remove(); add('<div role=alert>Invitation not sent</div>')`
          );
          await fx.page.goto(`${ORIGIN}/feed/`);
        },
      });
      assert.deepEqual(saved, [{ slug: 'asha-verma', ...failed('LinkedIn could not send the invitation') }]);
      assert.deepEqual(unconfirmed, []);
    });
  });

  test('signing in when a profile is opened leads back to that profile', async () => {
    let signedIn = false;
    Object.assign(fx.pages, { '/login': html('<main>Sign in</main>'), '/feed/': html('<main>Feed</main>') });
    fx.pages['/in/asha-verma'] = () =>
      signedIn ? ready('Asha Verma') : html(`<script>location.replace('/login')</script>`);
    const { saved, pauses } = await send([person('asha-verma')], {
      onPause: async () => {
        signedIn = true;
        await solve();
      },
    });
    assert.deepEqual(pauses, ['login_required']);
    assert.deepEqual(saved, [{ slug: 'asha-verma', ...SENT }]);
    assert.deepEqual(visits(), ['/in/asha-verma', '/login', '/feed/', '/in/asha-verma']);
  });

  test('a profile that does not load is recorded as failed and the run goes on', async () => {
    let tries = 0;
    const offline = (route) => {
      tries++;
      return route.abort('timedout');
    };
    await fx.context.route('**/in/asha-verma', offline);
    try {
      fx.pages['/in/ravi-iyer'] = ready('Ravi Iyer');
      const { result, saved } = await send([person('asha-verma'), person('ravi-iyer', 'Ravi Iyer')], {
        // Chromium's error page arrives just after the failure and would interrupt the next
        // navigation. The app always waits at least 5 seconds; this run does not.
        onSave: ({ state }) => state === 'failed' && fx.page.waitForURL(/^chrome-error:/),
      });
      assert.deepEqual(result, { status: 'completed', abortReason: null, sentCount: 1, failedCount: 1 });
      assert.equal(saved[0].state, 'failed');
      assert.match(saved[0].errorReason, /ERR_TIMED_OUT/);
      assert.equal(tries, 1);
      assert.deepEqual(saved[1], { slug: 'ravi-iyer', ...SENT });
    } finally {
      await fx.context.unroute('**/in/asha-verma', offline);
    }
  });

  test('Stop during the wait ends the run before the next profile is opened', async () => {
    const stop = new AbortController();
    fx.pages['/in/asha-verma'] = ready('Asha Verma');
    const { result, saved } = await send([person('asha-verma'), person('ravi-iyer', 'Ravi Iyer')], {
      delaySec: 5,
      signal: stop.signal,
      onEmit: (name) => name === 'delay_tick' && stop.abort(),
    });
    assert.deepEqual(result, { status: 'aborted', abortReason: 'Stopped by user', sentCount: 1, failedCount: 0 });
    assert.deepEqual(saved, [{ slug: 'asha-verma', ...SENT }]);
    assert.ok(!visits().includes('/in/ravi-iyer'));
  });

  test('the wait is as configured after an invitation and 2 to 4 seconds when none was needed (REQ-F10)', async () => {
    fx.pages['/in/asha-verma'] = ready('Asha Verma');
    fx.pages['/in/ravi-iyer'] = html(`<main>${card('Ravi Iyer', button('Pending'))}</main>`);
    fx.pages['/in/nila-rao'] = ready('Nila Rao');
    const { events } = await send(
      [person('asha-verma'), person('ravi-iyer', 'Ravi Iyer'), person('nila-rao', 'Nila Rao')],
      { delaySec: 7 }
    );
    const waits = events.filter((e) => e.name === 'delay_tick');
    const before = (name) => waits.filter((e) => e.nextProfileName === name);
    assert.deepEqual(
      before('Ravi Iyer').map((e) => e.remainingSec),
      [7, 6, 5, 4, 3, 2, 1]
    );
    const [short] = before('Nila Rao');
    assert.ok(short.totalDelaySec >= 2 && short.totalDelaySec <= 4, `waited ${short.totalDelaySec}s`);
  });

  test('if an outcome cannot be saved the run stops and keeps its counts', async () => {
    fx.pages['/in/asha-verma'] = ready('Asha Verma');
    fx.pages['/in/ravi-iyer'] = ready('Ravi Iyer');
    const { result } = await send(
      [person('asha-verma'), person('ravi-iyer', 'Ravi Iyer'), person('nila-rao', 'Nila Rao')],
      {
        onSave: async ({ profile }) => {
          if (profile.name === 'Ravi Iyer') throw new Error('connection lost');
        },
      }
    );
    assert.equal(result.status, 'failed');
    assert.match(result.abortReason, /Ravi Iyer.*could not be saved: connection lost/);
    assert.equal(result.sentCount, 2);
    assert.ok(!visits().includes('/in/nila-rao'));
  });
});
