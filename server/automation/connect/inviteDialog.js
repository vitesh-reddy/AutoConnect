import { createLogger } from '../../utils/logger.js';
import { normalizeLinkedInUrl } from '../../utils/normalizeUrl.js';
import { detectCheckpoint, isAuthGateUrl } from '../checkpoint.js';
import { SELECTORS } from '../selectors.js';
import { isSamePerson } from './connectControl.js';
import { orElse, poll, readNotices, trackNew, visibleHandles } from './elements.js';
import {
  EMAIL_VERIFY_RE,
  LIMIT_RE,
  NEAR_LIMIT_RE,
  NOT_SENT_RE,
  PENDING_RE,
  SENT_CONFIRMATION_RE,
} from './inviteWords.js';
import { EMAIL_OUTCOME, LIMIT_OUTCOME, RESTART, SENT_OUTCOME, UNCONFIRMED_OUTCOME, failed } from './outcomes.js';
import { findTopCard, isPendingOnCard } from './profileCard.js';

const log = createLogger('connect');

/** What to do with a dialog, from its buttons and its text. A reached limit goes before anything it still offers. */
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
 * Waits for LinkedIn's answer after Send was clicked in `surface`: the dialog, or the button itself when the invite
 * page has no dialog.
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
export async function closeLimitWarning(page, ctx) {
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
 * Uses the target's own Connect control. An invite link, such as `/preload/custom-invite/?vanityName=…`, is opened by
 * its address, because a click on it does not always open the invite page.
 */
export async function sendInvite(page, { el, href }, profile, ctx) {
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
