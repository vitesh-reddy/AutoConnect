import { isBrowserClosedError } from '../page.js';
import { SELECTORS } from '../selectors.js';

/** Resolves to `fallback` on transient DOM errors, but never hides that the window is gone. */
export async function orElse(promise, fallback) {
  try {
    return await promise;
  } catch (err) {
    if (isBrowserClosedError(err)) throw err;
    return fallback;
  }
}

/** Runs `probe` until it returns something truthy or `timeoutMs` passes. */
export async function poll(page, ctx, timeoutMs, probe) {
  const deadline = Date.now() + timeoutMs * ctx.waitScale;
  while (true) {
    const found = await probe();
    if (found) return found;
    if (Date.now() >= deadline) return null;
    await page.waitForTimeout(150 * ctx.waitScale);
  }
}

/**
 * Element handles rather than locators: a handle stays on the element that was checked, whereas a locator is resolved
 * again on click and could by then point at another person's button.
 */
export async function visibleHandles(scope, selectorList) {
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
export async function cardHandles(card, selectorList) {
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
export async function trackNew(page, selectorList) {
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
export async function readNotices(page) {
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
