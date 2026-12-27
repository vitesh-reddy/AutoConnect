import { JSDOM } from 'jsdom';

export const { window } = new JSDOM('<!doctype html><div id="root"></div>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});
window.scrollTo = () => {}; // jsdom only logs "not implemented".

// React, Testing Library and the app read these as globals. Defined, not assigned: newer Node versions have their own
// `navigator` and storage, which would otherwise be used instead of the page's.
for (const name of ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'getComputedStyle']) {
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
}
