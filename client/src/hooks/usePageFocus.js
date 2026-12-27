import { useEffect, useRef } from 'react';
import { hasLostFocus } from '../lib/focus.js';
import { focusOpenDialog } from './useDialog.js';

const SETTLE_MS = 60; // Lets a page that has a better place for the focus go first.

/** On Activity the title is what the run does or did (`data-lead`), because "Activity" says nothing about it. */
function focusTitle(options) {
  const title = document.querySelector('main [data-lead]') ?? document.querySelector('main h1');
  if (!title) return;
  title.tabIndex = -1;
  title.focus(options);
}

/** After a page change the focus goes to the title, so that it is read out and Tab goes on from there. */
export function useTitleFocus(pathname) {
  const shownRef = useRef(pathname);
  useEffect(() => {
    if (shownRef.current === pathname) return;
    shownRef.current = pathname;
    focusTitle({ preventScroll: true }); // The page is at its top already, or where Back left it.
  }, [pathname]);
}

/**
 * The last resort when a pressed control disappears: the focus goes to the open dialog, or else to the title. A control
 * that was only disabled for a while gets it back. Focus that the user took away by clicking elsewhere never returns.
 */
export function useFocusKeeper() {
  useEffect(() => {
    let last = null;
    let wasDisabled = false;
    let isKeyboard = false;
    let timer = null;

    const keepFocus = () => {
      const isBusy = document.querySelector('[aria-busy="true"]'); // Its end changes the page too, and brings us back here.
      if (!last || isBusy || !hasLostFocus()) return;
      if (last.isConnected && !last.disabled) {
        if (wasDisabled) last.focus({ preventScroll: true });
      } else if (!focusOpenDialog()) {
        focusTitle({ preventScroll: !isKeyboard }); // Under a mouse the page must not jump.
      }
    };
    const onFocus = (e) => {
      last = e.target;
      wasDisabled = false;
    };
    const onKeyDown = () => {
      isKeyboard = true;
    };
    const onPointerDown = (e) => {
      isKeyboard = false;
      if (last && !last.contains(e.target)) last = null;
    };
    const observer = new window.MutationObserver(() => {
      if (last?.disabled) wasDisabled = true;
      clearTimeout(timer);
      timer = setTimeout(keepFocus, SETTLE_MS);
    });

    document.addEventListener('focusin', onFocus);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['disabled', 'aria-busy'] });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);
}
