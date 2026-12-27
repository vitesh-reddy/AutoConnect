import { useEffect } from 'react';

const QUICK_MS = 700;
const SAME_SPOT_PX = 24;
const GUARDED = '[data-sends], [data-stops], [data-writes], a[target="_blank"]';

/**
 * A quick second click at the same spot never sends, stops, changes a second person or opens a profile. The first one
 * may have closed a dialog or moved the list, which puts another button under the pointer. Buttons are marked with
 * `data-sends`, `data-stops` or `data-writes`. Keyboard clicks have `detail` 0 and always count. `detail` 2 and up also
 * counts when the first press was no click, because the backdrop of a dialog closes it on the press.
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
      if (!isSecond || !e.target.closest(GUARDED)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('click', onClick, true); // Before React and before any handler of the page.
    return () => document.removeEventListener('click', onClick, true);
  }, []);
}
