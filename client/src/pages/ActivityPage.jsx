import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { sendProgressView } from './lib/activityProgress.js';
import { syncProgressView } from './lib/connections.js';
import { RUN_STATUS_CLASS, formatDateTime, formatRunStatus, formatSearchTag } from './lib/format.js';

const OUTCOME_LABELS = {
  sent: { text: 'Sent', cls: 'text-ok' },
  already_pending: { text: 'Already pending', cls: 'text-quiet' },
  already_connected: { text: 'Already connected', cls: 'text-accent' },
  failed: { text: 'Failed', cls: 'text-danger' },
};

export default function ActivityPage() {
  const navigate = useNavigate();
  const {
    job,
    fetchProgress,
    sendProgress,
    syncProgress,
    sendLog,
    delayTick,
    needsAttention,
    reconnecting,
    lastJobDone,
    clearLastJobDone,
    lastFetchPayload,
    startFetchJob,
    discardQueue,
    resetSearchForm,
    reviewData,
    resumeActiveJob,
    abortActiveJob,
    recentRuns,
    activeBatchProfiles,
    dbConnected,
    browserReady,
  } = useWorkbench();

  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState('');
  const [pendingDiscard, setPendingDiscard] = useState(null); // 'new' | 'retry' | null

  useEffect(() => {
    setActionError('');
  }, [job]);

  const hasStagedProfiles = Boolean(
    reviewData &&
      (reviewData.freshProfiles?.length ||
        reviewData.previouslyLater?.length ||
        reviewData.previouslySkipped?.length)
  );
  const remainingCount = reviewData?.freshProfiles?.length ?? 0;

  const runAction = async (failure, action) => {
    setBusyAction(true);
    setActionError('');
    try {
      await action();
    } catch (err) {
      setActionError(`${failure}: ${err.message}`);
    } finally {
      setBusyAction(false);
    }
  };

  const discardActions = {
    new: () => {
      discardQueue();
      resetSearchForm();
      navigate('/');
    },
    retry: () => runAction('Could not retry the search', () => startFetchJob(lastFetchPayload)),
  };

  // Both actions clear the staged Review queue. `dirtyDecisions` can't guard it: a reload resets that flag.
  const confirmThenRun = (action) => {
    if (hasStagedProfiles) setPendingDiscard(action);
    else discardActions[action]();
  };

  const fetchPct =
    fetchProgress?.target > 0
      ? Math.min(100, Math.round(((fetchProgress.collected ?? 0) / fetchProgress.target) * 100))
      : 0;
  const sendView = sendProgressView(sendProgress);
  const syncView = syncProgressView(syncProgress);
  const pct = { fetch: fetchPct, send: sendView.pct, sync: syncView.pct }[job?.type] ?? 0;

  const sendTotals = `${lastJobDone?.summary?.sentCount ?? 0} sent, ${lastJobDone?.summary?.failedCount ?? 0} failed.`;

  const activeProfile =
    sendProgress?.profileUrl
      ? activeBatchProfiles.find((p) => p.profileUrl === sendProgress.profileUrl) || {
          profileUrl: sendProgress.profileUrl,
          name: sendProgress.name,
        }
      : null;

  return (
    <div className="mx-auto max-w-4xl px-6 py-8 lg:px-10 lg:py-10">
      <header className="mb-8 border-b border-line pb-5">
        <h1 className="text-[26px] font-bold tracking-tight text-ink">Activity</h1>
        <p className="mt-1 text-[13.5px] text-quiet">
          Live progress for your searches, invitation runs and connection syncs. You can browse other pages without interrupting a run.
        </p>
      </header>

      {actionError && (
        <p
          role="alert"
          className="mb-6 rounded-control bg-[var(--danger-soft)] px-4 py-2.5 text-[13px] font-medium text-danger"
        >
          {actionError}
        </p>
      )}

      {/* Active Job */}
      {job && (
        <section aria-live="polite" className="mb-10">
          {reconnecting && (
            <p className="mb-4 rounded-control bg-[var(--warn-soft)] px-4 py-2 text-[12.5px] font-medium text-warn">
              Reconnecting…
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-[13px] font-medium text-quiet">
                <span
                  className={`h-2 w-2 rounded-full ${needsAttention ? 'bg-warn' : 'live-dot bg-live'}`}
                />
                {needsAttention
                  ? 'Paused — action needed in Chrome'
                  : job.type === 'fetch'
                    ? 'Searching LinkedIn profiles'
                    : job.type === 'sync'
                      ? 'Checking which invitations were accepted'
                      : 'Sending blank connection requests'}
              </p>
              <h2 className="mt-1 text-[20px] font-bold tracking-tight text-ink">
                {job.type === 'fetch'
                  ? `${fetchProgress?.collected ?? 0} of ${fetchProgress?.target ?? '?'} collected`
                  : job.type === 'sync'
                    ? syncView.title
                    : sendView.total
                      ? `${sendView.done} of ${sendView.total} processed`
                      : 'Starting browser…'}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              {needsAttention && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => runAction('Could not resume', resumeActiveJob)}
                  className="h-9 cursor-pointer rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-50"
                >
                  Resume
                </button>
              )}
              <button
                type="button"
                disabled={busyAction}
                onClick={() => runAction('Could not stop the run', abortActiveJob)}
                className="h-9 cursor-pointer rounded-control border border-danger/35 bg-surface px-4 text-[13px] font-medium text-danger hover:bg-[var(--danger-soft)] disabled:opacity-50"
              >
                Stop run
              </button>
            </div>
          </div>

          <div
            role="progressbar"
            aria-label="Run progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="mt-5 h-1.5 w-full overflow-hidden rounded-full bg-line"
          >
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                needsAttention ? 'bg-warn' : 'bg-accent'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>

          {job.type === 'fetch' && (
            <p className="num mt-3 text-[13px] text-quiet">
              Page {fetchProgress?.page ?? 0} · {fetchPct}% complete
            </p>
          )}

          {job.type === 'sync' && (
            <p className="num mt-3 text-[13px] text-quiet">
              {syncProgress && `${syncView.rows} · ${syncView.people} · `}
              <Link to="/connections" className="font-medium text-accent hover:underline">
                Open Connections
              </Link>
            </p>
          )}

          {job.type === 'send' && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
              {activeProfile ? (
                <div className="flex min-w-0 items-center gap-3">
                  <a
                    href={activeProfile.profileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${activeProfile.name} on LinkedIn`}
                    className="shrink-0"
                  >
                    <ProfileAvatar
                      name={activeProfile.name}
                      src={activeProfile.avatarUrl || ''}
                      size="md"
                    />
                  </a>
                  <div className="min-w-0">
                    <a
                      href={activeProfile.profileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block truncate text-[14px] font-semibold text-ink hover:text-accent hover:underline"
                    >
                      {activeProfile.name}
                    </a>
                    <p className="num text-[12.5px] text-quiet">
                      {sendProgress?.sentCount ?? 0} sent · {sendProgress?.failedCount ?? 0} failed
                    </p>
                  </div>
                </div>
              ) : (
                <span className="text-[13px] text-quiet">Preparing first profile…</span>
              )}

              {delayTick && (
                <div
                  aria-live="off"
                  className="num min-w-0 truncate rounded-control border border-line bg-subtle px-3 py-1.5 text-[12.5px] text-ink"
                >
                  Next invite in <strong>{delayTick.remainingSec}s</strong>
                  {delayTick.nextProfileName ? ` (${delayTick.nextProfileName})` : ''}
                </div>
              )}
            </div>
          )}

          {needsAttention && (
            <div className="mt-5 rounded-panel border border-warn/30 bg-[var(--warn-soft)] px-5 py-4 text-[13.5px] text-warn">
              <p className="font-semibold">Complete verification in Chrome</p>
              <p className="mt-1 opacity-90">
                {needsAttention.message ||
                  'LinkedIn requested sign-in, 2FA, or a security check. Finish it in the Chrome window, then click Resume above.'}
              </p>
            </div>
          )}
        </section>
      )}

      {/* Most Recent Completed Run Banner */}
      {!job && lastJobDone && (
        <section className="mb-10 border-b border-line pb-7">
          <p
            className={`text-[12.5px] font-semibold capitalize ${
              lastJobDone.status === 'completed'
                ? 'text-ok'
                : lastJobDone.status === 'aborted'
                  ? 'text-quiet'
                  : 'text-warn'
            }`}
          >
            Last {lastJobDone.type === 'sync' ? 'connections sync' : `${lastJobDone.type} run`} · {formatRunStatus(lastJobDone.status)}
          </p>
          <p className="mt-1.5 break-words text-[18px] font-bold tracking-tight text-ink">
            {lastJobDone.message ||
              (lastJobDone.type === 'fetch'
                ? `Collected ${lastJobDone.summary?.freshCount ?? 0} new profiles ready to review.`
                : lastJobDone.type === 'send'
                  ? sendTotals
                  : 'The sync has ended.')}
          </p>
          {lastJobDone.type === 'send' && lastJobDone.status !== 'completed' && lastJobDone.message && (
            <p className="num mt-1 text-[13px] text-quiet">{sendTotals}</p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            {lastJobDone.type === 'fetch' && hasStagedProfiles && (
              <button
                type="button"
                onClick={() => navigate('/review')}
                className="h-9 cursor-pointer rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent hover:bg-accent-hover"
              >
                Review profiles ({remainingCount || 'saved'})
              </button>
            )}
            {lastJobDone.type === 'fetch' &&
              (lastJobDone.status === 'aborted' || lastJobDone.status === 'failed') &&
              lastFetchPayload && (
                <button
                  type="button"
                  disabled={busyAction || !dbConnected || !browserReady}
                  onClick={() => confirmThenRun('retry')}
                  className="h-9 cursor-pointer rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-45"
                >
                  Retry search
                </button>
              )}
            {lastJobDone.type === 'send' && hasStagedProfiles && (
              <button
                type="button"
                onClick={() => navigate('/review')}
                className="h-9 cursor-pointer rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent hover:bg-accent-hover"
              >
                Review remaining ({remainingCount || 'saved'})
              </button>
            )}
            {lastJobDone.type === 'sync' && (
              <Link
                to="/connections"
                className="inline-flex h-9 items-center rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent no-underline hover:bg-accent-hover"
              >
                Open Connections
              </Link>
            )}
            {lastJobDone.type === 'send' && (
              <Link
                to="/history"
                className={`inline-flex h-9 items-center rounded-control px-4 text-[13px] no-underline ${
                  hasStagedProfiles
                    ? 'border border-line-strong bg-surface font-medium text-ink hover:bg-hover'
                    : 'bg-accent font-semibold text-on-accent hover:bg-accent-hover'
                }`}
              >
                View in History
              </Link>
            )}
            <button
              type="button"
              onClick={() => confirmThenRun('new')}
              className="h-9 cursor-pointer rounded-control border border-line-strong bg-surface px-4 text-[13px] font-medium text-ink hover:bg-hover"
            >
              New search
            </button>
            <button
              type="button"
              onClick={clearLastJobDone}
              className="h-9 cursor-pointer rounded-control px-3 text-[13px] font-medium text-faint hover:text-ink"
            >
              Dismiss
            </button>
          </div>
        </section>
      )}

      {/* Empty Idle State */}
      {!job && !lastJobDone && sendLog.length === 0 && (
        <section className="mb-10 border-b border-line pb-8">
          <p className="text-[15px] font-semibold text-ink">No active run right now</p>
          <p className="mt-1 text-[13.5px] text-quiet">
            Start a people search or send selected profiles from Review to watch live progress here.
          </p>
          <div className="mt-4 flex gap-2.5">
            <Link
              to="/"
              className="inline-flex h-9 items-center rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent no-underline hover:bg-accent-hover"
            >
              Go to Search
            </Link>
            <Link
              to="/review"
              className="inline-flex h-9 items-center rounded-control border border-line-strong bg-surface px-4 text-[13px] font-medium text-ink no-underline hover:bg-hover"
            >
              Open Review
            </Link>
          </div>
        </section>
      )}

      {/* Chronological Outcomes Log */}
      {sendLog.length > 0 && (
        <section className="mb-10">
          <h2 className="mb-3 text-[15px] font-bold tracking-tight text-ink">Session outcomes</h2>
          <ul className="divide-y divide-line border-t border-line">
            {sendLog.map((entry) => {
              const label = OUTCOME_LABELS[entry.state] || { text: entry.state, cls: 'text-quiet' };
              const batchMatch = activeBatchProfiles.find((p) => p.profileUrl === entry.profileUrl);
              const avatarSrc = batchMatch?.avatarUrl || entry.avatarUrl || '';
              return (
                <li key={entry.profileUrl} className="flex items-center justify-between gap-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <a
                      href={entry.profileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${entry.name} on LinkedIn`}
                      className="shrink-0"
                    >
                      <ProfileAvatar name={entry.name} src={avatarSrc} size="sm" />
                    </a>
                    <div className="min-w-0">
                      <a
                        href={entry.profileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block truncate text-[13.5px] font-semibold text-ink hover:text-accent hover:underline"
                      >
                        {entry.name}
                      </a>
                      {entry.errorReason && (
                        <p className="truncate text-[12px] text-faint" title={entry.errorReason}>
                          {entry.errorReason}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className={`shrink-0 text-[12.5px] font-semibold ${label.cls}`}>
                    {label.text}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Recent Runs */}
      {recentRuns.length > 0 && (
        <section>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-[15px] font-bold tracking-tight text-ink">Recent runs</h2>
            <Link to="/history" className="text-[12.5px] font-medium text-accent hover:underline">
              Full history
            </Link>
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {recentRuns.slice(0, 5).map((r) => (
              <li key={r._id} className="flex flex-wrap items-baseline justify-between gap-3 py-3 text-[13px]">
                <div className="min-w-0">
                  <p className="truncate font-mono text-[12px] text-ink">{formatSearchTag(r.searchParams)}</p>
                  <p className="num mt-0.5 text-[12px] text-faint">
                    {formatDateTime(r.startedAt)}
                  </p>
                </div>
                <p className="num text-[12.5px] text-quiet">
                  <span className={`font-semibold capitalize ${RUN_STATUS_CLASS[r.status] || 'text-quiet'}`}>
                    {formatRunStatus(r.status)}
                  </span>
                  {' · '}
                  {r.sentCount ?? 0}/{r.targetCount ?? 0} sent · {r.failedCount ?? 0} failed
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ConfirmModal
        isOpen={pendingDiscard !== null}
        title="Discard the Review queue?"
        description="Starting a new search clears the profiles waiting in Review and any unsaved Later or Skip choices."
        confirmLabel={pendingDiscard === 'retry' ? 'Discard and retry' : 'Discard and start new'}
        destructive
        onCancel={() => setPendingDiscard(null)}
        onConfirm={() => {
          setPendingDiscard(null);
          discardActions[pendingDiscard]();
        }}
      />
    </div>
  );
}
