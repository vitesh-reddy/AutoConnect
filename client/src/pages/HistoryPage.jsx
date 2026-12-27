import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import HistoryCheckbox from '../components/history/HistoryCheckbox.jsx';
import HistoryFilters from '../components/history/HistoryFilters.jsx';
import HistoryRow from '../components/history/HistoryRow.jsx';
import HistorySelection from '../components/history/HistorySelection.jsx';
import WorkPage from '../components/layout/WorkPage.jsx';
import PastRunsDrawer from '../components/run/PastRunsDrawer.jsx';
import SoftCapModal from '../components/run/SoftCapModal.jsx';
import ConfirmModal from '../components/ui/ConfirmModal.jsx';
import Empty from '../components/ui/Empty.jsx';
import LoadingRows from '../components/ui/LoadingRows.jsx';
import Pager from '../components/ui/Pager.jsx';
import ShownLine from '../components/ui/ShownLine.jsx';
import SkipList from '../components/ui/SkipList.jsx';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { hasLostFocus } from '../hooks/usePageFocus.js';
import { formatDateGroupLabel } from '../lib/format.js';
import { nextSearchQuery } from '../lib/historyQuery.js';
import {
  bulkResultMessage,
  confirmStillSendable,
  isActionable,
  mergeNoteDrafts,
  pickSendable,
  reconcileSelection,
  sharedSearchContext,
} from '../lib/historyRows.js';
import { exceedsSoftCap, sendSettingsError } from '../lib/runSettings.js';
import { countOf } from '../lib/runView.js';

const STATUS_TABS = [
  { id: 'all', label: 'All' },
  { id: 'sent', label: 'Sent' },
  { id: 'accepted', label: 'Accepted' },
  { id: 'later', label: 'Later' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'failed', label: 'Failed' },
];

const HEADINGS = {
  all: (n) => countOf(n, 'person', 'people'),
  sent: (n) => `${countOf(n, 'person', 'people')} invited`,
  accepted: (n) => `${countOf(n, 'person', 'people')} accepted`,
  later: (n) => `${countOf(n, 'person', 'people')} saved for later`,
  skipped: (n) => `${countOf(n, 'person', 'people')} skipped`,
  failed: (n) => `${countOf(n, 'person', 'people')} whose invite failed`,
};

/** What an empty status says. */
const NOBODY = {
  sent: { title: 'No invites waiting', text: 'People you invite are listed here until they accept.' },
  accepted: { title: 'Nobody has accepted yet', text: 'Sync now on Connections finds out who has.' },
  later: { title: 'Nobody saved for later', text: 'Choose Later for a person in Review to keep them here.' },
  skipped: { title: 'Nobody skipped', text: 'Choose Skip for a person in Review to leave them out of later searches.' },
  failed: { title: 'No failed invites', text: 'An invite that could not be sent is listed here, with the reason.' },
};

/** The two lists that can be sent as a whole. `runLabel` names the run in Activity and Past runs. */
const SEND_ALL = {
  later: { verb: 'Send', runLabel: 'Saved for later queue' },
  failed: { verb: 'Retry', runLabel: 'Retry failed queue' },
};
const MAX_PER_RUN = 100;

const sendAllText = (verb, total) => {
  if (total > MAX_PER_RUN) return `${verb} the first ${MAX_PER_RUN} invites`;
  return total === 1 ? `${verb} 1 invite` : `${verb} all ${total} invites`;
};

const DATE_RANGES = [
  { id: 'all', label: 'Any date' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
];

const SORT_OPTIONS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'name_asc', label: 'Name, A to Z' },
  { id: 'company_asc', label: 'Company, A to Z' },
];

const VIEW_MODES = [
  { id: 'list', label: 'List', button: 'List' },
  { id: 'company', label: 'Group by company', button: 'By company' },
  { id: 'date', label: 'Group by date', button: 'By date' },
];

const LIMIT_OPTIONS = [25, 50, 100];
const NO_ROWS = [];

/** The server sorts and filters by the same date: SHOWN_DATE in server/routes/profiles.js. */
function getItemDate(item) {
  return item.status === 'accepted'
    ? item.acceptedAt || item.updatedAt
    : item.status === 'sent'
      ? item.sentAt || item.updatedAt
      : item.updatedAt;
}

export default function HistoryPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    dbConnected,
    browserReady,
    dailyCount,
    runConfig,
    isJobActive,
    job,
    activeBatchProfiles,
    refreshDailyCount,
    startSendJob,
    refreshHistoryCount,
    historyTotal,
  } = useWorkbench();

  const statusParam = STATUS_TABS.some((t) => t.id === searchParams.get('status')) ? searchParams.get('status') : 'all';
  const companyParam = searchParams.get('company') || '';
  const locationParam = searchParams.get('location') || '';
  const rangeParam = DATE_RANGES.some((r) => r.id === searchParams.get('range')) ? searchParams.get('range') : 'all';
  const sortParam = SORT_OPTIONS.some((s) => s.id === searchParams.get('sort')) ? searchParams.get('sort') : 'newest';
  const viewParam = VIEW_MODES.some((v) => v.id === searchParams.get('view')) ? searchParams.get('view') : 'list';
  const limitRaw = Number.parseInt(searchParams.get('limit') || '25', 10);
  const limitParam = LIMIT_OPTIONS.includes(limitRaw) ? limitRaw : 25;
  const pageParam = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1);
  const queryParam = searchParams.get('q') || '';

  const query = useMemo(
    () => ({
      status: statusParam,
      q: queryParam,
      company: companyParam,
      location: locationParam,
      range: rangeParam,
      sort: sortParam,
    }),
    [statusParam, queryParam, companyParam, locationParam, rangeParam, sortParam]
  );
  const listKey = JSON.stringify([query, pageParam, limitParam]);

  const [searchInput, setSearchInput] = useState(queryParam);
  const [data, setData] = useState({
    listKey: '',
    items: [],
    total: 0,
    page: 1,
    totalPages: 1,
    counts: {},
    facets: { companies: [], locations: [], blankCompanyCount: 0 },
  });
  const [loading, setLoading] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [busy, setBusy] = useState(null); // { ids, text, isAll }: the people whom the action under way is about
  const [bulkNotice, setBulkNotice] = useState(null); // { text, complete }
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const loadSeqRef = useRef(0);
  const busyRef = useRef(false);
  const ownQueryRef = useRef(queryParam);
  const titleRef = useRef(null);
  const listRef = useRef(null);
  const focusAfterRef = useRef(null); // { pressed, rows, index }, see rememberFocus

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const lastClickedIdRef = useRef(null);
  const [bulkModal, setBulkModal] = useState(null); // 'skip' | 'remove' | null
  const [bulkSkipNote, setBulkSkipNote] = useState('');

  const [noteDrafts, setNoteDrafts] = useState({});
  const [noteStatus, setNoteStatus] = useState({});
  const [confirmRemoveId, setConfirmRemoveId] = useState(null);
  const [pendingSend, setPendingSend] = useState(null); // { items, label, listParams }

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [runs, setRuns] = useState([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState('');

  /** What the last action did leaves when the next thing starts: another filter, another selection. */
  const closeResult = useCallback(() => {
    setError('');
    setBulkNotice(null);
  }, []);

  const updateParams = useCallback(
    (patch, { replace = false } = {}) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        const isDefault =
          !v ||
          (k === 'status' && v === 'all') ||
          (k === 'range' && v === 'all') ||
          (k === 'sort' && v === 'newest') ||
          (k === 'view' && v === 'list') ||
          (k === 'limit' && String(v) === '25') ||
          (k === 'page' && String(v) === '1');
        if (isDefault) next.delete(k);
        else next.set(k, String(v));
      }
      if (!replace) closeResult();
      if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams, closeResult]
  );

  // Back / Forward moves the query into the input. Our own debounced write must not: the input is already ahead of it.
  useEffect(() => {
    if (ownQueryRef.current === queryParam) return;
    ownQueryRef.current = queryParam;
    setSearchInput(queryParam);
  }, [queryParam]);

  // Clear stale selection & inline delete confirmation whenever filter/page changes.
  useEffect(() => {
    setConfirmRemoveId(null);
    setSelectedIds(new Set());
    lastClickedIdRef.current = null;
  }, [listKey]);

  // Sync debounced search text into the URL query string.
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = nextSearchQuery(searchInput, queryParam);
      if (next === null) return;
      ownQueryRef.current = next;
      updateParams({ q: next, page: 1 }, { replace: true });
    }, 280);
    return () => clearTimeout(timer);
  }, [searchInput, queryParam, updateParams]);

  useEffect(
    () => () => {
      loadSeqRef.current += 1; // A late response must not move the URL after the user has left this page.
    },
    []
  );

  const loadProfiles = async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const res = await api.listProfiles({ ...query, page: pageParam, limit: limitParam });
      if (seq !== loadSeqRef.current) return;
      if (res.page > res.totalPages && pageParam > 1) {
        updateParams({ page: Math.max(1, res.totalPages) }, { replace: true });
        return;
      }
      setNoteDrafts((prev) => mergeNoteDrafts(prev, data.items, res.items));
      setSelectedIds((prev) => reconcileSelection(prev, res.items));
      setData({
        ...res,
        listKey,
        query,
        facets: res.facets || { companies: [], locations: [], blankCompanyCount: 0 },
      });
    } catch (err) {
      if (seq === loadSeqRef.current) setLoadError(err.message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };
  // Timers, awaits and effects below must refresh the list on screen now, not the one they started from.
  const loadProfilesRef = useRef(loadProfiles);
  loadProfilesRef.current = loadProfiles;
  const refreshList = useCallback(() => loadProfilesRef.current(), []);

  useEffect(() => {
    refreshList();
  }, [listKey, refreshList]);

  // A finished run changed these rows, and a returning database can answer a load that failed.
  const wasRef = useRef({ isJobActive, dbConnected });
  useEffect(() => {
    const was = wasRef.current;
    wasRef.current = { isJobActive, dbConnected };
    if ((was.isJobActive && !isJobActive) || (!was.dbConnected && dbConnected && loadError)) refreshList();
  }, [isJobActive, dbConnected, loadError, refreshList]);

  // Rows of another filter or page stay out of sight, so they can never be selected or acted on.
  const isCurrent = data.listKey === listKey;
  const rows = useMemo(() => (isCurrent ? data.items : []), [isCurrent, data.items]);
  const total = isCurrent ? data.total : 0;

  // Next is below a long list. The new page starts where a list starts.
  const isNewPageRef = useRef(false);
  useEffect(() => {
    if (!isCurrent || !isNewPageRef.current) return;
    isNewPageRef.current = false;
    if (listRef.current?.getBoundingClientRect().top < 0) listRef.current.scrollIntoView({ block: 'start' });
  }, [isCurrent]);

  // The run has already picked these people: skipping or removing them here would not stop their invites.
  const queuedUrls = useMemo(
    () => new Set(job?.type === 'send' ? activeBatchProfiles.map((p) => p.profileUrl) : []),
    [job, activeBatchProfiles]
  );
  const canEdit = useCallback((item) => isActionable(item) && !queuedUrls.has(item.profileUrl), [queuedUrls]);

  // The status is not one of them: its button is filled in, and "All" is one click away.
  const filterOff = (patch) => () => {
    rememberFocus();
    if ('q' in patch) setSearchInput('');
    updateParams({ ...patch, page: 1 });
  };
  const filters = [
    queryParam && { label: 'Search', value: `“${queryParam}”`, onRemove: filterOff({ q: '' }) },
    companyParam && {
      label: 'Company',
      value: companyParam === '__none__' ? 'none' : companyParam,
      onRemove: filterOff({ company: '' }),
    },
    locationParam && {
      label: 'Location',
      value: locationParam === '__none__' ? 'none' : locationParam,
      onRemove: filterOff({ location: '' }),
    },
    rangeParam !== 'all' && {
      label: 'Date',
      value: DATE_RANGES.find(({ id }) => id === rangeParam).label,
      onRemove: filterOff({ range: 'all' }),
    },
  ].filter(Boolean);
  const clearFilters = filterOff({ company: '', location: '', range: 'all', q: '' });

  const openPastRuns = async () => {
    setDrawerOpen(true);
    setRunsLoading(true);
    setRunsError('');
    try {
      const res = await api.listRuns(25);
      setRuns(res.items || []);
    } catch (err) {
      setRuns([]);
      setRunsError(err.message);
    } finally {
      setRunsLoading(false);
    }
  };

  const saveNote = async (item) => {
    const nextNote = (noteDrafts[item._id] ?? '').trim();
    if (nextNote === (item.skipNote || '').trim()) return;
    setNoteStatus((prev) => ({ ...prev, [item._id]: { saved: false, error: '' } }));
    try {
      const updated = await api.updateProfile(item._id, { skipNote: nextNote });
      setData((prev) => ({
        ...prev,
        items: prev.items.map((row) => (row._id === item._id ? updated : row)),
      }));
      setNoteDrafts((prev) =>
        (prev[item._id] ?? '').trim() === nextNote ? { ...prev, [item._id]: updated.skipNote || '' } : prev
      );
      setNoteStatus((prev) => ({ ...prev, [item._id]: { saved: true, error: '' } }));
      setTimeout(() => {
        setNoteStatus((prev) => (prev[item._id]?.saved ? { ...prev, [item._id]: { saved: false, error: '' } } : prev));
      }, 2000);
    } catch (err) {
      setNoteStatus((prev) => ({ ...prev, [item._id]: { saved: false, error: err.message } }));
    }
  };

  /**
   * The button just pressed may disappear with its row, its selection or its page. The effect below then moves the
   * keyboard to the row that took its place, or to the heading.
   */
  const rememberFocus = () => {
    const pressed = document.activeElement;
    if (!pressed || pressed === document.body) return;
    const items = [...(listRef.current?.querySelectorAll('li') ?? [])];
    focusAfterRef.current = { pressed, rows, index: items.indexOf(pressed.closest('li')) };
  };

  /** One action at a time: a double click must not send, skip or remove twice. Resolves true on success. */
  const runExclusive = async (action, items = [], text = 'Saving…', isAll = false) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    rememberFocus();
    setBusy({ ids: new Set(items.map((item) => item._id)), text, isAll });
    setBulkLoading(true);
    setError('');
    setBulkNotice(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      busyRef.current = false;
      setBulkLoading(false);
      setBusy(null);
    }
  };

  /** Waits for the new list, so that a changed person says "Saving…" until the row shows the change. */
  const finishAction = async (verb, done, items, suffix) => {
    refreshHistoryCount();
    await refreshList();
    // It stays until the next action. If it went by itself, the filters below it would move under the pointer.
    setBulkNotice({ text: bulkResultMessage(verb, done, items.length, suffix), complete: done >= items.length });
    setSelectedIds((prev) => new Set([...prev].filter((id) => !items.some((item) => item._id === id))));
  };

  // Single rows use the bulk routes too: those refuse a row that was sent or accepted after this list loaded.
  const moveToLater = (items) =>
    runExclusive(async () => {
      const res = await api.bulkUpdateProfiles({ ids: items.map((r) => r._id), status: 'later' });
      await finishAction('Moved', res.updatedCount, items, ' to Later');
    }, items);

  const moveToSkipped = (items, skipNote = '') =>
    runExclusive(async () => {
      const payload = { ids: items.map((r) => r._id), status: 'skipped' };
      if (skipNote) payload.skipNote = skipNote;
      const res = await api.bulkUpdateProfiles(payload);
      await finishAction('Skipped', res.updatedCount, items);
    }, items);

  const removeRows = (items) =>
    runExclusive(async () => {
      const res = await api.bulkDeleteProfiles(items.map((r) => r._id));
      setConfirmRemoveId(null);
      await finishAction('Removed', res.deletedCount, items);
    }, items);

  const executeSend = ({ items, label, listParams }) =>
    runExclusive(
      async () => {
        setPendingSend(null);
        // A run, another tab or a wait on the soft cap may have changed these people since the list loaded.
        const fresh = await api.listProfiles(listParams);
        const ready = confirmStillSendable(items, fresh.items);
        if (!ready) {
          refreshList();
          throw new Error(
            'Nothing was sent: this list has changed since it loaded. Check the updated rows, then send again.'
          );
        }
        await startSendJob({
          selectedProfiles: ready,
          laterProfiles: [],
          skippedProfiles: [],
          searchContext: sharedSearchContext(ready),
          fetchedCount: ready.length,
          label,
          fromReview: false,
        });
        navigate('/activity');
      },
      items,
      'Starting…'
    );

  const sendProfilesNow = async (items, label, listParams = { ...query, page: pageParam, limit: limitParam }) => {
    if (items.length === 0) return;
    const send = { items, label, listParams };
    let overCap = false;
    const checked = await runExclusive(
      async () => {
        // The count in memory can be hours old, or miss invites sent from another tab.
        const { sentLast24h } = (await refreshDailyCount()) || dailyCount;
        const usage = { sentLast24h, dailySoftLimit: runConfig.dailySoftLimit };
        // startSendJob reports invalid settings; a limit that is not a number can't be compared here.
        overCap = !sendSettingsError(runConfig) && exceedsSoftCap(usage, items.length);
      },
      items,
      'Starting…'
    );
    if (!checked) return;
    if (overCap) setPendingSend(send);
    else await executeSend(send);
  };

  const handleSendAllForStatus = async (targetStatus, label) => {
    const listParams = { ...query, status: targetStatus, page: 1, limit: MAX_PER_RUN };
    let items = [];
    await runExclusive(
      async () => {
        const res = await api.listProfiles(listParams);
        if (res.total !== total) {
          refreshList();
          throw new Error(
            'Nothing was sent: this list has changed since it loaded. Check the updated count, then send again.'
          );
        }
        items = res.items;
      },
      rows,
      'Starting…',
      true
    );
    await sendProfilesNow(items, label, listParams);
  };

  // While another list loads, the last one stays in place, faded and out of reach. Nothing jumps, and no action can
  // meet a person who is not in the list that was asked for, because everything else works with `rows`.
  const drawnRows = isCurrent ? rows : loadError ? NO_ROWS : data.items;
  const groupedSections = useMemo(() => {
    if (viewParam === 'list') return [{ key: 'all', label: '', items: drawnRows }];
    const map = new Map();
    for (const item of drawnRows) {
      const label =
        viewParam === 'company' ? item.company || 'No company listed' : formatDateGroupLabel(getItemDate(item));
      if (!map.has(label)) map.set(label, []);
      map.get(label).push(item);
    }
    return [...map.entries()].map(([label, items]) => ({ key: label, label, items }));
  }, [drawnRows, viewParam]);

  const orderedActionableIds = useMemo(() => {
    const ids = [];
    if (!isCurrent) return ids;
    for (const section of groupedSections) {
      for (const item of section.items) {
        if (canEdit(item)) ids.push(item._id);
      }
    }
    return ids;
  }, [groupedSections, isCurrent, canEdit]);

  const selectedRows = useMemo(
    () => rows.filter((item) => canEdit(item) && selectedIds.has(item._id)),
    [rows, canEdit, selectedIds]
  );
  const selectedSendable = useMemo(() => pickSendable(selectedRows), [selectedRows]);
  const selectedToLater = useMemo(
    () => selectedRows.filter((item) => item.status === 'skipped' || item.status === 'failed'),
    [selectedRows]
  );
  const selectedToSkip = useMemo(
    () => selectedRows.filter((item) => item.status === 'later' || item.status === 'failed'),
    [selectedRows]
  );
  const selectedBreakdown = useMemo(() => {
    const c = { later: 0, failed: 0, skipped: 0 };
    for (const r of selectedRows) c[r.status] = (c[r.status] || 0) + 1;
    return [
      c.later ? `${c.later} later` : '',
      c.failed ? `${c.failed} failed` : '',
      c.skipped ? `${c.skipped} skipped` : '',
    ]
      .filter(Boolean)
      .join(', ');
  }, [selectedRows]);

  const allPageSelected = orderedActionableIds.length > 0 && orderedActionableIds.every((id) => selectedIds.has(id));

  const toggleRowSelection = (id, shiftKey = false) => {
    const anchor = lastClickedIdRef.current;
    lastClickedIdRef.current = id;
    closeResult();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && anchor && anchor !== id) {
        const start = orderedActionableIds.indexOf(anchor);
        const end = orderedActionableIds.indexOf(id);
        if (start !== -1 && end !== -1) {
          const [lo, hi] = start < end ? [start, end] : [end, start];
          const shouldSelect = !prev.has(id);
          for (let i = lo; i <= hi; i++) {
            if (shouldSelect) next.add(orderedActionableIds[i]);
            else next.delete(orderedActionableIds[i]);
          }
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleIds = (ids) => {
    if (ids.length === 0) return;
    closeResult();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
    lastClickedIdRef.current = ids[ids.length - 1];
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    lastClickedIdRef.current = null;
  };

  const handleBulkMoveToLater = async () => {
    if (await moveToLater(selectedToLater)) clearSelection();
  };

  const handleBulkSkipConfirm = async () => {
    setBulkModal(null);
    if (selectedToSkip.length === 0) return;
    if (await moveToSkipped(selectedToSkip, bulkSkipNote.trim())) clearSelection();
  };

  const handleBulkRemoveConfirm = async () => {
    setBulkModal(null);
    if (selectedRows.length === 0) return;
    if (await removeRows(selectedRows)) clearSelection();
  };

  const sendSelectedNow = () => {
    if (selectedSendable.length === 0) return;
    const hasLater = selectedSendable.some((r) => r.status === 'later');
    const hasFailed = selectedSendable.some((r) => r.status === 'failed');
    const label =
      hasLater && hasFailed
        ? `Selected history (${selectedSendable.length})`
        : hasFailed
          ? `Retry ${selectedSendable.length} failed`
          : `Send ${selectedSendable.length} saved for later`;
    sendProfilesNow(selectedSendable, label);
  };

  const allSelectedAreSkipped = selectedRows.length > 0 && selectedRows.every((r) => r.status === 'skipped');

  const canChange = dbConnected && !bulkLoading;
  const canSend = canChange && browserReady && !isJobActive;

  useEffect(() => {
    const next = focusAfterRef.current;
    if (!next || bulkLoading || (!isCurrent && !loadError)) return;
    if (rows !== next.rows) focusAfterRef.current = null;
    if (!hasLostFocus()) return;
    const { pressed, index } = next;
    const items = listRef.current?.querySelectorAll('li') ?? [];
    const row = index >= 0 ? items[Math.min(index, items.length - 1)] : null;
    const isUsable = pressed.isConnected && !pressed.disabled;
    const target = (isUsable && pressed) || row?.querySelector('.named a') || titleRef.current;
    target?.focus({ preventScroll: true });
  }, [rows, bulkLoading, isCurrent, loadError, selectedRows]);

  const clearSelectionByHand = () => {
    rememberFocus();
    clearSelection();
  };

  const isPickable = drawnRows.some(isActionable);
  const drawnStatus = isCurrent ? statusParam : (data.query?.status ?? 'all'); // Each status has its own columns.

  const rowActions = (item) => {
    const later = { name: 'Later', disabled: !canChange, onClick: () => moveToLater([item]) };
    if (item.status === 'skipped') return [later];
    const isFailed = item.status === 'failed';
    return [
      {
        name: isFailed ? 'Retry invite' : 'Send invite',
        sends: true,
        disabled: !canSend,
        onClick: () => sendProfilesNow([item], isFailed ? `Retry ${item.name}` : `Later: ${item.name}`),
      },
      ...(isFailed ? [later] : []),
      { name: 'Skip', disabled: !canChange, onClick: () => moveToSkipped([item]) },
    ];
  };

  const renderRow = (item) => (
    <HistoryRow
      key={item._id}
      item={item}
      date={getItemDate(item)}
      isQueued={isActionable(item) && queuedUrls.has(item.profileUrl)}
      busyText={busy?.ids.has(item._id) ? busy.text : ''}
      isPickable={isPickable}
      isSelected={selectedIds.has(item._id)}
      onSelect={(shiftKey) => toggleRowSelection(item._id, shiftKey)}
      note={{
        value: noteDrafts[item._id] ?? '',
        status: noteStatus[item._id] || {},
        onChange: (value) => setNoteDrafts((prev) => ({ ...prev, [item._id]: value })),
        onSave: () => saveNote(item),
        onRevert: () => {
          setNoteDrafts((prev) => ({ ...prev, [item._id]: item.skipNote || '' }));
          setNoteStatus((prev) => ({ ...prev, [item._id]: { saved: false, error: '' } }));
        },
      }}
      actions={rowActions(item)}
      canChange={canChange}
      isConfirming={confirmRemoveId === item._id}
      onAsk={() => setConfirmRemoveId(item._id)}
      onCancel={() => setConfirmRemoveId(null)}
      onRemove={() => removeRows([item])}
    />
  );

  const renderGroup = ({ key, label, items }) => {
    const ids = items.filter(canEdit).map((item) => item._id);
    return (
      <section key={key}>
        {label && (
          <div className="group-head">
            {ids.length > 0 && (
              <HistoryCheckbox
                ids={ids}
                selectedIds={selectedIds}
                onToggle={toggleIds}
                label={`Select everyone listed under ${label}`}
              />
            )}
            <h2>{label}</h2>
            <span className="quiet small">
              {data.totalPages > 1 ? `${items.length} on this page` : countOf(items.length, 'person', 'people')}
            </span>
          </div>
        )}
        <ul
          className={`people ${drawnStatus} ${isPickable ? '' : 'plain'}`}
          role="list"
          aria-label={label || 'People in History'}
        >
          {items.map(renderRow)}
        </ul>
      </section>
    );
  };

  const isEmpty = isCurrent && rows.length === 0;
  const renderEmpty = () => {
    if (filters.length > 0) {
      const elsewhere = statusParam !== 'all' && data.counts?.all > 0;
      return (
        <Empty
          title="Nobody matches these filters"
          text={`Filtered by ${filters.map(({ label, value }) => `${label.toLowerCase()} ${value}`).join(', ')}.`}
        >
          <button type="button" className="b main" onClick={clearFilters}>
            Clear filters
          </button>
          {elsewhere && (
            <button type="button" className="b" onClick={filterOff({ status: 'all' })}>
              Show every status
            </button>
          )}
        </Empty>
      );
    }
    if (statusParam !== 'all' && historyTotal !== 0) {
      return (
        <Empty title={NOBODY[statusParam].title} text={NOBODY[statusParam].text}>
          <button type="button" className="b" onClick={filterOff({ status: 'all' })}>
            Show everyone
          </button>
        </Empty>
      );
    }
    return (
      <Empty title="Nobody here yet" text="Everyone you invite, save for later or skip is listed here.">
        <Link className="b main" to="/search">
          Find people
        </Link>
      </Empty>
    );
  };
  const shownText = isCurrent
    ? filters.length > 0 && statusParam === 'all' && historyTotal !== null && historyTotal >= total
      ? `${total} of ${countOf(historyTotal, 'person', 'people')}`
      : HEADINGS[statusParam](total)
    : loadError
      ? 'Not loaded'
      : 'Loading people…';

  const sendAll = total > 0 && SEND_ALL[statusParam];
  const sendAllLabel = sendAll && sendAllText(sendAll.verb, total);
  const sendNote = isJobActive ? 'A run is active. You can send when it ends.' : '';
  const hasSelection = selectedRows.length > 0;
  const result = error || bulkNotice?.text;

  const foot = (hasSelection || result) && (
    <>
      {result && (
        <div className={`say ${error || !bulkNotice.complete ? 'bad' : ''}`}>
          <p role={error ? 'alert' : undefined}>{result}</p>
          <button type="button" className="b small" onClick={closeResult}>
            Close
          </button>
        </div>
      )}
      {hasSelection && (
        <HistorySelection
          selected={selectedRows}
          sendable={selectedSendable}
          toLater={selectedToLater}
          toSkip={selectedToSkip}
          breakdown={
            selectedRows.length !== selectedSendable.length && selectedSendable.length > 0 ? selectedBreakdown : ''
          }
          hint={
            allPageSelected && total > rows.length && sendAll
              ? `This is one page of ${total}. To reach every page, clear the selection and use “${sendAllLabel}”.`
              : ''
          }
          sendNote={sendNote}
          canChange={canChange}
          canSend={canSend}
          onSend={sendSelectedNow}
          onLater={handleBulkMoveToLater}
          onSkip={() => {
            setBulkSkipNote('');
            setBulkModal('skip');
          }}
          onRemove={() => setBulkModal('remove')}
          onClear={clearSelectionByHand}
        />
      )}
    </>
  );

  const skipCount = countOf(selectedToSkip.length, 'person', 'people');
  const removeCount = countOf(selectedRows.length, 'person', 'people');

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
            {sendNote && rows.some((item) => pickSendable([item]).length > 0) && ` ${sendNote}`}
          </p>
          {sendAll && !hasSelection && (
            <button
              type="button"
              className="b go"
              data-sends
              disabled={!canSend}
              onClick={() => handleSendAllForStatus(statusParam, sendAll.runLabel)}
            >
              {busy?.isAll ? busy.text : sendAllLabel}
            </button>
          )}
          <button type="button" className="b" onClick={openPastRuns}>
            Past runs
          </button>
        </div>

        <HistoryFilters
          statuses={STATUS_TABS}
          counts={data.counts}
          facets={data.facets}
          ranges={DATE_RANGES}
          sorts={SORT_OPTIONS}
          views={VIEW_MODES}
          chosen={{
            status: statusParam,
            company: companyParam,
            location: locationParam,
            range: rangeParam,
            sort: sortParam,
            view: viewParam,
          }}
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

        <ShownLine text={shownText} filters={filters} onClear={clearFilters} />
        <p className="vh" role="status">
          {isCurrent && !loading && (total === 0 ? 'Nobody is shown' : `${rows.length} of ${total} shown`)}
        </p>
        <p className="vh" role="status">
          {bulkNotice?.text}
        </p>
        {loadError && (
          <p className="say bad" role="alert">
            {isCurrent ? 'This list could not be refreshed.' : 'This list could not be loaded.'} {loadError}{' '}
            <button
              type="button"
              className="b small"
              onClick={() => {
                rememberFocus();
                refreshList();
              }}
            >
              Try again
            </button>
          </p>
        )}

        <div className="stay-put" ref={listRef} aria-busy={bulkLoading || (loading && !isCurrent)}>
          {!data.listKey && !loadError && <LoadingRows />}
          {isEmpty && renderEmpty()}
          {drawnRows.length > 0 && (
            <SkipList isOff={!isCurrent}>
              <div className={`people cols ${drawnStatus} ${isPickable ? '' : 'plain'}`}>
                {isPickable && (
                  <label className="tickbox">
                    <HistoryCheckbox ids={orderedActionableIds} selectedIds={selectedIds} onToggle={toggleIds} />
                    <span className="all">Select this page</span>
                  </label>
                )}
                <span aria-hidden="true" className="c-who">
                  Person
                </span>
                <span aria-hidden="true">Company and place</span>
                <span aria-hidden="true">Status</span>
                <span aria-hidden="true">Reason or search</span>
              </div>
              {groupedSections.map(renderGroup)}
            </SkipList>
          )}
        </div>

        {data.query === query && data.total > 0 && (
          <Pager
            page={pageParam}
            totalPages={Math.max(1, Math.ceil(data.total / limitParam))}
            total={data.total}
            limit={limitParam}
            pageSizes={LIMIT_OPTIONS}
            onPage={(page) => {
              rememberFocus();
              isNewPageRef.current = true;
              updateParams({ page });
            }}
            onLimit={(limit) => updateParams({ limit, page: 1 })}
          />
        )}
      </WorkPage>

      <PastRunsDrawer
        isOpen={drawerOpen}
        runs={runs}
        loading={runsLoading}
        error={runsError}
        onClose={() => setDrawerOpen(false)}
      />

      <SoftCapModal
        isOpen={Boolean(pendingSend)}
        sentLast24h={dailyCount.sentLast24h}
        dailySoftLimit={runConfig.dailySoftLimit}
        selectedCount={pendingSend?.items?.length ?? 0}
        onCancel={() => setPendingSend(null)}
        onProceed={() => pendingSend && executeSend(pendingSend)}
      />

      <ConfirmModal
        isOpen={bulkModal === 'skip'}
        title={`Skip ${skipCount}?`}
        description="Future searches leave them out. A reason you type here is saved with each of them."
        inputLabel="Reason, if you want to keep one"
        inputValue={bulkSkipNote}
        onInputChange={setBulkSkipNote}
        confirmLabel={`Skip ${skipCount}`}
        onCancel={() => {
          setBulkModal(null);
          setBulkSkipNote('');
        }}
        onConfirm={handleBulkSkipConfirm}
      />

      <ConfirmModal
        isOpen={bulkModal === 'remove'}
        title={allSelectedAreSkipped ? `Undo the skip for ${removeCount}?` : `Remove ${removeCount}?`}
        description={
          allSelectedAreSkipped
            ? 'They leave History, together with their notes, and searches can find them again.'
            : 'They leave History, and searches can find them again. People you already invited are not touched.'
        }
        confirmLabel={allSelectedAreSkipped ? `Undo ${countOf(selectedRows.length, 'skip')}` : `Remove ${removeCount}`}
        onCancel={() => setBulkModal(null)}
        onConfirm={handleBulkRemoveConfirm}
      />
    </>
  );
}
