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
  primaryActionScope: [
    'main section:has(a[href*="/preload/custom-invite"])',
    'main section:has(h1)',
    'main section:has(h2)',
    'main .pv-top-card',
    'main',
    '[role="main"]',
  ],
  primaryConnect: [
    'a[href*="/preload/custom-invite"]:visible',
    'a[href*="/preload/search-custom-invite"]:visible',
    'a[componentkey^="ConnectButtonstate:invitation:"][componentkey$="_connect"]:visible',
    'a[aria-label^="Invite " i][aria-label$=" to connect" i]:visible',
    'button[aria-label^="Invite " i][aria-label$=" to connect" i]:visible',
    'a[href*="invite"][aria-label*="connect" i]:visible',
    'button:text-is("Connect"):visible',
  ],
  primaryPending: [
    'button[aria-label^="Pending" i]:visible',
    'button:text-is("Pending"):visible',
  ],
  primaryMessage: [
    'button[aria-label^="Message " i]:visible',
    'a[aria-label^="Message " i]:visible',
    'button:text-is("Message"):visible',
  ],
  moreButton: [
    'button[aria-label="More actions"]:visible',
    'button[aria-label="More"]:visible',
    'button:text-is("More"):visible',
  ],
  menuScope: [
    '[role="menu"]:visible',
    '.artdeco-dropdown__content--is-open:visible',
    '.artdeco-dropdown__content:visible',
  ],
  menuConnect: [
    '[role="menuitem"]:has-text("Connect"):visible',
    'div[role="button"][aria-label^="Invite " i][aria-label$=" to connect" i]:visible',
    'div[role="button"]:has-text("Connect"):visible',
    'button:has-text("Connect"):visible',
    'span:text-is("Connect"):visible',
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
    '.send-invite:visible',
  ],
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
      } catch {
        // Ignore transient detachment while checking fallbacks.
      }
    }

    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  return null;
}

export const LIMIT_RE =
  /\b(weekly invitation limit|invitation limit|reached the [^.\n]{0,40}limit|too many invitations|limit reached|you've reached the limit)\b/i;
export const PENDING_RE =
  /\b(invitation (is |has been )?pending|already pending|withdraw invitation)\b/i;
export const EMAIL_VERIFY_RE =
  /\b(how do you know|enter their email|verify this member knows you|email address to connect)\b/i;
export const SENT_CONFIRMATION_RE =
  /\b(invitation sent|your invitation has been sent|invitation is pending)\b/i;
