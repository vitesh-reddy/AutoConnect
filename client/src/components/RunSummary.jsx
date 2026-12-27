import { formatDateTime, formatSearchTag, runStatus, stopReason } from '../pages/lib/format.js';
import { buildQueryPreview } from '../utils/queryPreview.js';

/** One finished batch, as a row in a list of runs. */
export default function RunSummary({ run }) {
  const { sentCount = 0, targetCount = 0, failedCount = 0, laterCount = 0, skippedCount = 0 } = run;
  const { hasAny, title } = buildQueryPreview(run.searchParams ?? {});
  const status = runStatus(run.status);
  const reason = stopReason(run.abortReason);
  const results = [
    { kind: 'sent', text: `${sentCount} of ${targetCount} sent`, n: 1 },
    { kind: 'failed', text: `${failedCount} failed`, n: failedCount },
    { kind: 'later', text: `${laterCount} saved for later`, n: laterCount },
    { kind: '', text: `${skippedCount} skipped`, n: skippedCount },
  ].filter(({ n }) => n > 0);

  return (
    <li className="run">
      <div>
        <p className="query">{hasAny ? title : formatSearchTag(run.searchParams) || 'Search not recorded'}</p>
        <p className="hint">{formatDateTime(run.startedAt)}</p>
        {status.text !== 'Finished' && (
          <p className={status.isProblem ? 'error small' : 'hint'}>
            {reason.startsWith('Stopped') ? reason : [status.text, reason].filter(Boolean).join(': ')}
          </p>
        )}
      </div>
      <p className="results">
        {results.map(({ kind, text }) => (
          <span key={text} className={`chip ${kind}`}>
            {text}
          </span>
        ))}
      </p>
    </li>
  );
}
