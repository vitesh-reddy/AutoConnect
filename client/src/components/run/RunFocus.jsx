import { useEffect, useRef } from 'react';
import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { hasLostFocus } from '../../lib/focus.js';

/**
 * A pressed button often disappears when a run starts, pauses or ends. This moves its focus to the first of `headings`
 * (refs) that the screen size shows. Focus that is still somewhere, or was never on the page, does not move.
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
      current?.focus(); // Does nothing on a hidden heading.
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
