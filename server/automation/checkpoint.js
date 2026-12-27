import { createLogger } from '../utils/logger.js';
import { createAbortError } from './delay.js';
import { findFirstVisible } from './page.js';
import { SELECTORS } from './selectors.js';

const log = createLogger('checkpoint');

const AUTH_GATE_PREFIXES = ['/login', '/uas/login', '/checkpoint', '/authwall', '/challenge'];

export function isAuthGateUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const p = parsed.pathname.toLowerCase();
    return AUTH_GATE_PREFIXES.some((prefix) => p.startsWith(prefix));
  } catch {
    return false;
  }
}

/** First part of the path only: while signing in the user can open anyone's profile, and that must not reach the log. */
function pageKind(rawUrl) {
  try {
    return `/${new URL(rawUrl).pathname.split('/')[1]}`;
  } catch {
    return 'unknown';
  }
}

/**
 * Inspects the active page for login walls, 2FA checkpoints, or visible CAPTCHA frames.
 * @param {import('playwright').Page} page
 * @param {number} [waitScale] Multiplies waits; only tests lower it.
 * @returns {Promise<{reason: string, message: string}|null>}
 */
export async function detectCheckpoint(page, waitScale = 1) {
  const url = page.url();
  if (isAuthGateUrl(url)) {
    const isCheckpoint = /\/checkpoint|\/challenge/i.test(url);
    return {
      reason: isCheckpoint ? 'checkpoint_or_captcha' : 'login_required',
      message: isCheckpoint
        ? 'Complete verification (2FA/CAPTCHA) in the LinkedIn window, then click Resume.'
        : 'Sign in to LinkedIn in the LinkedIn window, then click Resume.',
    };
  }

  const captchaEl = await findFirstVisible(page, SELECTORS.captchaFrames, 200 * waitScale);
  if (captchaEl) {
    return {
      reason: 'captcha_frame',
      message: 'Complete the verification challenge in the LinkedIn window, then click Resume.',
    };
  }

  return null;
}

/**
 * Suspends the automation loop until the user clears login/2FA/CAPTCHA in Chromium
 * and clicks Resume, or aborts immediately on Stop Run.
 * @returns {Promise<boolean>} Whether it paused. The user may have left the browser on any page
 *   while signing in, so after a pause the caller must go back to where it was (REQ-F16).
 */
export async function ensureAuthenticated(page, { signal, requestManualAttention, waitScale = 1 }) {
  let paused = false;
  while (true) {
    if (signal?.aborted) throw createAbortError();
    const issue = await detectCheckpoint(page, waitScale);
    if (!issue) return paused;

    log.warn('Checkpoint detected', { reason: issue.reason, page: pageKind(page.url()) });
    paused = true;
    await requestManualAttention(issue);
    if (signal?.aborted) throw createAbortError();

    // Give LinkedIn a moment to finish redirecting after manual completion.
    await page.waitForTimeout(800 * waitScale);
    log.debug('Re-checking page after manual resume', { page: pageKind(page.url()) });
  }
}
