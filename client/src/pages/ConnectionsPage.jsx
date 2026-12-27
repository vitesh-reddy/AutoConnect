import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import InvitedPerson from '../components/connections/InvitedPerson.jsx';
import LastSync from '../components/connections/LastSync.jsx';
import WorkPage from '../components/layout/WorkPage.jsx';
import RunFocus from '../components/run/RunFocus.jsx';
import { RunAttention, RunPanel } from '../components/run/RunPanel.jsx';
import Empty from '../components/ui/Empty.jsx';
import ListError from '../components/ui/ListError.jsx';
import LoadingRows from '../components/ui/LoadingRows.jsx';
import Pager from '../components/ui/Pager.jsx';
import ShownLine from '../components/ui/ShownLine.jsx';
import SkipList from '../components/ui/SkipList.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { useListData, useListParams, useSearchBox } from '../hooks/useListPage.js';
import { useRunActions } from '../hooks/useRunActions.js';
import {
  CONNECTION_FILTERS,
  PAGE_SIZES,
  STATE_LABEL,
  answersSoFar,
  emptyList,
  latestSyncResult,
  mergeParams,
  parseListParams,
  peopleShown,
  syncAnnouncement,
  syncBlockedReason,
  syncProgressView,
} from '../lib/connections.js';

const LIVE_REFRESH_MS = 1000;
const FILTER_LABEL = { all: 'Everyone' };
const EMPTY_DATA = { items: [], total: 0, totalPages: 1, counts: {}, lastSync: null };

export default function ConnectionsPage() {
  const { dbConnected, browserReady, job, reconnecting, needsAttention, syncProgress, lastSyncResult } = useWorkbench();
  const { lastJobDone, startSyncJob } = useWorkbench();
  const actions = useRunActions();
  const isSyncing = job?.type === 'sync';
  const titleRef = useRef(null);
  const blockHeadingRef = useRef(null);

  const [{ state, q, page, limit }, updateParams] = useListParams(parseListParams, mergeParams);
  const [searchInput, setSearchInput] = useSearchBox(q, updateParams);
  const list = useListData({
    listKey: JSON.stringify([state, q, page, limit]),
    page,
    emptyData: EMPTY_DATA,
    fetchPage: () => api.listConnections({ state, q, page, limit }),
    updateParams,
  });
  const { data, isCurrent, isLoading, loadError, rows, drawnRows, refreshList } = list;

  // Results arrive in bursts, and each is saved before it is announced: one refetch covers a whole burst
  // and keeps the rows, the counts and the filter in agreement.
  const liveRefreshRef = useRef(null);
  useEffect(() => {
    if (!lastSyncResult || liveRefreshRef.current) return;
    liveRefreshRef.current = setTimeout(() => {
      liveRefreshRef.current = null;
      refreshList();
    }, LIVE_REFRESH_MS);
  }, [lastSyncResult, refreshList]);
  useEffect(
    () => () => {
      clearTimeout(liveRefreshRef.current);
      liveRefreshRef.current = null;
    },
    []
  );

  const isLoaded = data.listKey !== ''; // Until then nothing is known: no counts, and no "No sync yet".
  const hasFilters = state !== 'all' || q.trim() !== '';
  const peopleCounts = data.counts ?? {};
  const isNobodyInvited = isCurrent && !peopleCounts.all && !hasFilters;
  const isNotPendingShown = state === 'not_pending' || peopleCounts.not_pending > 0;

  const progress = syncProgressView(syncProgress);
  const blockedReason = syncBlockedReason({ dbConnected, browserReady, job });
  const endedHere = lastJobDone?.type === 'sync' ? lastJobDone : null;
  const result = latestSyncResult(endedHere, data.lastSync);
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
        {syncAnnouncement({ isSyncing, needsAttention, result: endedHere && result })}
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
          <LastSync
            result={result}
            isKnown={isLoaded || Boolean(loadError)}
            blockedReason={blockedReason}
            job={job}
            headingRef={blockHeadingRef}
          />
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
        {isNotPendingShown && (
          <p className="hint">
            <b>{STATE_LABEL.not_pending}</b> means the invite is no longer in your Sent list and the person is not in
            your Connections. It may have been turned down or withdrawn, or it expired. LinkedIn does not say which.
          </p>
        )}

        {!isNobodyInvited && (
          <ShownLine
            text={isCurrent ? peopleShown(state, data.total) : loadError ? 'Not loaded' : 'Loading people…'}
            filters={q ? [{ label: 'Search', value: `“${q}”`, onRemove: clearSearch }] : []}
            onClear={clearSearch}
          />
        )}
        <p className="vh" role="status">
          {isCurrent && !isLoading && (data.total === 0 ? 'Nobody is shown' : `${rows.length} of ${data.total} shown`)}
        </p>
        <ListError error={loadError} isShown={isCurrent} onRetry={refreshList} />

        <div ref={list.listRef} aria-busy={isLoading && !isCurrent}>
          {!isLoaded && !loadError && <LoadingRows />}
          {isCurrent && rows.length === 0 && (
            <Empty {...emptyList({ state, q, counts: data.counts })}>
              {q && (
                <button type="button" className="b main" onClick={clearSearch}>
                  Clear search
                </button>
              )}
              {state !== 'all' && (
                <button type="button" className="b" onClick={clearFilters}>
                  Show everyone
                </button>
              )}
              {!hasFilters && (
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
            onPage={list.goToPage}
            onLimit={(nextLimit) => updateParams({ limit: nextLimit, page: 1 })}
          />
        )}
      </WorkPage>
      <RunAttention actions={actions} />
    </RunFocus>
  );
}
