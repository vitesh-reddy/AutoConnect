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

/** What LinkedIn wants from the user before it goes on: a login, a security check or a captcha. Null when nothing. */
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
 * Pauses the run until the user has dealt with a login or a security check and pressed Resume. Returns whether it
 * paused: the user may have left the browser on any page, so the caller must then go back to where it was.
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

    // LinkedIn may still be redirecting.
    await page.waitForTimeout(800 * waitScale);
    log.debug('Re-checking page after manual resume', { page: pageKind(page.url()) });
  }
}
