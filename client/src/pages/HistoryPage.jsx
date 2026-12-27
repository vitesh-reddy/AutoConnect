import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import ActionResult from '../components/history/ActionResult.jsx';
import HistoryEmpty from '../components/history/HistoryEmpty.jsx';
import HistoryFilters from '../components/history/HistoryFilters.jsx';
import HistoryList from '../components/history/HistoryList.jsx';
import HistorySelection from '../components/history/HistorySelection.jsx';
import { RemoveDialog, SkipDialog } from '../components/history/SelectionDialogs.jsx';
import WorkPage from '../components/layout/WorkPage.jsx';
import PastRunsDrawer from '../components/run/PastRunsDrawer.jsx';
import SoftCapModal from '../components/run/SoftCapModal.jsx';
import ListError from '../components/ui/ListError.jsx';
import LoadingRows from '../components/ui/LoadingRows.jsx';
import Pager from '../components/ui/Pager.jsx';
import ShownLine from '../components/ui/ShownLine.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { useHistoryActions } from '../hooks/useHistoryActions.js';
import { useHistorySelection } from '../hooks/useHistorySelection.js';
import { useListData, useListParams, useSearchBox } from '../hooks/useListPage.js';
import { useSkipNotes } from '../hooks/useSkipNotes.js';
import { countOf } from '../lib/format.js';
import { DATE_RANGES, NO_VALUE, PAGE_SIZES, mergeHistoryParams, parseHistoryParams } from '../lib/historyQuery.js';
import { groupRows, isActionable, pickForSkip, pickSendable, shownDate } from '../lib/historyRows.js';
import { MAX_PER_RUN, SEND_ALL, peopleShown, selectionRunLabel, sendAllText } from '../lib/historyText.js';

const NO_FACETS = { companies: [], locations: [], blankCompanyCount: 0 };
const EMPTY_DATA = { items: [], total: 0, page: 1, totalPages: 1, counts: {}, facets: NO_FACETS };

export default function HistoryPage() {
  const { dbConnected, browserReady, isJobActive, job, activeBatchProfiles, historyTotal } = useWorkbench();
  const titleRef = useRef(null);
  const [result, setResult] = useState(null); // What the last action did: { text, isError, isComplete }
  const [openDialog, setOpenDialog] = useState(''); // '' | 'runs' | 'skip' | 'remove'
  const [confirmRemoveId, setConfirmRemoveId] = useState(null);

  // Called when the next thing starts: another filter, another selection.
  const closeResult = useCallback(() => setResult(null), []);

  const [params, setParams] = useListParams(parseHistoryParams, mergeHistoryParams);
  const { status, q, company, location, range, sort, view, page, limit } = params;
  const query = useMemo(
    () => ({ status, q, company, location, range, sort }),
    [status, q, company, location, range, sort]
  );
  const listKey = JSON.stringify([query, page, limit]);
  const updateParams = useCallback(
    (patch, options = {}) => {
      if (!options.replace) closeResult();
      setParams(patch, options);
    },
    [setParams, closeResult]
  );

  const [searchInput, setSearchInput] = useSearchBox(q, updateParams);
  const selection = useHistorySelection(listKey, closeResult);
  const { selectedIds, toggleRow, toggleIds, clearSelection } = selection;
  const notes = useSkipNotes();
  useEffect(() => setConfirmRemoveId(null), [listKey]);

  const listParams = { ...query, page, limit };
  const list = useListData({
    listKey,
    page,
    emptyData: EMPTY_DATA,
    fetchPage: async () => {
      const answer = await api.listProfiles(listParams);
      return { ...answer, query, facets: answer.facets || NO_FACETS };
    },
    onAnswer: ({ items }, itemsBefore) => {
      notes.keepUnsavedNotes(itemsBefore, items);
      selection.keepListed(items);
    },
    updateParams,
  });
  const { data, isCurrent, isLoading, loadError, rows, drawnRows, refreshList, listRef } = list;
  const total = isCurrent ? data.total : 0;

  // The run has already picked these people: skipping or removing them here would not stop their invites.
  const queuedUrls = useMemo(
    () => new Set(job?.type === 'send' ? activeBatchProfiles.map((p) => p.profileUrl) : []),
    [job, activeBatchProfiles]
  );
  const canEdit = useCallback((item) => isActionable(item) && !queuedUrls.has(item.profileUrl), [queuedUrls]);

  const groups = useMemo(() => groupRows(drawnRows, view), [drawnRows, view]);
  const pageIds = useMemo(
    () => (isCurrent ? groups.flatMap(({ items }) => items.filter(canEdit).map((item) => item._id)) : []),
    [groups, isCurrent, canEdit]
  );
  const selectedRows = useMemo(
    () => rows.filter((item) => canEdit(item) && selectedIds.has(item._id)),
    [rows, canEdit, selectedIds]
  );
  const isWholePageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));

  const actions = useHistoryActions({
    list,
    listParams,
    selectedRows,
    deselect: selection.deselect,
    titleRef,
    showResult: setResult,
  });
  const { busy, rememberFocus } = actions;
  const canChange = dbConnected && !busy;
  const canSend = canChange && browserReady && !isJobActive;
  const sendNote = isJobActive ? 'A run is active. You can send when it ends.' : '';

  const setFilter = (patch) => () => {
    rememberFocus();
    if ('q' in patch) setSearchInput('');
    updateParams({ ...patch, page: 1 });
  };
  const orNone = (value) => (value === NO_VALUE ? 'none' : value);
  // The status is not one of them: its button is filled in, and "All" is one click away.
  const filters = [
    q && { label: 'Search', value: `“${q}”`, onRemove: setFilter({ q: '' }) },
    company && { label: 'Company', value: orNone(company), onRemove: setFilter({ company: '' }) },
    location && { label: 'Location', value: orNone(location), onRemove: setFilter({ location: '' }) },
    range !== 'all' && {
      label: 'Date',
      value: DATE_RANGES.find(({ id }) => id === range).label,
      onRemove: setFilter({ range: 'all' }),
    },
  ].filter(Boolean);
  const clearFilters = setFilter({ company: '', location: '', range: 'all', q: '' });

  const rowActions = (item) => {
    const later = { name: 'Later', disabled: !canChange, onClick: () => actions.moveToLater([item]) };
    if (item.status === 'skipped') return [later];
    const isFailed = item.status === 'failed';
    return [
      {
        name: isFailed ? 'Retry invite' : 'Send invite',
        sends: true,
        disabled: !canSend,
        onClick: () => actions.send([item], isFailed ? `Retry ${item.name}` : `Later: ${item.name}`),
      },
      ...(isFailed ? [later] : []),
      { name: 'Skip', disabled: !canChange, onClick: () => actions.moveToSkipped([item]) },
    ];
  };

  const showUpdated = (updated) =>
    list.setData((prev) => ({
      ...prev,
      items: prev.items.map((row) => (row._id === updated._id ? updated : row)),
    }));

  const rowProps = (item) => ({
    date: shownDate(item),
    isQueued: isActionable(item) && queuedUrls.has(item.profileUrl),
    busyText: busy?.ids.has(item._id) ? busy.text : '',
    isSelected: selectedIds.has(item._id),
    onSelect: (isShiftHeld) => toggleRow(item._id, isShiftHeld, pageIds),
    note: notes.noteOf(item, showUpdated),
    actions: rowActions(item),
    canChange,
    isConfirming: confirmRemoveId === item._id,
    onAsk: () => setConfirmRemoveId(item._id),
    onCancel: () => setConfirmRemoveId(null),
    onRemove: () => actions.remove([item], () => setConfirmRemoveId(null)),
  });

  const sendAll = total > 0 && SEND_ALL[status];
  const sendAllLabel = sendAll && sendAllText(sendAll.verb, total);
  const hasSelection = selectedRows.length > 0;
  const isPickable = drawnRows.some(isActionable);

  const shownText = () => {
    if (!isCurrent) return loadError ? 'Not loaded' : 'Loading people…';
    const isPartOfAll = filters.length > 0 && status === 'all' && historyTotal !== null && historyTotal >= total;
    return isPartOfAll ? `${total} of ${countOf(historyTotal, 'person', 'people')}` : peopleShown(status, total);
  };

  const closeDialog = () => setOpenDialog('');
  const clearWhenDone = async (action) => {
    if (await action) clearSelection();
  };

  const foot = (hasSelection || result) && (
    <>
      <ActionResult result={result} onClose={closeResult} />
      {hasSelection && (
        <HistorySelection
          selected={selectedRows}
          hint={
            isWholePageSelected && total > rows.length && sendAll
              ? `This is one page of ${total}. To reach every page, clear the selection and use “${sendAllLabel}”.`
              : ''
          }
          sendNote={sendNote}
          canChange={canChange}
          canSend={canSend}
          onSend={(items) => actions.send(items, selectionRunLabel(items))}
          onLater={(items) => clearWhenDone(actions.moveToLater(items))}
          onSkip={() => setOpenDialog('skip')}
          onRemove={() => setOpenDialog('remove')}
          onClear={() => {
            rememberFocus();
            clearSelection();
          }}
        />
      )}
    </>
  );

  return (
    <>
      <WorkPage foot={foot}>
        <div className="head">
          <h1 ref={titleRef} tabIndex={-1}>
            History
          </h1>
          <p className="sub">
            Everyone you invited, saved for later or skipped.
            {sendAll && total > rows.length && ` “${sendAllLabel}” covers every page.`}
            {sendAll && total > MAX_PER_RUN && ` One run sends up to ${MAX_PER_RUN}.`}
            {sendNote && pickSendable(rows).length > 0 && ` ${sendNote}`}
          </p>
          {sendAll && !hasSelection && (
            <button
              type="button"
              className="b go"
              data-sends
              disabled={!canSend}
              onClick={() => actions.sendAll(status, sendAll.runLabel)}
            >
              {busy?.isAll ? busy.text : sendAllLabel}
            </button>
          )}
          <button type="button" className="b" onClick={() => setOpenDialog('runs')}>
            Past runs
          </button>
        </div>

        <HistoryFilters
          counts={data.counts}
          facets={data.facets}
          chosen={params}
          onChange={updateParams}
          search={
            <input
              type="search"
              className="box find"
              aria-label="Find a name, company or note"
              placeholder="Find a person"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          }
        />

        <ShownLine text={shownText()} filters={filters} onClear={clearFilters} />
        <p className="vh" role="status">
          {isCurrent && !isLoading && (total === 0 ? 'Nobody is shown' : `${rows.length} of ${total} shown`)}
        </p>
        <p className="vh" role="status">
          {!result?.isError && result?.text}
        </p>
        <ListError
          error={loadError}
          isShown={isCurrent}
          onRetry={() => {
            rememberFocus();
            refreshList();
          }}
        />

        <div className="stay-put" ref={listRef} aria-busy={Boolean(busy) || (isLoading && !isCurrent)}>
          {!data.listKey && !loadError && <LoadingRows />}
          {isCurrent && rows.length === 0 && (
            <HistoryEmpty
              filters={filters}
              status={status}
              hasOtherStatuses={data.counts?.all > 0}
              historyTotal={historyTotal}
              onClearFilters={clearFilters}
              onShowAll={setFilter({ status: 'all' })}
            />
          )}
          {drawnRows.length > 0 && (
            <HistoryList
              groups={groups}
              status={isCurrent ? status : (data.query?.status ?? 'all')}
              isOff={!isCurrent}
              hasMorePages={data.totalPages > 1}
              isPickable={isPickable}
              selection={{ selectedIds, pageIds, canPick: canEdit, onToggleIds: toggleIds }}
              rowProps={rowProps}
            />
          )}
        </div>

        {data.query === query && data.total > 0 && (
          <Pager
            page={page}
            totalPages={Math.max(1, Math.ceil(data.total / limit))}
            total={data.total}
            limit={limit}
            pageSizes={PAGE_SIZES}
            onPage={(nextPage) => {
              rememberFocus();
              list.goToPage(nextPage);
            }}
            onLimit={(nextLimit) => updateParams({ limit: nextLimit, page: 1 })}
          />
        )}
      </WorkPage>

      {openDialog === 'runs' && <PastRunsDrawer onClose={closeDialog} />}
      {openDialog === 'skip' && (
        <SkipDialog
          items={pickForSkip(selectedRows)}
          onCancel={closeDialog}
          onConfirm={(items, note) => {
            closeDialog();
            if (items.length > 0) clearWhenDone(actions.moveToSkipped(items, note));
          }}
        />
      )}
      {openDialog === 'remove' && (
        <RemoveDialog
          items={selectedRows}
          onCancel={closeDialog}
          onConfirm={() => {
            closeDialog();
            if (selectedRows.length > 0) clearWhenDone(actions.remove(selectedRows));
          }}
        />
      )}
      <SoftCapModal
        isOpen={Boolean(actions.pendingSend)}
        selectedCount={actions.pendingSend?.items.length ?? 0}
        onCancel={actions.cancelSend}
        onProceed={actions.confirmSend}
      />
    </>
  );
}
