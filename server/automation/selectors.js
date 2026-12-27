/**
 * Every LinkedIn selector the app uses to search and invite, so that a change on LinkedIn is fixed in one file.
 * Each list goes from the most to the least reliable, and the first match counts.
 */
export const SELECTORS = {
  searchResultCards: ['[role="listitem"]', 'li.reusable-search__result-container', 'div.entity-result'],
  searchProfileLink: ['p a[href*="/in/"]', 'a.app-aware-link[href*="/in/"]', 'a[href*="/in/"]'],
  searchSnippet: ['[componentkey^="SearchResultssnippet_"] p', '.entity-result__summary'],
  searchVerifiedBadge: ['[aria-label="Verified"]', 'svg#verified-small', 'svg#verified-medium'],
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
  searchCompanyInput: ['input[placeholder*="Add a company" i]:visible', 'input[aria-label*="Add a company" i]:visible'],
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
  closestSection:
    'xpath=ancestor::*[self::section or contains(concat(" ", normalize-space(@class), " "), " pv-top-card ")][1]',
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
  menuRemoveConnection: [':text("Remove connection"):visible', '[aria-label*="Remove your connection" i]:visible'],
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
  emailVerificationInput: ['input[type="email"]:visible', 'input[name="email"]:visible', '#email:visible'],
  modalDismiss: [
    'button[aria-label="Dismiss"]:visible',
    'button.artdeco-modal__dismiss:visible',
    'button[aria-label="Close"]:visible',
    'button:text-is("Got it"):visible',
    'button:has(:text-is("Got it")):visible',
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
