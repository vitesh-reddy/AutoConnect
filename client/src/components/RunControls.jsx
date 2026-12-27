import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { stopLabel } from '../pages/lib/runView.js';

/** Stops the active run. The second click of a double click elsewhere never lands on it (`data-stops`). */
export function StopButton({ actions }) {
  const { job } = useWorkbench();
  return (
    <button type="button" className="b" data-stops onClick={actions.stop}>
      {actions.pending === 'stop' ? 'Stopping…' : stopLabel(job?.type)}
    </button>
  );
}

/** Resume, while a run is paused, and Stop. `actions` comes from `useRunActions`, which also holds the error. */
export default function RunControls({ actions }) {
  const { needsAttention } = useWorkbench();
  return (
    <>
      {needsAttention && (
        <button type="button" className="b main" onClick={actions.resume}>
          {actions.pending === 'resume' ? 'Resuming…' : 'Resume'}
        </button>
      )}
      <StopButton actions={actions} />
    </>
  );
}
