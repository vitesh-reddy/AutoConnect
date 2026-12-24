import { SELECTORS, findFirstVisible } from './selectors.js';
import { createAbortError } from './delay.js';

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

/**
 * Inspects the active page for login walls, 2FA checkpoints, or visible CAPTCHA frames.
 * @param {import('playwright').Page} page
 * @returns {Promise<{reason: string, message: string}|null>}
 */
export async function detectCheckpoint(page) {
  const url = page.url();
  if (isAuthGateUrl(url)) {
    const isCheckpoint = /\/checkpoint|\/challenge/i.test(url);
    return {
      reason: isCheckpoint ? 'checkpoint_or_captcha' : 'login_required',
      message: isCheckpoint
        ? 'Action needed in Chromium: complete verification (2FA/CAPTCHA), then click Resume.'
        : 'Action needed in Chromium: sign in to LinkedIn in the browser window, then click Resume.',
    };
  }

  const captchaEl = await findFirstVisible(page, SELECTORS.captchaFrames, 200);
  if (captchaEl) {
    return {
      reason: 'captcha_frame',
      message: 'Action needed in Chromium: complete the verification challenge, then click Resume.',
    };
  }

  return null;
}

/**
 * Suspends the automation loop until the user clears login/2FA/CAPTCHA in Chromium
 * and clicks Resume, or aborts immediately on Stop Run.
 */
export async function ensureAuthenticated(page, { signal, requestManualAttention }) {
  while (true) {
    if (signal?.aborted) throw createAbortError();
    const issue = await detectCheckpoint(page);
    if (!issue) return;

    await requestManualAttention(issue);
    if (signal?.aborted) throw createAbortError();

    // Give LinkedIn a moment to finish redirecting after manual completion.
    await page.waitForTimeout(800);
  }
}
