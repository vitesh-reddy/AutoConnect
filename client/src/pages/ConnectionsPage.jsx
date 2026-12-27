import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import WorkPage from '../components/layout/WorkPage.jsx';
import { Place, Who } from '../components/people/Person.jsx';
import ProfileAvatar from '../components/people/ProfileAvatar.jsx';
import RunFocus from '../components/run/RunFocus.jsx';
import { RunAttention, RunPanel } from '../components/run/RunPanel.jsx';
import Empty from '../components/ui/Empty.jsx';
import LoadingRows from '../components/ui/LoadingRows.jsx';
import Pager from '../components/ui/Pager.jsx';
import ShownLine from '../components/ui/ShownLine.jsx';
import SkipList from '../components/ui/SkipList.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { useRunActions } from '../hooks/useRunActions.js';
import {
  CONNECTION_FILTERS,
  PAGE_SIZES,
  STATE_LABEL,
  acceptedText,
  comparisonText,
  emptyList,
  latestSyncResult,
  mergeParams,
  parseListParams,
  readCounts,
  syncAnnouncement,
  syncBlockedReason,
  syncProgressView,
} from '../lib/connections.js';
import { formatDate, formatDateTime, runStatus } from '../lib/format.js';
import { nextSearchQuery } from '../lib/historyQuery.js';
import { jobPage } from '../lib/jobState.js';
import { countOf } from '../lib/runView.js';

const LIVE_REFRESH_MS = 1000;

const FILTER_LABEL = { all: 'Everyone' };
const SHOWN_TEXT = {
  all: (people) => people,
  accepted: (people) => `${people} accepted`,
  pending: (people) => `${people} still pending`,
  not_pending: (people) => `${people} no longer pending`,
  unchecked: (people) => `${people} not checked yet`,
};

/** The colour of each state's word. The others stay plain. */
const STATE_LOOK = { accepted: 'accepted', pending: 'sent' };

/** The answers so far in one sentence. `counts` follow the search box. */
function answersSoFar({ all = 0, accepted = 0, unchecked = 0 }, isSearch) {
  if (all === 0) return '';
  const people = `${isSearch ? 'matching ' : ''}${all === 1 ? 'person' : 'people'}`;
  if (unchecked === all) return `${all} ${people} invited, nobody checked yet.`;
  return `${accepted} of ${all} ${people} accepted your invite.`;
}

function InvitedPerson({ item }) {
  const accepted = acceptedText(item);
  return (
    <li>
      <ProfileAvatar name={item.name} src={item.avatarUrl} />
      <Who person={item} />
      <Place person={item} />
      <div className="state">
        <span className={`chip ${STATE_LOOK[item.state] ?? ''}`}>
          {STATE_LABEL[item.state] ?? STATE_LABEL.unchecked}
        </span>{' '}
        {accepted && <span className="when">{accepted}</span>}
      </div>
      <div className="why">
        <p>{item.sentAt ? `Invited ${formatDate(item.sentAt)}` : 'Invite date not known'}</p>
      </div>
    </li>
  );
}

export default function ConnectionsPage() {
  const run = useWorkbench();
  const { dbConnected, browserReady, job, syncProgress, lastSyncResult, needsAttention, reconnecting } = run;
  const { lastJobDone, startSyncJob } = run;
  const actions = useRunActions();
  const isJobActive = Boolean(job);
  const isSyncing = job?.type === 'sync';

  const [searchParams, setSearchParams] = useSearchParams();
  const { state, q, page, limit } = parseListParams(searchParams);
  const listKey = JSON.stringify([state, q, page, limit]);

  const [searchInput, setSearchInput] = useState(q);
  const [data, setData] = useState({ listKey: '', items: [], total: 0, totalPages: 1, counts: {}, lastSync: null });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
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

  const titleRef = useRef(null);
  const blockHeadingRef = useRef(null);

  const isCurrent = data.listKey === listKey;
  const rows = isCurrent ? data.items : [];
  const isLoaded = data.listKey !== ''; // Until then nothing is known: no counts, and no "No sync yet".
  // While another list loads, the last one stays in place, faded and out of reach, so that nothing jumps.
  const drawnRows = isCurrent ? rows : loadError ? [] : data.items;
  const hasActiveFilters = state !== 'all' || q.trim() !== '';

  const listRef = useRef(null);
  // Next is below a long list. The new page starts where a list starts.
  const isNewPageRef = useRef(false);
  useEffect(() => {
    if (!isCurrent || !isNewPageRef.current) return;
    isNewPageRef.current = false;
    if (listRef.current?.getBoundingClientRect().top < 0) listRef.current.scrollIntoView({ block: 'start' });
  }, [isCurrent]);

  const progress = syncProgressView(syncProgress);
  const blockedReason = syncBlockedReason({ dbConnected, browserReady, job });

  const endedHere = lastJobDone?.type === 'sync' ? lastJobDone : null;
  const result = latestSyncResult(endedHere, data.lastSync);
  // The message of a finished sync already says how many it read.
  const counts = result?.status === 'completed' && result.message ? [] : readCounts(result);
  const comparison = result ? comparisonText(result) : '';
  const announcement = syncAnnouncement({ isSyncing, needsAttention, result: endedHere && result });

  const peopleCounts = data.counts ?? {};
  const isNobodyInvited = isCurrent && !peopleCounts.all && !hasActiveFilters;
  const isExplained = state === 'not_pending' || peopleCounts.not_pending > 0;
  const startSync = () => actions.attempt('start', 'Could not start the sync', startSyncJob);

  const clearSearch = () => {
    setSearchInput('');
    updateParams({ q: '', page: 1 });
  };
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ state: 'all', q: '', page: 1 });
  };

  return (
    <RunFocus headings={[blockHeadingRef, titleRef]}>
      <p role="status" className="vh">
        {announcement}
      </p>
      <WorkPage>
        <div className="head">
          <h1 ref={titleRef} tabIndex={-1}>
            Connections
          </h1>
          <p className="sub">
            {answersSoFar(peopleCounts, q.trim() !== '')} Only people you invited from this app are listed here.
          </p>
          {!isSyncing && (
            <button
              type="button"
              className={`b ${isNobodyInvited ? '' : 'main'}`} // "Find people" is the main one then.
              disabled={Boolean(blockedReason)}
              onClick={startSync}
            >
              {actions.pending === 'start' ? 'Opening the browser…' : 'Sync now'}
            </button>
          )}
        </div>

        {isSyncing ? (
          <RunPanel
            headingRef={blockHeadingRef}
            title={needsAttention ? 'The sync is paused' : progress.title}
            sentence={reconnecting ? 'Reconnecting to the run.' : progress.people}
            detail={syncProgress && `${progress.rows}.`}
            note="Leave the LinkedIn window open. What is found so far is already saved."
            actions={actions}
          />
        ) : (
          <section className="panel" aria-label="Last sync">
            <div>
              <h2 ref={blockHeadingRef} tabIndex={-1}>
                {result ? 'Last sync' : isLoaded || loadError ? 'No sync yet' : 'Loading the last sync…'}
              </h2>
              {result?.message && <p className={runStatus(result.status).isProblem ? 'error' : ''}>{result.message}</p>}
              {result ? (
                <p className="hint">
                  {[formatDateTime(result.finishedAt), ...counts.map(({ label, text }) => `${label}: ${text}`)].join(
                    '. '
                  )}
                  . {comparison}
                </p>
              ) : (
                <p>
                  Sync now opens LinkedIn and reads two pages, Sent invitations and Connections. It never sends or
                  withdraws anything.
                </p>
              )}
              {blockedReason && (
                <p>
                  {blockedReason}{' '}
                  {isJobActive && <Link to={jobPage(job.type).path}>Open {jobPage(job.type).name}</Link>}
                </p>
              )}
            </div>
          </section>
        )}

        {!isNobodyInvited && (
          <div className="sift">
            <div className="kinds five" role="group" aria-label="Show people by answer">
              {CONNECTION_FILTERS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={state === id}
                  onClick={() => updateParams({ state: id, page: 1 })}
                >
                  {FILTER_LABEL[id] ?? label} <span>{data.counts?.[id] ?? (isLoaded ? 0 : '–')}</span>
                </button>
              ))}
            </div>
            <input
              type="search"
              className="box find"
              aria-label="Search by name, headline or company"
              placeholder="Find a name or company"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
        )}
        {isExplained && (
          <p className="hint">
            <b>{STATE_LABEL.not_pending}</b> means the invite is no longer in your Sent list and the person is not in
            your Connections. It may have been turned down or withdrawn, or it expired. LinkedIn does not say which.
          </p>
        )}

        {!isNobodyInvited && (
          <ShownLine
            text={
              isCurrent
                ? SHOWN_TEXT[state](countOf(data.total, 'person', 'people'))
                : loadError
                  ? 'Not loaded'
                  : 'Loading people…'
            }
            filters={q ? [{ label: 'Search', value: `“${q}”`, onRemove: clearSearch }] : []}
            onClear={clearSearch}
          />
        )}
        <p className="vh" role="status">
          {isCurrent && !loading && (data.total === 0 ? 'Nobody is shown' : `${rows.length} of ${data.total} shown`)}
        </p>
        {loadError && (
          <p role="alert" className="say bad">
            {isCurrent ? 'This list could not be refreshed.' : 'This list could not be loaded.'} {loadError}{' '}
            <button type="button" className="b small" onClick={refreshList}>
              Try again
            </button>
          </p>
        )}

        <div ref={listRef} aria-busy={loading && !isCurrent}>
          {!isLoaded && !loadError && <LoadingRows />}
          {isCurrent && rows.length === 0 && (
            <Empty {...emptyList({ state, q, counts: data.counts })}>
              {q && (
                <button type="button" className="b main" onClick={clearSearch}>
                  Clear search
                </button>
              )}
              {hasActiveFilters && state !== 'all' && (
                <button type="button" className="b" onClick={clearFilters}>
                  Show everyone
                </button>
              )}
              {!hasActiveFilters && (
                <Link to="/search" className="b main">
                  Find people
                </Link>
              )}
            </Empty>
          )}
          {drawnRows.length > 0 && (
            <>
              <div className="people plain asked cols" aria-hidden="true">
                <span className="c-who">Person</span>
                <span>Company and place</span>
                <span>Answer</span>
                <span>Invited</span>
              </div>
              <section>
                <SkipList isOff={!isCurrent}>
                  <ul role="list" className="people plain asked" aria-label="People you invited">
                    {drawnRows.map((item) => (
                      <InvitedPerson key={item._id} item={item} />
                    ))}
                  </ul>
                </SkipList>
              </section>
            </>
          )}
        </div>
        {/* Stays while another page loads, so that the pressed Previous or Next keeps the focus. */}
        {data.total > 0 && !(loadError && !isCurrent) && (
          <Pager
            page={page}
            totalPages={data.totalPages}
            total={data.total}
            limit={limit}
            pageSizes={PAGE_SIZES}
            onPage={(next) => {
              isNewPageRef.current = true;
              updateParams({ page: next });
            }}
            onLimit={(next) => updateParams({ limit: next, page: 1 })}
          />
        )}
      </WorkPage>
      <RunAttention actions={actions} />
    </RunFocus>
  );
}
