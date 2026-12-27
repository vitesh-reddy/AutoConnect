import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { stopLabel } from '../../lib/runView.js';

/** `data-stops`: the second click of a double click never lands on it, see `useSecondClickGuard`. */
export function StopButton({ actions }) {
  const { job } = useWorkbench();
  return (
    <button type="button" className="b" data-stops onClick={actions.stop}>
      {actions.pending === 'stop' ? 'Stopping…' : stopLabel(job?.type)}
    </button>
  );
}

/** `actions` comes from `useRunActions`. */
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
