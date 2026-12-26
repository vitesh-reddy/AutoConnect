/**
 * Centralized LinkedIn DOM selector fallback chains and verified region/company ID maps.
 * Preserves proven structure-based selectors from the legacy CLI script while isolating
 * future LinkedIn markup updates to a single module.
 */

export const GEO_REGIONS = {
  hyderabad: {
    geoUrns: ['102767464', '105556991', '90009650'],
    terms: ['hyderabad'],
  },
  bengaluru: {
    geoUrns: ['100811329', '105214831'],
    terms: ['bengaluru', 'bangalore'],
  },
  chennai: {
    geoUrns: ['106888327'],
    terms: ['chennai'],
  },
};

export const GEO_ALIASES = {
  bangalore: 'bengaluru',
};

export const COMPANY_ID_MAP = {
  google: ['1441'],
};

export const SELECTORS = {
  searchResultCards: [
    '[role="listitem"]',
    'li.reusable-search__result-container',
    'div.entity-result',
  ],
  searchProfileLink: [
    'p a[href*="/in/"]',
    'a.app-aware-link[href*="/in/"]',
    'a[href*="/in/"]',
  ],
  searchSnippet: [
    '[componentkey^="SearchResultssnippet_"] p',
    '.entity-result__summary',
  ],
  searchVerifiedBadge: [
    '[aria-label="Verified"]',
    'svg#verified-small',
    'svg#verified-medium',
  ],
  searchMutualList: ['ul[role="presentation"]', 'ul'],
  searchNextButton: [
    'button[data-testid="pagination-controls-next-button-visible"]:visible',
    'button[aria-label="Next"]:visible',
    'button.artdeco-pagination__button--next:visible',
    'button:has-text("Next"):visible',
    'a[aria-label="Next"]:visible',
  ],
  searchCompanyPill: [
    'button:has-text("Current companies"):visible',
    'button[aria-label*="Current companies" i]:visible',
    'button:has-text("Current company"):visible',
  ],
  searchCompanyInput: [
    'input[placeholder*="Add a company" i]:visible',
    'input[aria-label*="Add a company" i]:visible',
  ],
  searchTypeaheadOption: [
    '[role="listbox"] [role="option"]:visible',
    '[role="option"]:visible',
    '.basic-typeahead__selectable:visible',
  ],
  searchApplyResults: [
    'button[aria-label*="Apply current filter" i]:visible',
    'button:has-text("Show results"):visible',
  ],
  // The target's own name on its profile page. Everything the app may click hangs off the
  // section around it; a page-wide match can belong to a "People you may know" stranger.
  profileHeading: ['main h1:visible', '[role="main"] h1:visible', '.pv-top-card h1:visible'],
  profileHeadingByName: ['main h2:visible', '[role="main"] h2:visible'],
  closestSection: 'xpath=ancestor::*[self::section or contains(concat(" ", normalize-space(@class), " "), " pv-top-card ")][1]',
  // The same boundary as CSS, for use with `Element.closest`.
  cardBoundary: 'section, .pv-top-card',
  inviteLink: ['a[href*="custom-invite"]:visible'],
  // `:text-is` ignores labels nested in a child element, which is how LinkedIn renders most
  // buttons, so each exact label also needs a `:has(...)` form. Never use `:has-text("Connect")`:
  // it is a case-insensitive substring match and also matches "Remove connection".
  primaryConnect: [
    'a[href*="custom-invite"]:visible',
    'a[aria-label^="Invite " i][aria-label$=" to connect" i]:visible',
    'button[aria-label^="Invite " i][aria-label$=" to connect" i]:visible',
    'button:text-is("Connect"):visible',
    'button:has(:text-is("Connect")):visible',
  ],
  primaryPending: [
    'button[aria-label^="Pending" i]:visible',
    'a[aria-label^="Pending" i]:visible',
    'button:text-is("Pending"):visible',
    'button:has(:text-is("Pending")):visible',
  ],
  primaryFirstDegree: [
    '.distance-badge:has-text("1st"):visible',
    ':is(span, p):text-matches("^[^a-z0-9]*1st([^a-z0-9]+degree([^a-z0-9]+connection)?)?[^a-z0-9]*$", "i"):visible',
  ],
  moreButton: [
    'button[aria-label="More actions"]:visible',
    'button[aria-label="More"]:visible',
    'button:text-is("More"):visible',
    'button:has(:text-is("More")):visible',
  ],
  menuScope: [
    '[role="menu"]:visible',
    '.artdeco-dropdown__content--is-open:visible',
    '.artdeco-dropdown__content:visible',
  ],
  menuConnect: [
    'a[href*="custom-invite"]:visible',
    '[aria-label^="Invite " i][aria-label$=" to connect" i]:visible',
    ':is([role="menuitem"], [role="button"], button):text-is("Connect"):visible',
    ':is([role="menuitem"], [role="button"], button):has(:text-is("Connect")):visible',
  ],
  menuPending: [
    '[aria-label^="Pending" i]:visible',
    ':text-is("Pending"):visible',
    ':text("Withdraw invitation"):visible',
  ],
  menuRemoveConnection: [
    ':text("Remove connection"):visible',
    '[aria-label*="Remove your connection" i]:visible',
  ],
  inviteModal: [
    '[data-test-modal]:visible',
    'div.artdeco-modal--layer-default:visible',
    'div.artdeco-modal:visible',
    '[role="dialog"]:visible',
    'dialog[open]:visible',
    '.send-invite:visible',
  ],
  // Where LinkedIn itself speaks to the user, as opposed to text written by members.
  notice: [
    '[data-test-modal]:visible',
    'div.artdeco-modal:visible',
    '[role="dialog"]:visible',
    'dialog[open]:visible',
    '.send-invite:visible',
    '[role="alertdialog"]:visible',
    '[role="alert"]:visible',
    '[role="status"]:visible',
    '.artdeco-toast-item:visible',
    '.artdeco-inline-feedback:visible',
  ],
  // Chat windows are dialogs too, and hold member-written text and their own Send button.
  messagingOverlay: '[class*="msg-overlay"], [class*="msg-form"], [class*="msg-convo"]',
  sendWithoutNote: [
    'button[aria-label="Send without a note"]:visible',
    'button:has-text("Send without a note"):visible',
  ],
  sendButtonModal: [
    'button[aria-label="Send now"]:visible',
    'button[aria-label="Send invitation"]:visible',
    'button[aria-label="Send"]:visible',
    'button:text-is("Send"):visible',
  ],
  emailVerificationInput: [
    'input[type="email"]:visible',
    'input[name="email"]:visible',
    '#email:visible',
  ],
  modalDismiss: [
    'button[aria-label="Dismiss"]:visible',
    'button.artdeco-modal__dismiss:visible',
    'button[aria-label="Close"]:visible',
  ],
  captchaFrames: [
    'iframe[src*="captcha" i]:visible',
    'iframe[src*="recaptcha" i]:visible',
    'iframe[src*="arkose" i]:visible',
    'iframe[src*="challenge" i]:visible',
    '#captcha-internal:visible',
    'input#input__email_verification_pin:visible',
  ],
};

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

/**
 * Tries each selector in order and returns the first visible Locator, or null.
 * @param {import('playwright').Page|import('playwright').Locator} scope
 * @param {string[]} selectorList
 * @param {number} [timeoutMs]
 * @returns {Promise<import('playwright').Locator|null>}
 */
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

export const LIMIT_RE =
  /\b(weekly invitation limit|invitation limit|reached the [^.\n]{0,40}limit|too many invitations|limit reached|you've reached the limit)\b/i;
export const PENDING_RE =
  /\b(invitation (is |has been )?pending|already pending|withdraw invitation)\b/i;
export const EMAIL_VERIFY_RE =
  /\b(how do you know|enter their email|verify this member knows you|email address to connect)\b/i;
export const NOT_SENT_RE =
  /\b(invitation (was|could) ?not (be )?sent|(unable|failed) to (send|connect)|(couldn|can)['’]t (be )?sen[dt]|something went wrong)\b/i;
export const SENT_CONFIRMATION_RE =
  /\b(invitation sent|your invitation has been sent|invitation is pending)\b/i;
