import { useEffect, useRef, useState } from 'react';
import { useWorkbench } from '../context/WorkbenchContext.jsx';

/**
 * Resume and stop for the active run, and `attempt` for a page's own actions, with one waiting state and one error text
 * for all. The error goes away once the run it was about has changed.
 */
export function useRunActions() {
  const { job, resumeActiveJob, abortActiveJob } = useWorkbench();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const waitingRef = useRef('');

  useEffect(() => setError(''), [job]);

  // Buttons stay enabled while they wait: disabling the one just pressed would drop the keyboard focus.
  // Stop waits for nothing but another stop, and the answer of an action that it overtakes is ignored.
  const attempt = async (name, failure, action) => {
    if (waitingRef.current && (name !== 'stop' || waitingRef.current === 'stop')) return;
    waitingRef.current = name;
    setPending(name);
    setError('');
    let problem = '';
    try {
      await action();
    } catch (err) {
      problem = `${failure}: ${err.message}`;
    }
    if (waitingRef.current !== name) return;
    waitingRef.current = '';
    setPending('');
    setError(problem);
  };

  return {
    pending,
    error,
    attempt,
    resume: () => attempt('resume', 'Could not resume', resumeActiveJob),
    stop: () => attempt('stop', `Could not stop the ${job?.type === 'sync' ? 'sync' : 'run'}`, abortActiveJob),
  };
}
