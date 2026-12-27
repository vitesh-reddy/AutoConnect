import { useEffect } from 'react';

const QUICK_MS = 700;
const SAME_SPOT_PX = 24;

/**
 * A quick second click at the same spot never sends an invite and never stops a run. The first one may have closed a
 * dialog, opened a page or moved the list, which puts a button marked `data-sends` or `data-stops` where the pointer
 * already is. Keyboard clicks (`detail` 0) always count. The browser counts presses (`detail` 2 and up) also when the
 * first one was no click, because the backdrop of a dialog closes it as soon as it is pressed.
 */
export function useSecondClickGuard() {
  useEffect(() => {
    let last = null;
    const onClick = (e) => {
      if (e.detail === 0) return;
      const isSecond =
        e.detail > 1 ||
        (last &&
          e.timeStamp - last.timeStamp < QUICK_MS &&
          Math.hypot(e.clientX - last.clientX, e.clientY - last.clientY) < SAME_SPOT_PX);
      last = e;
      if (!isSecond || !e.target.closest('[data-sends], [data-stops]')) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('click', onClick, true); // Before React and before any handler of the page.
    return () => document.removeEventListener('click', onClick, true);
  }, []);
}
