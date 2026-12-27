import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useOutletContext } from 'react-router-dom';
import { isRunShownOn } from '../context/jobState.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { runShare, runText } from '../pages/lib/runView.js';
import { useHeightVariable } from '../pages/lib/useHeightVariable.js';
import RunControls, { StopButton } from './RunControls.jsx';

/** How much is done. The words next to it say the same, so it is only for the eye. */
export function ProgressBar({ done, total }) {
  if (!total) return null;
  return (
    <span className="used" aria-hidden="true">
      <i style={{ width: `${Math.min(100, (done / total) * 100)}%` }} />
    </span>
  );
}

/**
 * The active run on its own page: what happens now (`children`), how far it is and Stop. `note` says what stopping
 * leaves behind. A paused run has its buttons in `RunAttention`.
 */
export function RunPanel({ headingRef, leads, title, query, sentence, detail, note, actions, children }) {
  const run = useWorkbench();
  const isPaused = Boolean(run.needsAttention);
  const panelRef = useRef(null);
  useHeightVariable(panelRef, '--panel');
  return (
    <section ref={panelRef} className="panel run-now" aria-label="Current run">
      <div className="panel-top">
        <div>
          <h2 ref={headingRef} tabIndex={-1} data-lead={leads}>
            {title}
          </h2>
          {query && <p className="quiet">{query}</p>}
        </div>
        {!isPaused && <StopButton actions={actions} />}
      </div>
      {!isPaused && children}
      <ProgressBar {...runShare(run)} />
      <div>
        {sentence && <p>{sentence}</p>}
        {detail && <p className="hint">{detail}</p>}
      </div>
      <p className="hint">{isPaused ? 'The run waits here until you resume it.' : note}</p>
    </section>
  );
}

/**
 * What a run needs from you, along the bottom of the window at every width: the reason for a pause with Resume
 * and Stop, or why the last action failed. A run that belongs to another page has the dock for that. The page's own status line announces the pause, so this does not.
 */
export function RunAttention({ actions }) {
  const run = useWorkbench();
  const { barSlot } = useOutletContext();
  const { pathname } = useLocation();
  if (!barSlot) return null;

  if (run.job && run.needsAttention && isRunShownOn(pathname, run.job)) {
    const { title, detail } = runText(run);
    return createPortal(
      <section className="dock need" aria-label="Paused run">
        <div>
          <p>
            <b>{title}</b> {detail}
          </p>
          {actions.error && <p role="alert">{actions.error}</p>}
        </div>
        <div className="acts">
          <RunControls actions={actions} />
        </div>
      </section>,
      barSlot
    );
  }
  if (!actions.error) return null;
  return createPortal(
    <div className="dock need">
      <p role="alert">{actions.error}</p>
    </div>,
    barSlot
  );
}
