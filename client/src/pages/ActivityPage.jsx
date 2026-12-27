import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import WorkPage from '../components/layout/WorkPage.jsx';
import RunFocus from '../components/run/RunFocus.jsx';
import { RunAttention, RunPanel } from '../components/run/RunPanel.jsx';
import RunPeople, { noteOutcomeTime } from '../components/run/RunPeople.jsx';
import RunResult, { resultMessage, resultTitle } from '../components/run/RunResult.jsx';
import RunSummary from '../components/run/RunSummary.jsx';
import ConfirmModal from '../components/ui/ConfirmModal.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { useRunActions } from '../hooks/useRunActions.js';
import { attentionText, syncAnnouncement, syncProgressView } from '../lib/connections.js';
import { buildQueryPreview } from '../lib/queryPreview.js';
import { batchRows, batchSize, countOf, runTitle } from '../lib/runView.js';
import { hasStagedRows } from '../lib/stagedQueue.js';

const STOP_NOTE = {
  fetch: 'Nothing is sent during a search.',
  sync: 'What is found so far is already saved.',
};

/** One row per person of the send, or per outcome when only those are known. */
function sendRows(run) {
  const { activeBatchProfiles, sendLog } = run;
  return batchRows({
    ...run,
    activeBatchProfiles: activeBatchProfiles.length > 0 ? activeBatchProfiles : sendLog.toReversed(),
  });
}

const REVIEW_LISTS = ['freshProfiles', 'previouslyLater', 'previouslySkipped'];

function sendTally(run) {
  const count = (state) => run.sendLog.filter((item) => item.state === state).length;
  const leftOut = sendRows(run).filter((row) => row.mark === 'open').length;
  return [
    [count('sent'), 'sent'],
    [count('failed'), 'failed'],
    [count('already_connected'), 'already connected'],
    [count('already_pending'), 'already invited'],
    [leftOut, 'left out'],
    [Math.max(0, batchSize(run) - run.sendLog.length - (run.sendProgress ? 0 : leftOut)), 'to go'],
  ]
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(', ');
}

function fetchSentence({ collected, target, page }) {
  if (page === 0) return 'Opening the browser.';
  if (collected >= target) return `${collected} found.`;
  // Progress arrives once a page has been read, and the next one is opened right after.
  return (
    `${collected} found so far, reading page ${page + 1}. ` +
    `It stops at ${countOf(target, 'person', 'people')}, or sooner if LinkedIn runs out.`
  );
}

function runSentence(run) {
  if (run.job.type === 'fetch') return fetchSentence(run.fetchProgress);
  if (run.job.type === 'sync')
    return run.syncProgress ? syncProgressView(run.syncProgress).people : 'Opening the browser.';
  return sendTally(run);
}

/** The same search as a heading, when the run was started for one. */
function runQuery({ job, activeQuery, lastFetchPayload }) {
  const search = [activeQuery, lastFetchPayload].find((s) => s?.queryPreview && s.queryPreview === job.label);
  return search ? buildQueryPreview(search).title : '';
}

/** What happens this second, the largest line of a running panel. A search and a sync say it in their own sentence. */
function NowLine({ run: { job, reconnecting, sendProgress, delayTick, sendLog } }) {
  if (reconnecting) return <p className="now">Reconnecting to the run.</p>;
  if (job.type !== 'send') return null;
  if (sendProgress?.state === 'visiting') {
    return (
      <p className="now">
        Inviting <b>{sendProgress.name}</b> now
      </p>
    );
  }
  if (delayTick) {
    return (
      <p className="now">
        Next invite in <b>{countOf(delayTick.remainingSec, 'second')}</b>, to <b>{delayTick.nextProfileName}</b>
      </p>
    );
  }
  if (!sendProgress) return <p className="now">Opening the browser.</p>;
  return sendLog.length >= sendProgress.total && <p className="now">Finishing the run.</p>;
}

/** Told once at the start, at a pause and at the end. The countdown and the tallies are not announced. */
function announcementFor({ job, needsAttention }, result, title) {
  if ((job ?? result)?.type === 'sync') return syncAnnouncement({ isSyncing: Boolean(job), needsAttention, result });
  if (job && needsAttention) return `Run paused. ${attentionText(needsAttention)}`;
  if (job) return job.type === 'fetch' ? 'The search is running.' : 'Invites are being sent.';
  return result ? [`${title}.`, resultMessage(result)].filter(Boolean).join(' ') : '';
}

export default function ActivityPage() {
  const navigate = useNavigate();
  const workbench = useWorkbench();
  const {
    job,
    sendProgress,
    syncProgress,
    sendLog,
    lastJobDone,
    clearLastJobDone,
    lastFetchPayload,
    startFetchJob,
    discardQueue,
    resetSearchForm,
    reviewData,
    activeQuery,
    dirtyDecisions,
    recentRuns,
    dbConnected,
    browserReady,
  } = workbench;
  // A run knows only names and pictures. Until it ends its people are also in Review, with their headlines.
  const inReview = new Map(
    REVIEW_LISTS.flatMap((list) => reviewData?.[list] ?? []).map((person) => [person.profileUrl, person])
  );
  const run = {
    ...workbench,
    activeBatchProfiles: workbench.activeBatchProfiles.map((person) => ({
      ...(job && inReview.get(person.profileUrl)),
      ...person,
    })),
  };
  const actions = useRunActions();
  const [pendingDiscard, setPendingDiscard] = useState(null); // 'new' | 'retry' | null
  const titleRef = useRef(null);

  const previousProgressRef = useRef(sendProgress);
  if (previousProgressRef.current !== sendProgress) {
    noteOutcomeTime(previousProgressRef.current, sendProgress);
    previousProgressRef.current = sendProgress;
  }

  const hasStagedProfiles = hasStagedRows(reviewData);
  const remainingCount = reviewData?.freshProfiles?.length ?? 0;
  // Review can hold only people from earlier searches, who are not in the count.
  const stagedPeople = remainingCount > 0 ? countOf(remainingCount, 'person', 'people') : 'Your last search';

  const waitingText = `${stagedPeople} ${remainingCount > 1 ? 'are' : 'is'} waiting in Review.`;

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
    if (hasStagedProfiles) setPendingDiscard(action);
    else discardActions[action]();
  };

  const result = job ? null : lastJobDone;
  const title = result ? resultTitle(result, sendLog) : 'Nothing is running';
  const isNobodyNew = result?.type === 'fetch' && result.status === 'completed' && result.summary?.freshCount === 0;
  const newSearch = (
    <button
      type="button"
      className={`b ${isNobodyNew && !hasStagedProfiles ? 'main' : ''}`}
      onClick={() => confirmThenRun('new')}
    >
      New search
    </button>
  );

  const renderRunning = () => {
    const checking = syncProgress && syncProgressView(syncProgress);
    const isFromReview =
      job.type === 'send' && run.activeBatchProfiles.some((person) => inReview.has(person.profileUrl));
    return (
      <>
        <RunPanel
          headingRef={titleRef}
          leads
          title={runTitle(run)}
          query={runQuery(run)}
          sentence={runSentence(run)}
          detail={checking && `${checking.title}, ${checking.rows}.`}
          note={isFromReview ? 'Stopping keeps everyone not yet invited in Review.' : STOP_NOTE[job.type]}
          actions={actions}
        >
          <NowLine run={run} />
        </RunPanel>
        {job.type === 'sync' && (
          <p>
            <Link to="/connections">Open Connections</Link>
          </p>
        )}
        {job.type === 'send' && <RunPeople rows={sendRows(run)} run={run} label="People in this run" />}
      </>
    );
  };

  // A search started in another tab leaves this tab's own queue and query alone, so they are not about its result.
  const isOwnSearch = result?.type === 'fetch' && remainingCount === (result.summary?.freshCount ?? 0);
  const canRetry = result?.type === 'fetch' && ['aborted', 'failed'].includes(result.status) && lastFetchPayload;
  const leadsToReview = hasStagedProfiles && ['fetch', 'send'].includes(result?.type);
  const settledRows = sendRows(run).filter((row) => row.outcome || row.mark === 'open');

  const renderIdle = () => (
    <>
      {result ? (
        <RunResult
          result={result}
          title={title}
          headingRef={titleRef}
          query={isOwnSearch && activeQuery ? buildQueryPreview(activeQuery).title : ''}
        >
          {leadsToReview && (
            <Link to="/review" className="b main">
              {remainingCount === 0 && 'Continue review'}
              {remainingCount > 0 && `Review ${result.type === 'send' ? 'remaining ' : ''}${stagedPeople}`}
            </Link>
          )}
          {canRetry && (
            <button
              type="button"
              className={`b ${leadsToReview ? '' : 'main'}`}
              disabled={!dbConnected || !browserReady}
              onClick={() => confirmThenRun('retry')}
            >
              {actions.pending === 'retry' ? 'Opening the browser…' : 'Retry search'}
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
      ) : (
        <section className="panel" aria-label="Current run">
          <div>
            <h2 ref={titleRef} tabIndex={-1}>
              {title}
            </h2>
            <p>
              {hasStagedProfiles ? waitingText : 'Find people to invite, choose who gets one in Review, then send.'}
            </p>
          </div>
          <div className="line">
            <Link to={hasStagedProfiles ? '/review' : '/search'} className="b main">
              {hasStagedProfiles ? 'Continue review' : 'Find people'}
            </Link>
            {hasStagedProfiles && newSearch}
          </div>
        </section>
      )}
      {result && hasStagedProfiles && !leadsToReview && (
        <div className="say split">
          <span>{waitingText}</span>
          <Link to="/review" className="b small">
            Continue review
          </Link>
        </div>
      )}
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
            {recentRuns.slice(0, 5).map((past) => (
              <RunSummary key={past._id} run={past} />
            ))}
          </ul>
        </>
      )}
    </>
  );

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
        {job ? renderRunning() : renderIdle()}
      </WorkPage>
      <RunAttention actions={actions} />
      <ConfirmModal
        isOpen={pendingDiscard !== null}
        title={pendingDiscard === 'retry' ? 'Retry this search?' : 'Start a new search?'}
        description={`${stagedPeople} will leave Review${
          dirtyDecisions ? ', with the choices you have not saved' : ''
        }. Anything already saved is still in History.`}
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
