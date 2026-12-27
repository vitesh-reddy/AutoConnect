/** True when Playwright failed because the window, tab or browser process is gone. */
export function isBrowserClosedError(err) {
  return /has been closed|target closed|browser closed|target crashed|page crashed|browser has disconnected/i.test(
    err?.message || ''
  );
}

/** A closing window can first surface as a plain navigation error, so ask the page itself. */
export async function isWindowGone(page, err) {
  if (page.isClosed() || isBrowserClosedError(err)) return true;
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, 1000);
  });
  await Promise.race([page.evaluate('0').catch(() => {}), timeout]);
  clearTimeout(timer);
  return page.isClosed();
}

/** Tries each selector in order and returns the first visible match, or null when the time is up. */
export async function findFirstVisible(scope, selectorList, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;

  while (true) {
    for (const selector of selectorList) {
      try {
        const candidate = scope.locator(selector).first();
        if ((await candidate.count()) > 0 && (await candidate.isVisible())) {
          return candidate;
        }
      } catch (err) {
        // Ignore transient detachment while checking fallbacks, but not a closed window:
        // that would read as "button not found" for every remaining profile.
        if (isBrowserClosedError(err)) throw err;
      }
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(150, remaining)));
  }

  return null;
}
