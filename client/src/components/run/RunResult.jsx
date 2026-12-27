import { formatDateTime, runStatus } from '../../lib/format.js';
import { resultMessage } from '../../lib/runResult.js';

/** What came of the last run. `children` are the buttons for what to do next. */
export default function RunResult({ result, title, headingRef, query, children }) {
  const message = resultMessage(result);
  const ended = `${result.status === 'completed' ? 'Finished' : 'Ended'} ${formatDateTime(result.endedAt)}.`;
  return (
    <section className="panel" aria-label="Last run">
      <div>
        <h2 ref={headingRef} tabIndex={-1} data-lead>
          {title}
        </h2>
        {message && <p className={runStatus(result.status).isProblem ? 'error' : ''}>{message}</p>}
        <p className="hint">{[query && `${query}.`, ended].filter(Boolean).join(' ')}</p>
      </div>
      <div className="line">{children}</div>
    </section>
  );
}
