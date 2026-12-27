import { Link } from 'react-router-dom';
import { comparisonText, readCounts } from '../../lib/connections.js';
import { formatDateTime, runStatus } from '../../lib/format.js';
import { jobPage } from '../../lib/jobState.js';

/** What the last sync found, or what a sync does. `blockedReason` says why none can start. */
export default function LastSync({ result, isKnown, blockedReason, job, headingRef }) {
  // The message of a finished sync already says how many it read.
  const counts = result?.status === 'completed' && result.message ? [] : readCounts(result);
  return (
    <section className="panel" aria-label="Last sync">
      <div>
        <h2 ref={headingRef} tabIndex={-1}>
          {result ? 'Last sync' : isKnown ? 'No sync yet' : 'Loading the last sync…'}
        </h2>
        {result?.message && <p className={runStatus(result.status).isProblem ? 'error' : ''}>{result.message}</p>}
        {result ? (
          <p className="hint">
            {[formatDateTime(result.finishedAt), ...counts.map(({ label, text }) => `${label}: ${text}`)].join('. ')}.{' '}
            {comparisonText(result)}
          </p>
        ) : (
          <p>
            Sync now opens LinkedIn and reads two pages, Sent invitations and Connections. It never sends or withdraws
            anything.
          </p>
        )}
        {blockedReason && (
          <p>
            {blockedReason} {job && <Link to={jobPage(job.type).path}>Open {jobPage(job.type).name}</Link>}
          </p>
        )}
      </div>
    </section>
  );
}
