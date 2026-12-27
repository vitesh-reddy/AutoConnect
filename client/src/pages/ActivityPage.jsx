import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import LastRun from '../components/activity/LastRun.jsx';
import RunNow from '../components/activity/RunNow.jsx';
import WorkPage from '../components/layout/WorkPage.jsx';
import RunFocus from '../components/run/RunFocus.jsx';
import { RunAttention } from '../components/run/RunPanel.jsx';
import RunPeople from '../components/run/RunPeople.jsx';
import RunSummary from '../components/run/RunSummary.jsx';
import ConfirmModal from '../components/ui/ConfirmModal.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { useRunActions } from '../hooks/useRunActions.js';
import { announcementFor, sendRows } from '../lib/activityText.js';
import { noteOutcomeTime } from '../lib/outcomeTimes.js';
import { resultTitle } from '../lib/runResult.js';
import { allStagedRows, hasStagedRows, leavesReview, stagedPeople } from '../lib/stagedQueue.js';

const PAST_RUNS_SHOWN = 5;

export default function ActivityPage() {
  const navigate = useNavigate();
  const workbench = useWorkbench();
  const { job, sendProgress, sendLog, lastJobDone, lastFetchPayload, startFetchJob, recentRuns } = workbench;
  const { reviewData, hasUnsavedDecisions, discardQueue, resetSearchForm } = workbench;
  const actions = useRunActions();
  const [pendingDiscard, setPendingDiscard] = useState(null); // 'new' | 'retry' | null
  const titleRef = useRef(null);

  const previousProgressRef = useRef(sendProgress);
  if (previousProgressRef.current !== sendProgress) {
    noteOutcomeTime(previousProgressRef.current, sendProgress);
    previousProgressRef.current = sendProgress;
  }

  // A run knows only names and pictures. Until it ends its people are also in Review, with their headlines.
  const inReview = new Map(allStagedRows(reviewData).map((person) => [person.profileUrl, person]));
  const batch = workbench.activeBatchProfiles;
  const run = {
    ...workbench,
    activeBatchProfiles: batch.map((person) => ({ ...(job && inReview.get(person.profileUrl)), ...person })),
  };
  const result = job ? null : lastJobDone;
  const title = result ? resultTitle(result, sendLog) : 'Nothing is running';
  const settledRows = sendRows(run).filter((row) => row.outcome || row.mark === 'open');

  const discardActions = {
    new: () => {
      discardQueue();
      resetSearchForm();
      navigate('/search');
    },
    retry: () => actions.attempt('retry', 'Could not retry the search', () => startFetchJob(lastFetchPayload)),
  };
  // Both actions clear the staged Review queue, so they ask first even when every choice in it is saved.
  const confirmThenRun = (action) => {
    if (hasStagedRows(reviewData)) setPendingDiscard(action);
    else discardActions[action]();
  };

  return (
    <RunFocus headings={[titleRef]}>
      <p role="status" className="vh">
        {announcementFor(run, result, title)}
      </p>
      <WorkPage>
        <div className="head">
          <h1>Activity</h1>
          <p className="sub">Follow a search, a sync or your invites while they run.</p>
        </div>
        {job ? (
          <RunNow
            run={run}
            isFromReview={job.type === 'send' && batch.some((person) => inReview.has(person.profileUrl))}
            actions={actions}
            headingRef={titleRef}
          />
        ) : (
          <>
            <LastRun
              result={result}
              title={title}
              headingRef={titleRef}
              isRetrying={actions.pending === 'retry'}
              onRetry={() => confirmThenRun('retry')}
              onNewSearch={() => confirmThenRun('new')}
            />
            {settledRows.length > 0 && (
              <>
                <h2>People in your last run</h2>
                <RunPeople rows={settledRows} run={run} label="People in your last run" />
              </>
            )}
            {recentRuns.length > 0 && (
              <>
                <div className="split">
                  <h2>Past runs</h2>
                  <Link className="b small" to="/history">
                    Open History
                  </Link>
                </div>
                <ul role="list" className="lines">
                  {recentRuns.slice(0, PAST_RUNS_SHOWN).map((past) => (
                    <RunSummary key={past._id} run={past} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </WorkPage>
      <RunAttention actions={actions} />
      <ConfirmModal
        isOpen={pendingDiscard !== null}
        title={pendingDiscard === 'retry' ? 'Retry this search?' : 'Start a new search?'}
        description={leavesReview(stagedPeople(reviewData), hasUnsavedDecisions)}
        confirmLabel={pendingDiscard === 'retry' ? 'Retry search' : 'New search'}
        onCancel={() => setPendingDiscard(null)}
        onConfirm={() => {
          setPendingDiscard(null);
          discardActions[pendingDiscard]();
        }}
      />
    </RunFocus>
  );
}
