import {
  EMAIL_VERIFY_RE,
  LIMIT_RE,
  NEAR_LIMIT_RE,
  NOT_SENT_RE,
  PENDING_RE,
  SENT_CONFIRMATION_RE,
} from './inviteWords.js';
import { isBrowserClosedError, isWindowGone } from '../page.js';
import { SELECTORS } from '../selectors.js';
import { detectCheckpoint, ensureAuthenticated, isAuthGateUrl } from '../checkpoint.js';
import { interruptibleDelay, randomIntInclusive } from '../delay.js';
import { normalizeLinkedInUrl } from '../../utils/normalizeUrl.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('connect');

const LIMIT_OUTCOME = { state: 'rate_limited', errorReason: 'Weekly invitation limit reached' };
const SENT_OUTCOME = { state: 'sent', errorReason: null };
const EMAIL_OUTCOME = { state: 'failed', errorReason: 'Email verification required' };
const RESTART = { state: 'restart' };
// Kept as failed, not sent: a retry looks for Pending first, so it is right whether or not the invitation went out.
const UNCONFIRMED_OUTCOME = {
  state: 'failed',
  errorReason: 'LinkedIn did not confirm this invite, so it may have gone out. A retry checks that first.',
  mayBeSent: true,
};
const WINDOW_CLOSED_REASON = 'The browser window was closed before the run finished';
const MAX_RESTARTS = 3;

const failed = (errorReason) => ({ state: 'failed', errorReason });

/**
 * Pure classification helper for invite confirmation modal state.
 */
export function classifyInviteModal({ hasSendWithoutNote, hasSend, hasEmailInput, bodyText = '' }) {
  if (LIMIT_RE.test(bodyText)) {
    return { action: 'rate_limited', errorReason: 'Weekly invitation limit reached' };
  }
  if (hasEmailInput || EMAIL_VERIFY_RE.test(bodyText)) {
    return { action: 'email_required', errorReason: 'Email verification required' };
  }
  if (hasSendWithoutNote) {
    return { action: 'send_without_note' };
  }
  if (hasSend) {
    return { action: 'send' };
  }
  if (PENDING_RE.test(bodyText)) {
    return { action: 'already_pending', errorReason: 'Already pending on LinkedIn' };
  }
  return { action: 'unknown', errorReason: 'Send without a note button unavailable' };
}

/** Resolves to `fallback` on transient DOM errors, but never hides that the window is gone. */
async function orElse(promise, fallback) {
  try {
    return await promise;
  } catch (err) {
    if (isBrowserClosedError(err)) throw err;
    return fallback;
  }
}

/** Runs `probe` until it returns something truthy or `timeoutMs` passes. */
async function poll(page, ctx, timeoutMs, probe) {
  const deadline = Date.now() + timeoutMs * ctx.waitScale;
  while (true) {
    const found = await probe();
    if (found) return found;
    if (Date.now() >= deadline) return null;
    await page.waitForTimeout(150 * ctx.waitScale);
  }
}

/**
 * Element handles rather than locators: a handle stays on the element that was checked, whereas
 * a locator is resolved again on click and could by then point at another person's button.
 */
async function visibleHandles(scope, selectorList) {
  const handles = await orElse(scope.$$(selectorList.join(', ')), []);
  const kept = [];
  for (const el of handles) {
    const inChat = await orElse(
      el.evaluate((node, chat) => Boolean(node.closest(chat)), SELECTORS.messagingOverlay),
      true
    );
    if (!inChat) kept.push(el);
  }
  return kept;
}

/** Like `visibleHandles`, minus anything that sits in a section nested inside the card. */
async function cardHandles(card, selectorList) {
  const kept = [];
  for (const el of await visibleHandles(card, selectorList)) {
    const direct = await orElse(
      el.evaluate((node, [own, boundary]) => node.closest(boundary) === own, [card, SELECTORS.cardBoundary]),
      false
    );
    if (direct) kept.push(el);
  }
  return kept;
}

/** Returns a function listing the matching elements that were not on screen at snapshot time. */
async function trackNew(page, selectorList) {
  const before = await visibleHandles(page, selectorList);
  return async () => {
    const fresh = [];
    for (const el of await visibleHandles(page, selectorList)) {
      const isNew = await orElse(
        page.evaluate(([node, old]) => !old.includes(node), [el, before]),
        true // The page navigated since the snapshot, so everything on it is new.
      );
      if (isNew) fresh.push(el);
    }
    return fresh;
  };
}

/** Text of LinkedIn's own dialogs, alerts and toasts. Posts and profile text never count. */
async function readNotices(page) {
  return orElse(
    page
      .locator(SELECTORS.notice.join(', '))
      .evaluateAll(
        (els, chat) => els.filter((el) => !el.closest(chat)).map((el) => el.innerText || ''),
        SELECTORS.messagingOverlay
      ),
    []
  );
}

const personKey = (name) =>
  String(name || '')
    .normalize('NFKC')
    .toLowerCase()
    .split(/[(,|·•]/)[0]
    .replace(/\s+/g, ' ')
    .trim();

/** Compares names ignoring case, spacing and trailing pronouns or credentials. */
function isSamePerson(a, b) {
  const key = personKey(a);
  return key !== '' && key === personKey(b);
}

/** Profile key an invite link points at: null when it names nobody, '' when it is unusable. */
function inviteLinkKey(href) {
  let url;
  try {
    url = new URL(href, 'https://www.linkedin.com');
  } catch {
    return '';
  }
  if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return '';
  const vanityName = url.searchParams.get('vanityName');
  if (vanityName === null) return null;
  if (/[/\\?#]/.test(vanityName)) return '';
  return normalizeLinkedInUrl(`/in/${vanityName}`) || '';
}

/**
 * Decides whose Connect control this is. Sending an invitation cannot be undone, so anything
 * that is not shown to be the target's is refused.
 * @param {{ text: string, label: string, href: string|null }} control
 * @param {{ keys: string[], names: string[] }} owner Normalised profile URLs and display names
 * @returns {'own'|'unlabelled'|'other'|'not_connect'}
 */
export function classifyConnectControl({ text = '', label = '', href = null }, owner) {
  if (/\b(remove|disconnect|withdraw)\b/i.test(`${text} ${label}`)) return 'not_connect';

  const isInviteLink = Boolean(href && /invite/i.test(href));
  if (isInviteLink) {
    const key = inviteLinkKey(href);
    if (key !== null) return owner.keys.includes(key) ? 'own' : 'other';
  }

  const invitee = label.trim().match(/^invite\s+(.+?)\s+to connect$/i)?.[1];
  if (invitee) return owner.names.some((name) => isSamePerson(name, invitee)) ? 'own' : 'other';

  if (!/^\s*connect\s*$/i.test(text.trim().split('\n')[0])) return 'not_connect';
  return isInviteLink ? 'other' : 'unlabelled';
}

/**
 * Finds the target's own Connect control among `handles`. A control that names nobody is only
 * accepted when it is the single candidate.
 */
async function pickOwnConnect(handles, owner) {
  let unlabelled = [];
  let refused = false;
  for (const el of handles) {
    const control = await orElse(
      el.evaluate((node) => ({
        text: node.innerText || '',
        label: node.getAttribute('aria-label') || '',
        href: node.closest('a')?.getAttribute('href') || null,
      })),
      null
    );
    if (!control) continue;
    const verdict = classifyConnectControl(control, owner);
    if (verdict === 'own') return { el, href: control.href, refused: false };
    if (verdict === 'other') refused = true;
    if (verdict === 'unlabelled') {
      // A menu item and the button inside it are the same control: keep the inner one.
      const outer = [];
      for (const prev of unlabelled) {
        if (
          !(await orElse(
            prev.evaluate((node, inner) => node.contains(inner), el),
            false
          ))
        )
          outer.push(prev);
      }
      unlabelled = [...outer, el];
    }
  }
  if (unlabelled.length === 1 && !refused) return { el: unlabelled[0], href: null, refused: false };
  return { el: null, href: null, refused: refused || unlabelled.length > 1 };
}

/** The section holding the target's own name and action buttons, or null. */
async function findTopCard(page, profile) {
  const cardOf = async (heading) => {
    const card = await orElse(heading.$(SELECTORS.closestSection), null);
    return card && { card, name: (await orElse(heading.innerText(), '')).trim() };
  };

  for (const heading of await visibleHandles(page, SELECTORS.profileHeading)) {
    const found = await cardOf(heading);
    if (found) return found;
  }

  const title = (await orElse(page.title(), '')).replace(/^\(\d+\+?\)\s*/, '');
  for (const heading of await visibleHandles(page, SELECTORS.profileHeadingByName)) {
    const text = await orElse(heading.innerText(), '');
    if (isSamePerson(text, profile.name) || isSamePerson(text, title)) {
      const found = await cardOf(heading);
      if (found) return found;
    }
  }
  return null;
}

/** Clicks, or returns false if the page replaced the element first (so nothing was clicked). */
async function clickPinned(el) {
  try {
    await el.click({ timeout: 8000 });
    return true;
  } catch (err) {
    if (/not attached|detached/i.test(err.message.split('\n')[0])) return false;
    throw err;
  }
}

/** Clicks a control that can send the invitation. Until LinkedIn answers, it may have gone out. */
async function clickToSend(el, ctx) {
  try {
    if (!(await clickPinned(el))) return false;
  } catch (err) {
    // Playwright logs this line when it presses the mouse. Without it, nothing was clicked.
    if (/performing click action/.test(err.message)) ctx.isUnconfirmed = true;
    throw err;
  }
  ctx.inviteTriggered = true;
  ctx.isUnconfirmed = true;
  return true;
}

async function isPendingOnCard(page, profile) {
  const top = await findTopCard(page, profile);
  return Boolean(top && (await cardHandles(top.card, SELECTORS.primaryPending)).length);
}

const isInvitePage = (page) => /\/preload\/[^/]*custom-invite/i.test(new URL(page.url()).pathname);

async function dismissModal(page, modal, ctx) {
  const closeBtn = await poll(page, ctx, 1000, async () => (await visibleHandles(modal, SELECTORS.modalDismiss))[0]);
  if (closeBtn) {
    await orElse(closeBtn.click({ timeout: 3000 }), null);
  } else {
    await orElse(page.keyboard.press('Escape'), null);
  }
  await poll(page, ctx, 3000, async () => !(await orElse(modal.isVisible(), false)));
}

/**
 * Waits for LinkedIn's answer after Send was clicked in `surface` (the dialog, or the button
 * itself when the invite page has no dialog).
 */
async function checkPostClickOutcome(page, surface, noticesBefore, profile, ctx) {
  const known = new Set(noticesBefore);
  const readAnswer = async () => {
    if (isAuthGateUrl(page.url())) return RESTART;
    const text = (await readNotices(page)).filter((notice) => !known.has(notice)).join('\n');
    if (LIMIT_RE.test(text)) return LIMIT_OUTCOME;
    if (EMAIL_VERIFY_RE.test(text)) return EMAIL_OUTCOME;
    if (NOT_SENT_RE.test(text)) return failed('LinkedIn could not send the invitation');
    if (SENT_CONFIRMATION_RE.test(text) || (await isPendingOnCard(page, profile))) return SENT_OUTCOME;
    return null;
  };

  const settled = await poll(page, ctx, 6000, async () => {
    const answer = await readAnswer();
    if (answer) return answer;
    return (await orElse(surface.isVisible(), false)) ? null : { state: 'dismissed' };
  });
  if (settled && settled.state !== 'dismissed') return settled;

  if (!settled) {
    if (await detectCheckpoint(page, ctx.waitScale)) return RESTART;
    return UNCONFIRMED_OUTCOME;
  }
  // The dialog closed without an answer yet; an error or limit toast can follow it. Closing
  // cleanly still counts as sent: a false "failed" would invite the user to send again.
  return (await poll(page, ctx, 1500, readAnswer)) || SENT_OUTCOME;
}

async function describeInviteSurface(scope, text) {
  const enabled = async (selectorList) => {
    for (const el of await visibleHandles(scope, selectorList)) {
      if (await orElse(el.isEnabled(), false)) return el;
    }
    return null;
  };
  const sendWithoutNote = await enabled(SELECTORS.sendWithoutNote);
  const send = sendWithoutNote ? null : await enabled(SELECTORS.sendButtonModal);
  const emailInput = (await visibleHandles(scope, SELECTORS.emailVerificationInput))[0];
  const decision = classifyInviteModal({
    hasSendWithoutNote: Boolean(sendWithoutNote),
    hasSend: Boolean(send),
    hasEmailInput: Boolean(emailInput),
    bodyText: text,
  });
  return { ...decision, button: sendWithoutNote || send };
}

/** Closes a dialog that only warns that the limit is near: until then it covers the page. */
async function closeLimitWarning(page, ctx) {
  for (const dialog of await visibleHandles(page, SELECTORS.inviteModal)) {
    const text = await orElse(dialog.innerText(), '');
    if (!NEAR_LIMIT_RE.test(text) || LIMIT_RE.test(text)) continue;
    const asks = [...SELECTORS.sendWithoutNote, ...SELECTORS.sendButtonModal, ...SELECTORS.emailVerificationInput];
    if ((await visibleHandles(dialog, asks)).length) continue;
    await dismissModal(page, dialog, ctx);
    return true;
  }
  return false;
}

async function handleInviteDialogOrConfirm(page, profile, ctx, newDialogs) {
  let unknownModal = null;

  const found = await poll(page, ctx, 7000, async () => {
    if (isAuthGateUrl(page.url())) return { outcome: RESTART };

    unknownModal = null;
    if (await closeLimitWarning(page, ctx)) return null;
    for (const modal of await newDialogs()) {
      const decision = await describeInviteSurface(modal, await orElse(modal.innerText(), ''));
      if (decision.action !== 'unknown') return { modal, decision };
      unknownModal ||= modal;
    }

    if (!unknownModal) {
      // Invite page markup sometimes has no dialog wrapper. Its text only speaks for LinkedIn
      // when it is not laid over the member's profile, whose posts can say anything.
      const onInvitePage = isInvitePage(page);
      const top = onInvitePage ? await findTopCard(page, profile) : null;
      const isBarePage = onInvitePage && !ctx.names.some((name) => isSamePerson(name, top?.name));
      const text = isBarePage ? await orElse(page.locator('body').innerText(), '') : '';
      const decision = await describeInviteSurface(page, text);
      const usable = isBarePage ? decision.action !== 'unknown' : decision.action === 'send_without_note';
      if (usable) return { modal: null, decision };
      if (SENT_CONFIRMATION_RE.test(text)) return { outcome: SENT_OUTCOME };
    }

    const notices = (await readNotices(page)).join('\n');
    if (LIMIT_RE.test(notices)) return { outcome: LIMIT_OUTCOME };
    // Some LinkedIn profiles send directly without an interstitial modal and flip to Pending.
    if (SENT_CONFIRMATION_RE.test(notices) || (await isPendingOnCard(page, profile))) return { outcome: SENT_OUTCOME };
    return null;
  });

  if (found?.outcome) return found.outcome;
  if (!found) {
    if (await detectCheckpoint(page, ctx.waitScale)) return RESTART;
    if (!unknownModal) return failed('Invitation modal did not appear');
    await dismissModal(page, unknownModal, ctx);
    return failed('Send without a note button unavailable');
  }

  // LinkedIn is still asking, so nothing has gone out yet.
  ctx.isUnconfirmed = false;
  const { modal, decision } = found;
  log.debug('Classified invite modal', {
    hasModal: Boolean(modal),
    action: decision.action,
    errorReason: decision.errorReason || null,
    url: page.url(),
  });

  if (decision.action === 'send_without_note' || decision.action === 'send') {
    const noticesBefore = await readNotices(page);
    if (!(await clickToSend(decision.button, ctx))) return RESTART;
    const outcome = await checkPostClickOutcome(page, modal || decision.button, noticesBefore, profile, ctx);
    if (outcome !== RESTART) ctx.isUnconfirmed = false;
    if (outcome === EMAIL_OUTCOME) {
      const demand = (await visibleHandles(page, SELECTORS.inviteModal))[0];
      if (demand) await dismissModal(page, demand, ctx);
    }
    return outcome;
  }

  if (modal) await dismissModal(page, modal, ctx);
  const state = decision.action === 'email_required' ? 'failed' : decision.action;
  return { state, errorReason: decision.errorReason };
}

/**
 * Triggers the target's own Connect control. An invite link (e.g.
 * `/preload/custom-invite/?vanityName=...`) is opened by URL because LinkedIn's SPA anchors
 * reliably load the invite page that way (proven in legacy/script.js).
 */
async function sendInvite(page, { el, href }, profile, ctx) {
  let newDialogs;
  if (href && /invite/i.test(href)) {
    newDialogs = () => visibleHandles(page, SELECTORS.inviteModal);
    const inviteUrl = new URL(href, 'https://www.linkedin.com').href;
    // A slow page can still be usable, so judge by where the browser ended up.
    await orElse(page.goto(inviteUrl, { waitUntil: 'load', timeout: 25000 }), null);
    await page.waitForTimeout(1500 * ctx.waitScale);
  } else {
    newDialogs = await trackNew(page, SELECTORS.inviteModal);
    if (!(await clickToSend(el, ctx))) return RESTART;
  }
  ctx.inviteTriggered = true;

  // Not aborted here on Stop: the click may already have sent the invitation.
  if (await detectCheckpoint(page, ctx.waitScale)) return RESTART;
  if (href && !isInvitePage(page) && !normalizeLinkedInUrl(page.url())) {
    return failed('LinkedIn did not open the invitation page');
  }
  return handleInviteDialogOrConfirm(page, profile, ctx, newDialogs);
}

/** Creator Mode / overflow: the "More" menu holds Connect, Pending or Remove connection. */
async function readMoreMenu(page, card, owner, ctx) {
  const [moreBtn] = await cardHandles(card, SELECTORS.moreButton);
  if (!moreBtn) return null;

  // LinkedIn can render the menu outside the card, so recognise it by having just appeared.
  const newMenus = await trackNew(page, SELECTORS.menuScope);
  await orElse(moreBtn.click({ timeout: 5000 }), null);
  const menu = await poll(page, ctx, 2000, async () => (await newMenus())[0]);
  if (!menu) return null;

  let refused = false;
  const entry = await poll(page, ctx, 1200, async () => {
    if ((await visibleHandles(menu, SELECTORS.menuRemoveConnection)).length) return { state: 'already_connected' };
    if ((await visibleHandles(menu, SELECTORS.menuPending)).length) return { state: 'already_pending' };
    const connect = await pickOwnConnect(await visibleHandles(menu, SELECTORS.menuConnect), owner);
    refused = connect.refused;
    return connect.el ? { connect } : null;
  });
  return entry || { refused };
}

async function processSingleProfile(page, profile, ctx) {
  if (LIMIT_RE.test((await readNotices(page)).join('\n'))) {
    if (!ctx.isUnconfirmed) return LIMIT_OUTCOME;
    // The click before the pause may have sent this one. The next person meets the limit too, which ends the run.
    return (await poll(page, ctx, 3000, () => isPendingOnCard(page, profile))) ? SENT_OUTCOME : UNCONFIRMED_OUTCOME;
  }

  const target = normalizeLinkedInUrl(profile.profileUrl);
  const landed = normalizeLinkedInUrl(page.url());
  const owner = { keys: [target, landed].filter(Boolean), names: [] };
  const findOwnLink = async () =>
    pickOwnConnect(await visibleHandles(page, SELECTORS.inviteLink), { ...owner, names: [] });

  const top = await poll(page, ctx, 3000, () => findTopCard(page, profile));
  await closeLimitWarning(page, ctx);
  owner.names = [top?.name, profile.name].filter(Boolean);
  ctx.names = owner.names;
  // LinkedIn redirects a renamed slug to the current one; accept it only for the same person.
  if (landed !== target && profile.name && !isSamePerson(top?.name, profile.name)) {
    return failed('LinkedIn redirected to a different profile');
  }

  let refused = false;
  const direct = await poll(page, ctx, 2500, async () => {
    if (top && (await cardHandles(top.card, SELECTORS.primaryPending)).length) return { state: 'already_pending' };
    const link = await findOwnLink();
    if (link.el) return { connect: link };
    if (!top) return null;
    const connect = await pickOwnConnect(await cardHandles(top.card, SELECTORS.primaryConnect), owner);
    refused = connect.refused;
    if (connect.el) return { connect };
    if ((await cardHandles(top.card, SELECTORS.primaryFirstDegree)).length) return { state: 'already_connected' };
    return null;
  });

  const entry = direct || (top && (await readMoreMenu(page, top.card, owner, ctx)));
  if (entry?.connect) {
    log.debug('Using Connect control', { fromMenu: !direct, url: page.url() });
    return sendInvite(page, entry.connect, profile, ctx);
  }
  if (!direct) await orElse(page.keyboard.press('Escape'), null);

  if (entry?.state === 'already_pending') {
    return { state: 'already_pending', errorReason: 'Already pending on LinkedIn' };
  }
  // Message alone proves nothing (Open Profile and InMail show it to strangers too).
  if (entry?.state === 'already_connected') return { state: 'already_connected', errorReason: null };
  if (refused || entry?.refused) return failed('Could not confirm that the Connect button belongs to this profile');
  return failed('Connect button unavailable');
}

/** Opens the profile, returning to it if signing in left the browser somewhere else. */
async function openProfile(page, profile, ctx) {
  const target = normalizeLinkedInUrl(profile.profileUrl);
  let retried = false;
  while (true) {
    await page.goto(profile.profileUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1500 * ctx.waitScale);
    const paused = await ensureAuthenticated(page, ctx);
    const landed = normalizeLinkedInUrl(page.url());
    if (landed === target || (landed && !paused)) return;
    if (paused) continue;
    if (retried) throw new Error('LinkedIn did not open this profile');
    retried = true;
  }
}

async function visitProfile(page, profile, ctx) {
  for (let restarts = 0; restarts <= MAX_RESTARTS; restarts++) {
    const retriggered = ctx.inviteTriggered;
    const wasUnconfirmed = ctx.isUnconfirmed;
    await openProfile(page, profile, ctx);
    const outcome = await processSingleProfile(page, profile, ctx);
    if (outcome.state === 'restart') {
      await ensureAuthenticated(page, ctx);
      continue;
    }
    // It was not Pending before our click, so this is the invitation we sent before the pause.
    if (outcome.state === 'already_pending' && retriggered) return SENT_OUTCOME;
    // This visit could not tell what became of the click before the pause.
    if (outcome.state === 'failed' && wasUnconfirmed && ctx.isUnconfirmed) return UNCONFIRMED_OUTCOME;
    return outcome;
  }
  return ctx.isUnconfirmed ? UNCONFIRMED_OUTCOME : failed('LinkedIn kept interrupting this profile');
}

/**
 * Step 2: Sequentially visits selected profiles, sends blank connection requests only,
 * persists each outcome immediately via `onProfileComplete`, and spaces requests with
 * interruptible randomized delays. `waitScale` multiplies every wait; only tests lower it.
 */
export async function runConnectBatch(
  page,
  { profiles, minDelaySec = 15, maxDelaySec = 45 },
  { signal, emit, requestManualAttention, onProfileComplete, waitScale = 1 }
) {
  let sentCount = 0;
  let failedCount = 0;
  let finalStatus = 'completed';
  let abortReason = null;
  log.info('Starting connect batch', { total: profiles.length, minDelaySec, maxDelaySec });

  for (let i = 0; i < profiles.length; i++) {
    if (signal?.aborted) {
      finalStatus = 'aborted';
      abortReason = 'Stopped by user';
      break;
    }

    if (page.isClosed()) {
      finalStatus = 'aborted';
      abortReason = WINDOW_CLOSED_REASON;
      break;
    }

    const profile = profiles[i];

    emit('send_progress', {
      index: i + 1,
      total: profiles.length,
      profileUrl: profile.profileUrl,
      name: profile.name,
      state: 'visiting',
      errorReason: null,
      sentCount,
      failedCount,
    });

    let outcome;
    const visit = {
      signal,
      requestManualAttention,
      waitScale,
      names: [],
      inviteTriggered: false,
      isUnconfirmed: false,
    };
    try {
      outcome = await visitProfile(page, profile, visit);
    } catch (err) {
      if (err.name === 'AbortError' || signal?.aborted) {
        finalStatus = 'aborted';
        abortReason = 'Stopped by user';
      } else if (await isWindowGone(page, err)) {
        finalStatus = 'aborted';
        abortReason = WINDOW_CLOSED_REASON;
      }
      // Profiles that were not tried must not be saved as failed, but a click that may have sent must be.
      if (finalStatus === 'aborted' && !visit.isUnconfirmed) break;
      log.warn('Profile visit broke off', {
        profileUrl: profile.profileUrl,
        isUnconfirmed: visit.isUnconfirmed,
        error: err.message,
      });
      outcome = visit.isUnconfirmed ? UNCONFIRMED_OUTCOME : failed(err.message.split('\n')[0].slice(0, 200));
    }

    if (outcome.state === 'rate_limited') {
      finalStatus = 'rate_limited';
      abortReason = outcome.errorReason || 'LinkedIn weekly invitation limit reached';
      log.warn('Weekly invitation limit detected — halting batch', {
        index: i + 1,
        total: profiles.length,
        name: profile.name,
        profileUrl: profile.profileUrl,
      });
      emit('send_progress', {
        index: i + 1,
        total: profiles.length,
        profileUrl: profile.profileUrl,
        name: profile.name,
        state: 'failed',
        errorReason: abortReason,
        sentCount,
        failedCount,
      });
      break;
    }

    if (outcome.state === 'sent') sentCount++;
    if (outcome.state === 'failed') failedCount++;
    log.info('Profile processed', {
      index: i + 1,
      total: profiles.length,
      name: profile.name,
      profileUrl: profile.profileUrl,
      state: outcome.state,
      errorReason: outcome.errorReason || null,
    });

    // Persist immediately BEFORE waiting for the next profile (ADR-007).
    try {
      await onProfileComplete({
        profile,
        state: outcome.state,
        errorReason: outcome.errorReason || null,
        mayBeSent: Boolean(outcome.mayBeSent),
      });
    } catch (err) {
      // Sending more invitations that cannot be recorded would lose them; keep the counts so far.
      log.error('Could not save profile outcome — halting batch', {
        profileUrl: profile.profileUrl,
        state: outcome.state,
        error: err.message,
      });
      finalStatus = 'failed';
      abortReason = `Stopped because the result for ${profile.name || profile.profileUrl} (${outcome.state.replace('_', ' ')}) could not be saved: ${err.message.split('\n')[0].slice(0, 200)}`;
      break;
    }

    emit('send_progress', {
      index: i + 1,
      total: profiles.length,
      profileUrl: profile.profileUrl,
      name: profile.name,
      state: outcome.state,
      errorReason: outcome.errorReason || null,
      sentCount,
      failedCount,
    });

    const isLast = i === profiles.length - 1;
    if (isLast || finalStatus !== 'completed') break;

    const nextProfileName = profiles[i + 1].name;
    const isShortSkip = outcome.state === 'already_pending' || outcome.state === 'already_connected';
    const delaySec = isShortSkip ? randomIntInclusive(2, 4) : randomIntInclusive(minDelaySec, maxDelaySec);
    log.debug('Waiting before next profile', { delaySec, nextProfileName, isShortSkip });

    try {
      await interruptibleDelay(
        delaySec,
        signal,
        (remainingSec, totalDelaySec) => {
          emit('delay_tick', { remainingSec, totalDelaySec, nextProfileName });
        },
        1000 * waitScale
      );
    } catch (err) {
      if (err.name === 'AbortError' || signal?.aborted) {
        finalStatus = 'aborted';
        abortReason = 'Stopped by user';
        break;
      }
      throw err;
    }
  }

  log.info('Connect batch finished', { status: finalStatus, abortReason, sentCount, failedCount });
  return { status: finalStatus, abortReason, sentCount, failedCount };
}
