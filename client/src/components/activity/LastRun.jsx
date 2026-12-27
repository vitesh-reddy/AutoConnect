import { Link } from 'react-router-dom';
import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { buildQueryPreview } from '../../lib/queryPreview.js';
import { hasStagedRows, stagedPeople, waitingInReview } from '../../lib/stagedQueue.js';
import RunResult from '../run/RunResult.jsx';

/** What the last run did and what to do next. Without a `result`, where to start. */
export default function LastRun({ result, title, headingRef, isRetrying, onRetry, onNewSearch }) {
  const { reviewData, activeQuery, lastFetchPayload, dbConnected, browserReady, clearLastJobDone } = useWorkbench();
  const hasQueue = hasStagedRows(reviewData);
  const newCount = reviewData?.freshProfiles?.length ?? 0;
  const isSearch = result?.type === 'fetch';
  const isNobodyNew = isSearch && result.status === 'completed' && result.summary?.freshCount === 0;
  const newSearch = (
    <button type="button" className={`b ${isNobodyNew && !hasQueue ? 'main' : ''}`} onClick={onNewSearch}>
      New search
    </button>
  );

  if (!result) {
    return (
      <section className="panel" aria-label="Current run">
        <div>
          <h2 ref={headingRef} tabIndex={-1}>
            {title}
          </h2>
          <p>
            {hasQueue
              ? waitingInReview(reviewData)
              : 'Find people to invite, choose who gets one in Review, then send.'}
          </p>
        </div>
        <div className="line">
          <Link to={hasQueue ? '/review' : '/search'} className="b main">
            {hasQueue ? 'Continue review' : 'Find people'}
          </Link>
          {hasQueue && newSearch}
        </div>
      </section>
    );
  }

  // A search started in another tab leaves this tab's own queue and query alone, so they are not about its result.
  const isOwnSearch = isSearch && newCount === (result.summary?.freshCount ?? 0);
  const canRetry = isSearch && ['aborted', 'failed'].includes(result.status) && Boolean(lastFetchPayload);
  const leadsToReview = hasQueue && ['fetch', 'send'].includes(result.type);
  const reviewLabel =
    newCount > 0
      ? `Review ${result.type === 'send' ? 'remaining ' : ''}${stagedPeople(reviewData)}`
      : 'Continue review';
  return (
    <>
      <RunResult
        result={result}
        title={title}
        headingRef={headingRef}
        query={isOwnSearch && activeQuery ? buildQueryPreview(activeQuery).title : ''}
      >
        {leadsToReview && (
          <Link to="/review" className="b main">
            {reviewLabel}
          </Link>
        )}
        {canRetry && (
          <button
            type="button"
            className={`b ${leadsToReview ? '' : 'main'}`}
            disabled={!dbConnected || !browserReady}
            onClick={onRetry}
          >
            {isRetrying ? 'Opening the browser…' : 'Retry search'}
          </button>
        )}
        {result.type === 'send' && (
          <Link to="/history" className={`b ${leadsToReview ? '' : 'main'}`}>
            View in History
          </Link>
        )}
        {result.type === 'sync' && (
          <Link to="/connections" className="b main">
            Open Connections
          </Link>
        )}
        {newSearch}
        <button type="button" className="b" onClick={clearLastJobDone}>
          Dismiss
        </button>
      </RunResult>
      {hasQueue && !leadsToReview && (
        <div className="say split">
          <span>{waitingInReview(reviewData)}</span>
          <Link to="/review" className="b small">
            Continue review
          </Link>
        </div>
      )}
    </>
  );
}
