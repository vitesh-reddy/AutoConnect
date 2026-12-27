import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { jobPage } from '../context/jobState.js';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import { formatDate, formatDateTime } from './lib/format.js';
import { nextSearchQuery, pageWindow } from './lib/historyQuery.js';
import {
  CONNECTION_FILTERS,
  NOT_PENDING_MEANING,
  PAGE_SIZES,
  STATE_LABEL,
  acceptedText,
  attentionText,
  comparisonText,
  emptyListText,
  latestSyncResult,
  mergeParams,
  parseListParams,
  readCounts,
  syncAnnouncement,
  syncBlockedReason,
  syncProgressView,
} from './lib/connections.js';

const LIVE_REFRESH_MS = 1000;

const STATE_CLASS = {
  accepted: 'text-ok bg-[var(--ok-soft)]',
  pending: 'text-accent bg-accent-soft',
  not_pending: 'text-ink bg-[var(--muted-soft)]',
  unchecked: 'text-quiet bg-[var(--muted-soft)]',
};

const RESULT_CLASS = { completed: 'text-ok', aborted: 'text-quiet' };

export default function ConnectionsPage() {
  const {
    dbConnected,
    browserReady,
    job,
    syncProgress,
    lastSyncResult,
    needsAttention,
    reconnecting,
    lastJobDone,
    startSyncJob,
    resumeActiveJob,
    abortActiveJob,
  } = useWorkbench();
  const isJobActive = Boolean(job);
  const isSyncing = job?.type === 'sync';

  const [searchParams, setSearchParams] = useSearchParams();
  const { state, q, page, limit } = parseListParams(searchParams);
  const listKey = JSON.stringify([state, q, page, limit]);

  const [searchInput, setSearchInput] = useState(q);
  const [data, setData] = useState({ listKey: '', items: [], total: 0, totalPages: 1, counts: {}, lastSync: null });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState('');
  const loadSeqRef = useRef(0);
  const ownQueryRef = useRef(q);
  const liveRefreshRef = useRef(null);

  const updateParams = useCallback(
    (patch, { replace = false } = {}) => {
      const next = mergeParams(searchParams, patch);
      if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams]
  );

  // Back / Forward moves the query into the input. Our own debounced write must not: the input is already ahead of it.
  useEffect(() => {
    if (ownQueryRef.current === q) return;
    ownQueryRef.current = q;
    setSearchInput(q);
  }, [q]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = nextSearchQuery(searchInput, q);
      if (next === null) return;
      ownQueryRef.current = next;
      updateParams({ q: next, page: 1 }, { replace: true });
    }, 280);
    return () => clearTimeout(timer);
  }, [searchInput, q, updateParams]);

  useEffect(
    () => () => {
      clearTimeout(liveRefreshRef.current);
      liveRefreshRef.current = null;
      loadSeqRef.current += 1; // A late response must not move the URL after the user has left this page.
    },
    []
  );

  const loadConnections = async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const res = await api.listConnections({ state, q, page, limit });
      if (seq !== loadSeqRef.current) return;
      if (res.page > res.totalPages && page > 1) {
        updateParams({ page: Math.max(1, res.totalPages) }, { replace: true });
        return;
      }
      setData({ ...res, listKey });
    } catch (err) {
      if (seq === loadSeqRef.current) setLoadError(err.message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };
  // Timers and effects below must refresh the list on screen now, not the one they started from.
  const loadConnectionsRef = useRef(loadConnections);
  loadConnectionsRef.current = loadConnections;
  const refreshList = useCallback(() => loadConnectionsRef.current(), []);

  useEffect(() => {
    refreshList();
  }, [listKey, refreshList]);

  // Results arrive in bursts, and each is saved before it is announced: one refetch covers a whole burst
  // and keeps the rows, the counts and the filter in agreement.
  useEffect(() => {
    if (!lastSyncResult || liveRefreshRef.current) return;
    liveRefreshRef.current = setTimeout(() => {
      liveRefreshRef.current = null;
      refreshList();
    }, LIVE_REFRESH_MS);
  }, [lastSyncResult, refreshList]);

  // A finished run changed these rows, and a returning database can answer a load that failed.
  const wasRef = useRef({ isJobActive, dbConnected });
  useEffect(() => {
    const was = wasRef.current;
    wasRef.current = { isJobActive, dbConnected };
    if ((was.isJobActive && !isJobActive) || (!was.dbConnected && dbConnected && loadError)) refreshList();
  }, [isJobActive, dbConnected, loadError, refreshList]);

  useEffect(() => {
    setActionError('');
  }, [job]);

  // A pressed button often disappears with its block, which would send a keyboard user back to the top of the page.
  const blockHeadingRef = useRef(null);
  const lastFocusedRef = useRef(null);
  useEffect(() => {
    const isFocusLost = document.activeElement === document.body && lastFocusedRef.current?.isConnected === false;
    if (isFocusLost) blockHeadingRef.current?.focus({ preventScroll: true });
  }, [isSyncing, needsAttention]);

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

  const isCurrent = data.listKey === listKey;
  const rows = isCurrent ? data.items : [];
  const total = isCurrent ? data.total : 0;
  const shown = pageWindow({ page, total, limit });
  const hasActiveFilters = state !== 'all' || q.trim() !== '';

  const progress = syncProgressView(syncProgress);
  const blockedReason = syncBlockedReason({ dbConnected, browserReady, job });

  const endedHere = lastJobDone?.type === 'sync' ? lastJobDone : null;
  const result = latestSyncResult(endedHere, data.lastSync);
  const counts = readCounts(result);
  const comparison = result ? comparisonText(result) : '';
  const announcement = syncAnnouncement({ isSyncing, needsAttention, result: endedHere && result });

  return (
    <div
      onFocus={(e) => {
        lastFocusedRef.current = e.target;
      }}
      className="mx-auto max-w-6xl px-6 pt-8 pb-10 lg:px-10 lg:pt-10"
    >
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-xl">
          <h1 className="text-[26px] font-bold tracking-tight text-ink">Connections</h1>
          <p className="mt-1 text-[13.5px] text-quiet">
            Everyone this app invited, and whether they accepted. A sync opens LinkedIn in the app&apos;s browser and
            reads two pages, Sent invitations and Connections. It changes nothing there.
          </p>
        </div>
        {!isSyncing && (
          <div className="flex flex-col items-start gap-1.5 sm:items-end">
            <button
              type="button"
              disabled={busyAction || Boolean(blockedReason)}
              onClick={() => runAction('Could not start the sync', startSyncJob)}
              className="h-9 cursor-pointer rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busyAction ? 'Starting browser…' : 'Sync now'}
            </button>
            {blockedReason && (
              <p className="text-[12px] text-faint">
                {blockedReason}{' '}
                {isJobActive && (
                  <Link to={jobPage(job.type).path} className="font-medium text-accent hover:underline">
                    View {jobPage(job.type).name}
                  </Link>
                )}
              </p>
            )}
          </div>
        )}
      </header>

      {actionError && (
        <p
          role="alert"
          className="mt-4 rounded-control bg-[var(--danger-soft)] px-4 py-2.5 text-[13px] font-medium text-danger"
        >
          {actionError}
        </p>
      )}

      {/* Sync in progress */}
      {isSyncing && (
        <section aria-label="Sync in progress" className="mt-6 border-t border-line pt-5">
          {reconnecting && (
            <p className="mb-4 rounded-control bg-[var(--warn-soft)] px-4 py-2 text-[12.5px] font-medium text-warn">
              Reconnecting…
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-[13px] font-medium text-quiet">
                <span className={`h-2 w-2 rounded-full ${needsAttention ? 'bg-warn' : 'live-dot bg-live'}`} />
                {needsAttention ? 'Paused — action needed in Chrome' : 'Syncing with LinkedIn'}
              </p>
              <h2
                ref={blockHeadingRef}
                tabIndex={-1}
                className="mt-1 text-[20px] font-bold tracking-tight text-ink"
              >
                {progress.title}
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
                onClick={() => runAction('Could not stop the sync', abortActiveJob)}
                className="h-9 cursor-pointer rounded-control border border-danger/35 bg-surface px-4 text-[13px] font-medium text-danger hover:bg-[var(--danger-soft)] disabled:opacity-50"
              >
                Stop
              </button>
            </div>
          </div>
          <div
            role="progressbar"
            aria-label="Sync progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.pct}
            className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-line"
          >
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${needsAttention ? 'bg-warn' : 'bg-accent'}`}
              style={{ width: `${progress.pct}%` }}
            />
          </div>
          {syncProgress && (
            <p className="num mt-3 text-[13px] text-quiet">
              {progress.rows} · {progress.people}
            </p>
          )}
          {needsAttention && (
            <div className="mt-4 rounded-panel border border-warn/30 bg-[var(--warn-soft)] px-5 py-4 text-[13.5px] text-warn">
              <p className="font-semibold">Finish the check in Chrome</p>
              <p className="mt-1 opacity-90">{attentionText(needsAttention)}</p>
            </div>
          )}
        </section>
      )}

      {/* Last sync */}
      {!isSyncing && result && (
        <section aria-label="Last sync" className="mt-6 border-t border-line pt-5">
          <h2
            ref={blockHeadingRef}
            tabIndex={-1}
            className={`text-[12.5px] font-semibold ${RESULT_CLASS[result.status] ?? 'text-warn'}`}
          >
            Last sync · {formatDateTime(result.finishedAt)}
          </h2>
          <p className="mt-1 max-w-3xl break-words text-[15px] font-semibold text-ink">{result.message}</p>
          {counts.length > 0 && (
            <dl className="num mt-3 flex flex-wrap gap-x-8 gap-y-2 text-[13px]">
              {counts.map(({ label, text }) => (
                <div key={label} className="flex gap-2">
                  <dt className="text-quiet">{label}</dt>
                  <dd className="font-semibold text-ink">{text}</dd>
                </div>
              ))}
            </dl>
          )}
          {comparison && <p className="mt-2 max-w-3xl text-[12.5px] text-faint">{comparison}</p>}
        </section>
      )}

      {/* State tabs and search */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-line">
        <div className="flex flex-wrap items-center gap-5" role="tablist" aria-label="Filter connections by state">
          {CONNECTION_FILTERS.map((filter) => {
            const active = state === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => updateParams({ state: filter.id, page: 1 })}
                className={`relative cursor-pointer pb-2.5 text-[13px] font-medium transition-colors ${
                  active ? 'text-ink' : 'text-faint hover:text-ink'
                }`}
              >
                {filter.label} <span className="num ml-0.5 text-[12px]">{data.counts?.[filter.id] ?? '–'}</span>
                {active && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <input
          type="search"
          aria-label="Search by name, headline or company"
          placeholder="Name, headline or company…"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="mb-2 h-8 w-full max-w-xs rounded-control border border-line bg-subtle px-3 text-[12.5px] text-ink placeholder:text-faint focus:border-accent"
        />
      </div>

      {(state === 'not_pending' || data.counts?.not_pending > 0) && (
        <p className="border-b border-line py-3 text-[12.5px] text-quiet">
          <span className="font-semibold text-ink">{STATE_LABEL.not_pending}</span> {NOT_PENDING_MEANING}
        </p>
      )}

      {loadError && (
        <p
          role="alert"
          className="mt-4 rounded-control bg-[var(--danger-soft)] px-4 py-2.5 text-[13px] font-medium text-danger"
        >
          {isCurrent ? 'This list could not be refreshed' : 'This list could not be loaded'}: {loadError}{' '}
          <button type="button" onClick={refreshList} className="cursor-pointer font-semibold underline">
            Try again
          </button>
        </p>
      )}

      <div className="overflow-x-auto">
        <table aria-busy={loading} className="w-full min-w-[700px] border-collapse text-left text-[13.5px]">
          <thead className="border-b border-line text-[11.5px] font-semibold text-faint">
            <tr>
              <th className="w-[34%] py-3 pr-4">Person</th>
              <th className="w-[16%] py-3 pr-4">State</th>
              <th className="w-[13%] py-3 pr-4">Invited</th>
              <th className="w-[13%] py-3 pr-4">Accepted</th>
              <th className="w-[24%] py-3">Company &amp; location</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {!isCurrent && !loadError && (
              <tr>
                <td colSpan={5} className="py-12 text-center text-[13px] text-faint">
                  Loading people…
                </td>
              </tr>
            )}
            {isCurrent && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="py-12 text-center text-[13px] text-faint">
                  <p>{emptyListText({ state, q, counts: data.counts })}</p>
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput('');
                        updateParams({ state: 'all', q: '', page: 1 });
                      }}
                      className="mt-2.5 cursor-pointer text-[12.5px] font-medium text-accent hover:underline"
                    >
                      Clear filters
                    </button>
                  ) : (
                    <Link to="/" className="mt-2.5 inline-block text-[12.5px] font-medium text-accent hover:underline">
                      Go to Search
                    </Link>
                  )}
                </td>
              </tr>
            )}
            {rows.map((item) => (
              <tr key={item._id} className="hover:bg-hover/60">
                <td className="max-w-0 py-3 pr-4 align-middle">
                  <div className="flex items-center gap-3">
                    <ProfileAvatar name={item.name} src={item.avatarUrl || ''} size="sm" />
                    <div className="min-w-0 flex-1">
                      <a
                        href={item.profileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${item.name} on LinkedIn`}
                        className="block truncate font-semibold text-ink no-underline hover:text-accent hover:underline"
                      >
                        {item.name}
                      </a>
                      <p className="truncate text-[12px] text-faint" title={item.headline || undefined}>
                        {item.headline || '—'}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="py-3 pr-4 align-middle">
                  <span
                    className={`inline-flex whitespace-nowrap rounded-control px-2 py-0.5 text-[11.5px] font-semibold ${
                      STATE_CLASS[item.state] ?? STATE_CLASS.unchecked
                    }`}
                  >
                    {STATE_LABEL[item.state] ?? STATE_LABEL.unchecked}
                  </span>
                </td>
                <td className="num whitespace-nowrap py-3 pr-4 align-middle text-[12px] text-quiet">
                  {formatDate(item.sentAt)}
                </td>
                <td className="num whitespace-nowrap py-3 pr-4 align-middle text-[12px] text-quiet">
                  {acceptedText(item)}
                </td>
                <td className="max-w-0 py-3 align-middle">
                  <p className="truncate text-[12.5px] font-medium text-ink">{item.company || '—'}</p>
                  <p className="truncate text-[12px] text-faint">{item.location || '—'}</p>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <footer className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[12.5px] text-quiet">
        <div className="flex flex-wrap items-center gap-3">
          <span className="num">
            {isCurrent ? `Showing ${shown.start}–${shown.end} of ${total}` : loading ? 'Loading…' : 'Not loaded'}
          </span>
          <select
            aria-label="Rows per page"
            value={limit}
            onChange={(e) => updateParams({ limit: Number(e.target.value), page: 1 })}
            className="h-7 rounded-control border border-line bg-subtle px-2 text-[12px] text-ink"
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => updateParams({ page: page - 1 })}
            className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            Previous
          </button>
          <span className="num px-1">
            Page {page}
            {isCurrent ? ` of ${data.totalPages}` : ''}
          </span>
          <button
            type="button"
            disabled={!isCurrent || page >= data.totalPages}
            onClick={() => updateParams({ page: page + 1 })}
            className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            Next
          </button>
        </div>
      </footer>
    </div>
  );
}
