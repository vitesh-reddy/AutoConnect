import {
  SELECTORS,
  LIMIT_RE,
  PENDING_RE,
  EMAIL_VERIFY_RE,
  SENT_CONFIRMATION_RE,
  findFirstVisible,
} from './selectors.js';
import { ensureAuthenticated } from './checkpoint.js';
import { interruptibleDelay, randomIntInclusive, createAbortError } from './delay.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('connect');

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

async function dismissModal(page, modal) {
  const closeBtn = await findFirstVisible(modal, SELECTORS.modalDismiss, 1000);
  if (closeBtn) {
    await closeBtn.click().catch(() => {});
  } else {
    await page.keyboard.press('Escape').catch(() => {});
  }
  await modal.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
}

async function checkPostClickOutcome(page, modal, clickedButton = null) {
  const deadline = Date.now() + 6000;
  let uiDismissed = false;

  while (Date.now() < deadline) {
    const bodyText = await page.locator('body').innerText().catch(() => '');
    if (LIMIT_RE.test(bodyText)) {
      return { state: 'rate_limited', errorReason: 'Weekly invitation limit reached' };
    }
    if (modal) {
      const visible = await modal.isVisible().catch(() => false);
      if (!visible) {
        uiDismissed = true;
        break;
      }
    } else {
      if (SENT_CONFIRMATION_RE.test(bodyText)) {
        return { state: 'sent', errorReason: null };
      }
      if (clickedButton) {
        const btnVisible = await clickedButton.isVisible().catch(() => false);
        if (!btnVisible) {
          uiDismissed = true;
          break;
        }
      }
    }
    await page.waitForTimeout(300);
  }

  const finalText = await page.locator('body').innerText().catch(() => '');
  if (LIMIT_RE.test(finalText)) {
    return { state: 'rate_limited', errorReason: 'Weekly invitation limit reached' };
  }
  if (uiDismissed || SENT_CONFIRMATION_RE.test(finalText)) {
    return { state: 'sent', errorReason: null };
  }
  return { state: 'failed', errorReason: 'Send confirmation timed out' };
}

async function handleInviteDialogOrConfirm(page) {
  const modal = await findFirstVisible(page, SELECTORS.inviteModal, 5000);
  const scope = modal || page;

  // Even if no dialog wrapper matched (e.g. /preload/custom-invite/ page markup changes),
  // look for the Send without a note / Send button directly on the page.
  const swnBtn = await findFirstVisible(scope, SELECTORS.sendWithoutNote, modal ? 1500 : 1200);
  const sendBtn = swnBtn ? null : await findFirstVisible(scope, SELECTORS.sendButtonModal, modal ? 1000 : 800);
  const emailInput = await findFirstVisible(scope, SELECTORS.emailVerificationInput, 300);
  const bodyText = modal
    ? await modal.innerText().catch(() => '')
    : await page.locator('body').innerText().catch(() => '');

  if (!modal && !swnBtn && !sendBtn && !emailInput) {
    if (LIMIT_RE.test(bodyText)) {
      return { state: 'rate_limited', errorReason: 'Weekly invitation limit reached' };
    }
    if (EMAIL_VERIFY_RE.test(bodyText)) {
      return { state: 'failed', errorReason: 'Email verification required' };
    }
    // Some LinkedIn profiles send directly without an interstitial modal and flip to Pending.
    const pendingNow = await findFirstVisible(page, SELECTORS.primaryPending, 1500);
    if (pendingNow || SENT_CONFIRMATION_RE.test(bodyText)) {
      return { state: 'sent', errorReason: null };
    }
    return { state: 'failed', errorReason: 'Invitation modal did not appear' };
  }

  const decision = classifyInviteModal({
    hasSendWithoutNote: Boolean(swnBtn && (await swnBtn.isEnabled().catch(() => false))),
    hasSend: Boolean(sendBtn && (await sendBtn.isEnabled().catch(() => false))),
    hasEmailInput: Boolean(emailInput),
    bodyText,
  });
  log.debug('Classified invite modal', { hasModal: Boolean(modal), action: decision.action, errorReason: decision.errorReason || null, url: page.url() });

  if (decision.action === 'rate_limited') {
    if (modal) await dismissModal(page, modal);
    return { state: 'rate_limited', errorReason: decision.errorReason };
  }
  if (decision.action === 'email_required') {
    if (modal) await dismissModal(page, modal);
    return { state: 'failed', errorReason: decision.errorReason };
  }
  if (decision.action === 'already_pending') {
    if (modal) await dismissModal(page, modal);
    return { state: 'already_pending', errorReason: decision.errorReason };
  }
  if (decision.action === 'send_without_note') {
    await swnBtn.click({ timeout: 8000 });
    return checkPostClickOutcome(page, modal, swnBtn);
  }
  if (decision.action === 'send') {
    await sendBtn.click({ timeout: 8000 });
    return checkPostClickOutcome(page, modal, sendBtn);
  }

  if (modal) await dismissModal(page, modal);
  return { state: 'failed', errorReason: decision.errorReason };
}

/**
 * Triggers a Connect element. When it is an `<a href*="invite">` link (e.g.
 * `/preload/custom-invite/?vanityName=...`), navigates directly to the URL because
 * LinkedIn's SPA anchors reliably load the invite page that way (proven in legacy/script.js).
 */
async function triggerConnectElement(page, connectEl) {
  const href = await connectEl.getAttribute('href').catch(() => null);
  if (href && /invite/i.test(href)) {
    const inviteUrl = new URL(href, 'https://www.linkedin.com').href;
    await page.goto(inviteUrl, { waitUntil: 'load', timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(1500);
    return;
  }
  await connectEl.click({ timeout: 8000 });
}

async function processSingleProfile(page, authCtx) {
  await page.waitForTimeout(1500);

  const pageText = await page.locator('body').innerText().catch(() => '');
  if (LIMIT_RE.test(pageText)) {
    return { state: 'rate_limited', errorReason: 'Weekly invitation limit reached' };
  }

  const scope = (await findFirstVisible(page, SELECTORS.primaryActionScope, 3000)) || page;

  // 1. Check already Pending first.
  const pendingBtn = await findFirstVisible(scope, SELECTORS.primaryPending, 800);
  if (pendingBtn) {
    return { state: 'already_pending', errorReason: 'Already pending on LinkedIn' };
  }

  // 2. Direct Connect button/link in primary action bar.
  const directConnect = await findFirstVisible(scope, SELECTORS.primaryConnect, 1500);
  if (directConnect) {
    log.debug('Using direct Connect button', { url: page.url() });
    await triggerConnectElement(page, directConnect);
    if (authCtx) await ensureAuthenticated(page, authCtx);
    return handleInviteDialogOrConfirm(page);
  }

  // 3. Creator Mode / overflow: check "More" menu for Connect or Remove connection (1st-degree).
  const messageBtn = await findFirstVisible(scope, SELECTORS.primaryMessage, 600);
  const moreBtn = await findFirstVisible(scope, SELECTORS.moreButton, 1200);
  if (moreBtn) {
    await moreBtn.click({ timeout: 5000 }).catch(() => {});
    const menuScope = await findFirstVisible(page, SELECTORS.menuScope, 2000);
    if (menuScope) {
      const menuConnect = await findFirstVisible(menuScope, SELECTORS.menuConnect, 1200);
      if (menuConnect) {
        log.debug('Using More menu Connect option', { url: page.url() });
        await triggerConnectElement(page, menuConnect);
        if (authCtx) await ensureAuthenticated(page, authCtx);
        return handleInviteDialogOrConfirm(page);
      }

      const removeConn = await findFirstVisible(menuScope, SELECTORS.menuRemoveConnection, 600);
      await page.keyboard.press('Escape').catch(() => {});
      if (removeConn || messageBtn) {
        return { state: 'already_connected', errorReason: null };
      }
    } else {
      await page.keyboard.press('Escape').catch(() => {});
    }
  }

  return { state: 'failed', errorReason: 'Connect button unavailable' };
}

/**
 * Step 2: Sequentially visits selected profiles, sends blank connection requests only,
 * persists each outcome immediately via `onProfileComplete`, and spaces requests with
 * interruptible randomized delays.
 */
export async function runConnectBatch(
  page,
  { profiles, minDelaySec = 15, maxDelaySec = 45 },
  { signal, emit, requestManualAttention, onProfileComplete }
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
    try {
      await page.goto(profile.profileUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await ensureAuthenticated(page, { signal, requestManualAttention });
      // If login/checkpoint resolution landed on /feed, navigate back to the target profile.
      const slug = profile.profileUrl.split('/in/')[1] || '';
      if (!slug || !page.url().toLowerCase().includes(`/in/${slug.toLowerCase()}`)) {
        await page.goto(profile.profileUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      }
      outcome = await processSingleProfile(page, { signal, requestManualAttention });
    } catch (err) {
      if (err.name === 'AbortError' || signal?.aborted) {
        finalStatus = 'aborted';
        abortReason = 'Stopped by user';
        break;
      }
      outcome = { state: 'failed', errorReason: err.message.split('\n')[0].slice(0, 200) };
    }

    if (outcome.state === 'rate_limited') {
      finalStatus = 'rate_limited';
      abortReason = outcome.errorReason || 'LinkedIn weekly invitation limit reached';
      log.warn('Weekly invitation limit detected — halting batch', { index: i + 1, total: profiles.length, name: profile.name, profileUrl: profile.profileUrl });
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
    await onProfileComplete({
      profile,
      state: outcome.state,
      errorReason: outcome.errorReason || null,
    });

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
    if (isLast) break;

    const nextProfileName = profiles[i + 1].name;
    const isShortSkip = outcome.state === 'already_pending' || outcome.state === 'already_connected';
    const delaySec = isShortSkip
      ? randomIntInclusive(2, 4)
      : randomIntInclusive(minDelaySec, maxDelaySec);
    log.debug('Waiting before next profile', { delaySec, nextProfileName, isShortSkip });

    try {
      await interruptibleDelay(delaySec, signal, (remainingSec, totalDelaySec) => {
        emit('delay_tick', { remainingSec, totalDelaySec, nextProfileName });
      });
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
