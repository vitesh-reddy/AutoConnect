import { useEffect, useRef } from 'react';
import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { hasLostFocus } from '../../hooks/usePageFocus.js';

/**
 * A pressed button often disappears with its block when a run starts, pauses, ends or its result is dismissed. This
 * moves the focus, and the page with it, to the first of `headings` (refs) that this screen size shows: what happened.
 * It never moves focus that is still somewhere, or that was never on the page.
 */
export default function RunFocus({ headings, children }) {
  const { job, needsAttention, lastJobDone } = useWorkbench();
  const lastFocusedRef = useRef(null);
  const headingsRef = useRef(headings);
  headingsRef.current = headings;

  useEffect(() => {
    if (lastFocusedRef.current?.isConnected !== false) return;
    for (const { current } of headingsRef.current) {
      if (!hasLostFocus()) return;
      current?.focus(); // Does nothing on a heading that this screen size hides.
    }
  }, [job, needsAttention, lastJobDone]);

  return (
    <div
      style={{ display: 'contents' }}
      onFocus={(e) => {
        lastFocusedRef.current = e.target;
      }}
    >
      {children}
    </div>
  );
}
