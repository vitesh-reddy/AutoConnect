import { Link, useLocation } from 'react-router-dom';
import { isRunShownOn, jobPage } from '../context/jobState.js';
import { useRunActions } from '../context/useRunActions.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { runShare, runText } from '../pages/lib/runView.js';
import RunControls from './RunControls.jsx';

/** The active run, at the bottom of every page that does not already show it in full. */
export default function RunDock() {
  const run = useWorkbench();
  const actions = useRunActions();
  const { pathname } = useLocation();
  if (!run.job || isRunShownOn(pathname, run.job)) return null;
  const page = jobPage(run.job.type);

  const { title, detail } = runText(run);
  const { done, total } = runShare(run);
  const isPaused = Boolean(run.needsAttention);
  // The key makes a new element of it, because an alert role added to an existing one is often not announced.
  return (
    <section
      key={isPaused ? 'paused' : 'running'}
      className={`dock ${isPaused ? 'need' : ''}`}
      aria-label="Current run"
      role={isPaused ? 'alert' : undefined}
    >
      <p>
        <b>{title}</b> {detail}
        {actions.error && <span className="error"> {actions.error}</span>}
      </p>
      {total > 0 && !isPaused && (
        <div className="so-far">
          <span className="used" aria-hidden="true">
            <i style={{ width: `${Math.min(100, (done / total) * 100)}%` }} />
          </span>
          {run.job.type === 'send' && (
            <span>
              {done} of {total} done
            </span>
          )}
        </div>
      )}
      <div className="acts">
        <Link className="b" to={page.path}>
          Open {page.name}
        </Link>
        <RunControls actions={actions} />
      </div>
    </section>
  );
}
