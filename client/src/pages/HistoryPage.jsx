import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import PastRunsDrawer from '../components/PastRunsDrawer.jsx';
import SoftCapModal from '../components/SoftCapModal.jsx';
import { exceedsSoftCap, sendSettingsError } from '../utils/runSettings.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { formatDateGroupLabel, formatDateTime, formatSearchTag } from './lib/format.js';
import { nextSearchQuery, pageWindow, withCurrentOption } from './lib/historyQuery.js';
import {
  bulkResultMessage,
  confirmStillSendable,
  isActionable,
  mergeNoteDrafts,
  pickSendable,
  reconcileSelection,
  sharedSearchContext,
} from './lib/historyRows.js';

function IndeterminateCheckbox({ checked, indeterminate, disabled, onChange, ariaLabel }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate && !checked);
  }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      aria-label={ariaLabel}
      className="h-4 w-4 cursor-pointer rounded accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-35"
    />
  );
}

const STATUS_TABS = [
  { id: 'all', label: 'All' },
  { id: 'sent', label: 'Sent' },
  { id: 'later', label: 'Later' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'failed', label: 'Failed' },
  { id: 'accepted', label: 'Accepted' },
];

const STATUS_TEXT = {
  sent: 'text-ok bg-[var(--ok-soft)]',
  later: 'text-warn bg-[var(--warn-soft)]',
  skipped: 'text-quiet bg-[var(--muted-soft)]',
  failed: 'text-danger bg-[var(--danger-soft)]',
  accepted: 'text-accent bg-accent-soft',
};

const DATE_RANGES = [
  { id: 'all', label: 'Any time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
];

const SORT_OPTIONS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'name_asc', label: 'Name (A–Z)' },
  { id: 'company_asc', label: 'Company (A–Z)' },
];

const VIEW_MODES = [
  { id: 'list', label: 'List' },
  { id: 'company', label: 'By company' },
  { id: 'date', label: 'By date' },
];

const LIMIT_OPTIONS = [25, 50, 100];

const optionLabel = ({ value, count }) => (count === null ? value : `${value} (${count})`);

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
  } = useWorkbench();

  const statusParam = STATUS_TABS.some((t) => t.id === searchParams.get('status'))
    ? searchParams.get('status')
    : 'all';
  const companyParam = searchParams.get('company') || '';
  const locationParam = searchParams.get('location') || '';
  const rangeParam = DATE_RANGES.some((r) => r.id === searchParams.get('range'))
    ? searchParams.get('range')
    : 'all';
  const sortParam = SORT_OPTIONS.some((s) => s.id === searchParams.get('sort'))
    ? searchParams.get('sort')
    : 'newest';
  const viewParam = VIEW_MODES.some((v) => v.id === searchParams.get('view'))
    ? searchParams.get('view')
    : 'list';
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
  const [bulkNotice, setBulkNotice] = useState(null); // { text, complete }
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const loadSeqRef = useRef(0);
  const busyRef = useRef(false);
  const noticeTimerRef = useRef(null);
  const ownQueryRef = useRef(queryParam);
  const skipNoteSaveRef = useRef(false);

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const lastClickedIdRef = useRef(null);
  const shiftHeldRef = useRef(false);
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
      if (!replace) setError('');
      if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams]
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
      clearTimeout(noticeTimerRef.current);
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

  // The run has already picked these people: skipping or removing them here would not stop their invites.
  const queuedUrls = useMemo(
    () => new Set(job?.type === 'send' ? activeBatchProfiles.map((p) => p.profileUrl) : []),
    [job, activeBatchProfiles]
  );
  const canEdit = useCallback(
    (item) => isActionable(item) && !queuedUrls.has(item.profileUrl),
    [queuedUrls]
  );

  const hasActiveFilters = Boolean(
    statusParam !== 'all' ||
      companyParam ||
      locationParam ||
      rangeParam !== 'all' ||
      queryParam
  );

  const clearAllFilters = () => {
    setSearchInput('');
    updateParams({
      status: 'all',
      company: '',
      location: '',
      range: 'all',
      q: '',
      page: 1,
    });
  };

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

  const showNotice = (text, complete = true) => {
    clearTimeout(noticeTimerRef.current);
    setBulkNotice({ text, complete });
    noticeTimerRef.current = setTimeout(() => setBulkNotice(null), complete ? 3000 : 8000);
  };

  /** One action at a time: a double click must not send, skip or remove twice. Resolves true on success. */
  const runExclusive = async (action) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBulkLoading(true);
    setError('');
    try {
      await action();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      busyRef.current = false;
      setBulkLoading(false);
    }
  };

  const finishAction = (verb, done, items, suffix) => {
    showNotice(bulkResultMessage(verb, done, items.length, suffix), done >= items.length);
    setSelectedIds((prev) => new Set([...prev].filter((id) => !items.some((item) => item._id === id))));
    refreshList();
    refreshHistoryCount();
  };

  // Single rows use the bulk routes too: those refuse a row that was sent or accepted after this list loaded.
  const moveToLater = (items) =>
    runExclusive(async () => {
      const res = await api.bulkUpdateProfiles({ ids: items.map((r) => r._id), status: 'later' });
      finishAction('Moved', res.updatedCount, items, ' to Later');
    });

  const moveToSkipped = (items, skipNote = '') =>
    runExclusive(async () => {
      const payload = { ids: items.map((r) => r._id), status: 'skipped' };
      if (skipNote) payload.skipNote = skipNote;
      const res = await api.bulkUpdateProfiles(payload);
      finishAction('Skipped', res.updatedCount, items);
    });

  const removeRows = (items) =>
    runExclusive(async () => {
      const res = await api.bulkDeleteProfiles(items.map((r) => r._id));
      setConfirmRemoveId(null);
      finishAction('Removed', res.deletedCount, items);
    });

  const executeSend = ({ items, label, listParams }) =>
    runExclusive(async () => {
      setPendingSend(null);
      // A run, another tab or a wait on the soft cap may have changed these people since the list loaded.
      const fresh = await api.listProfiles(listParams);
      const ready = confirmStillSendable(items, fresh.items);
      if (!ready) {
        refreshList();
        throw new Error('Nothing was sent: this list has changed since it loaded. Check the updated rows, then send again.');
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
    });

  const sendProfilesNow = async (items, label, listParams = { ...query, page: pageParam, limit: limitParam }) => {
    if (items.length === 0) return;
    const send = { items, label, listParams };
    let overCap = false;
    const checked = await runExclusive(async () => {
      // The count in memory can be hours old, or miss invites sent from another tab.
      const { sentLast24h } = (await refreshDailyCount()) || dailyCount;
      const usage = { sentLast24h, dailySoftLimit: runConfig.dailySoftLimit };
      // startSendJob reports invalid settings; a limit that is not a number can't be compared here.
      overCap = !sendSettingsError(runConfig) && exceedsSoftCap(usage, items.length);
    });
    if (!checked) return;
    if (overCap) setPendingSend(send);
    else await executeSend(send);
  };

  const handleSendAllForStatus = async (targetStatus, label) => {
    const listParams = { ...query, status: targetStatus, page: 1, limit: 100 };
    let items = [];
    await runExclusive(async () => {
      const res = await api.listProfiles(listParams);
      if (res.total !== total) {
        refreshList();
        throw new Error('Nothing was sent: this list has changed since it loaded. Check the updated count, then send again.');
      }
      items = res.items;
    });
    await sendProfilesNow(items, label, listParams);
  };

  const groupedSections = useMemo(() => {
    if (viewParam === 'list') return [{ key: 'all', label: '', items: rows }];
    const map = new Map();
    for (const item of rows) {
      const label =
        viewParam === 'company'
          ? item.company || 'No company listed'
          : formatDateGroupLabel(getItemDate(item));
      if (!map.has(label)) map.set(label, []);
      map.get(label).push(item);
    }
    return [...map.entries()].map(([label, items]) => ({ key: label, label, items }));
  }, [rows, viewParam]);

  const orderedActionableIds = useMemo(() => {
    const ids = [];
    for (const section of groupedSections) {
      for (const item of section.items) {
        if (canEdit(item)) ids.push(item._id);
      }
    }
    return ids;
  }, [groupedSections, canEdit]);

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
      .join(' · ');
  }, [selectedRows]);

  const allPageSelected =
    orderedActionableIds.length > 0 && orderedActionableIds.every((id) => selectedIds.has(id));
  const somePageSelected = orderedActionableIds.some((id) => selectedIds.has(id));

  const toggleRowSelection = (id, shiftKey = false) => {
    const anchor = lastClickedIdRef.current;
    lastClickedIdRef.current = id;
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

  const sendSelectedLabel = (() => {
    const hasLater = selectedSendable.some((r) => r.status === 'later');
    const hasFailed = selectedSendable.some((r) => r.status === 'failed');
    if (hasLater && hasFailed) return `Send & retry (${selectedSendable.length})`;
    if (hasFailed) return `Retry (${selectedSendable.length})`;
    return `Send (${selectedSendable.length})`;
  })();

  const allSelectedAreSkipped =
    selectedRows.length > 0 && selectedRows.every((r) => r.status === 'skipped');

  const { start: startIdx, end: endIdx } = pageWindow({ page: data.page, total, limit: limitParam });
  const showActionsCol = rows.some(isActionable);
  const colSpan = showActionsCol ? 7 : 5;
  const canChange = dbConnected && !bulkLoading;
  const canSend = canChange && browserReady && !isJobActive;
  const bulkCount = Math.min(100, total);

  const renderRow = (item) => {
    const avatarSrc = item.avatarUrl || '';
    const displayDate = getItemDate(item);
    const ns = noteStatus[item._id] || {};
    const isEditable = canEdit(item);
    const isSelected = isEditable && selectedIds.has(item._id);

    return (
      <tr key={item._id} className={isSelected ? 'bg-accent-soft/45' : 'hover:bg-hover/60'}>
        {showActionsCol && (
          <td className="w-10 py-3 pr-2 align-middle">
            {isEditable && (
              <input
                type="checkbox"
                checked={isSelected}
                onClick={(e) => {
                  shiftHeldRef.current = e.shiftKey;
                }}
                onChange={() => {
                  const useShift = shiftHeldRef.current;
                  shiftHeldRef.current = false;
                  toggleRowSelection(item._id, useShift);
                }}
                aria-label={`Select ${item.name}`}
                className="h-4 w-4 cursor-pointer rounded accent-[var(--accent)]"
              />
            )}
          </td>
        )}
        <td className="max-w-0 py-3 pr-4 align-middle">
          <div className="flex items-center gap-3">
            <a
              href={item.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${item.name} on LinkedIn`}
              className="shrink-0"
            >
              <ProfileAvatar name={item.name} src={avatarSrc} size="sm" />
            </a>
            <div className="min-w-0 flex-1">
              <a
                href={item.profileUrl}
                target="_blank"
                rel="noopener noreferrer"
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
        <td className="max-w-0 py-3 pr-4 align-middle">
          <p className="truncate text-[12.5px] font-medium text-ink">{item.company || '—'}</p>
          <p className="truncate text-[12px] text-faint">{item.location || '—'}</p>
        </td>
        <td className="py-3 pr-4 align-middle">
          <span
            className={`inline-flex rounded-control px-2 py-0.5 text-[11.5px] font-semibold capitalize ${
              STATUS_TEXT[item.status] || 'text-quiet bg-[var(--muted-soft)]'
            }`}
          >
            {item.status}
          </span>
        </td>
        <td className="num whitespace-nowrap py-3 pr-4 align-middle text-[12px] text-quiet">
          {formatDateTime(displayDate)}
        </td>
        <td className="max-w-0 py-3 pr-4 align-middle">
          {item.status === 'skipped' ? (
            <div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={500}
                  aria-label={`Skip note for ${item.name}`}
                  value={noteDrafts[item._id] ?? ''}
                  onChange={(e) =>
                    setNoteDrafts((prev) => ({ ...prev, [item._id]: e.target.value }))
                  }
                  onBlur={() => {
                    if (!skipNoteSaveRef.current) saveNote(item);
                    skipNoteSaveRef.current = false;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    else if (e.key === 'Escape') {
                      skipNoteSaveRef.current = true;
                      setNoteDrafts((prev) => ({ ...prev, [item._id]: item.skipNote || '' }));
                      setNoteStatus((prev) => ({ ...prev, [item._id]: { saved: false, error: '' } }));
                      e.currentTarget.blur();
                    }
                  }}
                  className={`h-7 w-full rounded-control border bg-subtle px-2 text-[12px] text-ink ${
                    ns.error ? 'border-danger' : 'border-line'
                  }`}
                />
                {ns.saved && <span className="shrink-0 text-[11px] font-medium text-ok">Saved</span>}
              </div>
              {ns.error && (
                <p className="mt-0.5 truncate text-[11px] text-danger" title={ns.error}>
                  {ns.error}
                </p>
              )}
            </div>
          ) : item.status === 'failed' ? (
            <p className="truncate text-[12px] text-danger" title={item.errorReason || undefined}>
              {item.errorReason || '—'}
            </p>
          ) : (
            <p
              className="truncate font-mono text-[11.5px] text-faint"
              title={item.errorReason || formatSearchTag(item.searchContext)}
            >
              {item.errorReason || formatSearchTag(item.searchContext)}
            </p>
          )}
        </td>
        {showActionsCol && (
          <td className="whitespace-nowrap py-3 text-right align-middle text-[12px]">
            {queuedUrls.has(item.profileUrl) && isActionable(item) && (
              <span className="text-faint">In the current run</span>
            )}

            {isEditable &&
              item.status === 'skipped' &&
              (confirmRemoveId === item._id ? (
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!canChange}
                    onClick={() => removeRows([item])}
                    className="cursor-pointer font-semibold text-danger hover:underline disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveId(null)}
                    className="cursor-pointer text-quiet hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={!canChange}
                    onClick={() => moveToLater([item])}
                    className="cursor-pointer font-medium text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Later
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveId(item._id)}
                    className="cursor-pointer font-medium text-quiet hover:text-ink"
                  >
                    Un-skip
                  </button>
                </div>
              ))}

            {isEditable &&
              item.status !== 'skipped' &&
              (confirmRemoveId === item._id ? (
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!canChange}
                    onClick={() => removeRows([item])}
                    className="cursor-pointer font-semibold text-danger hover:underline disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveId(null)}
                    className="cursor-pointer text-quiet hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={!canSend}
                    onClick={() =>
                      sendProfilesNow(
                        [item],
                        item.status === 'failed' ? `Retry ${item.name}` : `Later: ${item.name}`
                      )
                    }
                    className="cursor-pointer font-semibold text-accent hover:underline disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {item.status === 'failed' ? 'Retry' : 'Send'}
                  </button>
                  <button
                    type="button"
                    disabled={!canChange}
                    onClick={() => moveToSkipped([item])}
                    className="cursor-pointer text-quiet hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Skip
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveId(item._id)}
                    className="cursor-pointer text-faint hover:text-danger"
                  >
                    Remove
                  </button>
                </div>
              ))}
          </td>
        )}
      </tr>
    );
  };

  return (
    <div className={`mx-auto max-w-6xl px-6 pt-8 lg:px-10 lg:pt-10 ${selectedRows.length > 0 ? 'pb-44 sm:pb-28' : 'pb-10'}`}>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-ink">History</h1>
          <p className="mt-1 text-[13.5px] text-quiet">
            Filter, sort, and group everyone you&apos;ve contacted, deferred, or skipped.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {statusParam === 'later' && total > 0 && (
            <button
              type="button"
              disabled={!canSend}
              onClick={() => handleSendAllForStatus('later', 'Saved for later queue')}
              className="num h-8 cursor-pointer rounded-control bg-accent px-3.5 text-[12.5px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {bulkLoading ? 'Loading…' : `Send all later (${bulkCount})`}
            </button>
          )}
          {statusParam === 'failed' && total > 0 && (
            <button
              type="button"
              disabled={!canSend}
              onClick={() => handleSendAllForStatus('failed', 'Retry failed queue')}
              className="num h-8 cursor-pointer rounded-control bg-accent px-3.5 text-[12.5px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {bulkLoading ? 'Loading…' : `Retry all failed (${bulkCount})`}
            </button>
          )}
          <button
            type="button"
            onClick={openPastRuns}
            className="h-8 cursor-pointer rounded-control border border-line-strong bg-surface px-3.5 text-[12.5px] font-medium text-ink hover:bg-hover"
          >
            Past runs
          </button>
        </div>
      </header>

      {/* Underline status tabs */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-line">
        <div className="flex flex-wrap items-center gap-5" role="tablist" aria-label="Filter history by status">
          {STATUS_TABS.map((tab) => {
            const active = statusParam === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => updateParams({ status: tab.id, page: 1 })}
                className={`relative cursor-pointer pb-2.5 text-[13px] font-medium transition-colors ${
                  active ? 'text-ink' : 'text-faint hover:text-ink'
                }`}
              >
                {tab.label}{' '}
                <span className="num ml-0.5 text-[12px]">
                  {data.counts?.[tab.id] ?? '–'}
                </span>
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>

        <input
          type="search"
          aria-label="Search history"
          placeholder="Search name, company, role, note…"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="mb-2 h-8 w-full max-w-xs rounded-control border border-line bg-subtle px-3 text-[12.5px] text-ink placeholder:text-faint focus:border-accent"
        />
      </div>

      {/* Segregation toolbar: company, location, date range, sort, grouping */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3 text-[12.5px]">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <select
            aria-label="Filter by company"
            value={companyParam}
            onChange={(e) => updateParams({ company: e.target.value, page: 1 })}
            className="h-8 max-w-full sm:max-w-60 rounded-control border border-line bg-subtle px-2.5 text-[12.5px] text-ink"
          >
            <option value="">All companies</option>
            {withCurrentOption(data.facets.companies, companyParam).map((c) => (
              <option key={c.value} value={c.value}>
                {optionLabel(c)}
              </option>
            ))}
            {(data.facets.blankCompanyCount > 0 || companyParam === '__none__') && (
              <option value="__none__">No company ({data.facets.blankCompanyCount})</option>
            )}
          </select>

          <select
            aria-label="Filter by location"
            value={locationParam}
            onChange={(e) => updateParams({ location: e.target.value, page: 1 })}
            className="h-8 max-w-full sm:max-w-60 rounded-control border border-line bg-subtle px-2.5 text-[12.5px] text-ink"
          >
            <option value="">All locations</option>
            {withCurrentOption(data.facets.locations, locationParam).map((l) => (
              <option key={l.value} value={l.value}>
                {optionLabel(l)}
              </option>
            ))}
            <option value="__none__">No location</option>
          </select>

          <select
            aria-label="Filter by date range"
            value={rangeParam}
            onChange={(e) => updateParams({ range: e.target.value, page: 1 })}
            className="h-8 rounded-control border border-line bg-subtle px-2.5 text-[12.5px] text-ink"
          >
            {DATE_RANGES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort history"
            value={sortParam}
            onChange={(e) => updateParams({ sort: e.target.value, page: 1 })}
            className="h-8 rounded-control border border-line bg-subtle px-2.5 text-[12.5px] text-ink"
          >
            {SORT_OPTIONS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="ml-1 cursor-pointer font-medium text-accent hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Group view"
          className="inline-flex rounded-control border border-line bg-subtle p-0.5 text-[12px]"
        >
          {VIEW_MODES.map((mode) => {
            const active = viewParam === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateParams({ view: mode.id })}
                className={`cursor-pointer rounded-[4px] px-2.5 py-1 font-medium transition-colors ${
                  active
                    ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-inset ring-line'
                    : 'text-faint hover:text-ink'
                }`}
              >
                {mode.label}
              </button>
            );
          })}
        </div>
      </div>

      <div role="status">
        {bulkNotice && (
          <p
            className={`mt-4 rounded-control px-4 py-2.5 text-[13px] font-medium ${
              bulkNotice.complete ? 'bg-[var(--ok-soft)] text-ok' : 'bg-[var(--warn-soft)] text-warn'
            }`}
          >
            {bulkNotice.text}
          </p>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="mt-4 rounded-control bg-[var(--danger-soft)] px-4 py-2.5 text-[13px] font-medium text-danger"
        >
          {error}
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

      {/* Open Table (flat or grouped by company / date) */}
      <div className="overflow-x-auto">
        <table aria-busy={loading} className="w-full min-w-[860px] border-collapse text-left text-[13.5px]">
          <thead className="border-b border-line text-[11.5px] font-semibold text-faint">
            <tr>
              {showActionsCol && (
                <th className="w-10 py-3 pr-2">
                  <IndeterminateCheckbox
                    checked={allPageSelected}
                    indeterminate={somePageSelected}
                    disabled={orderedActionableIds.length === 0}
                    onChange={() => toggleIds(orderedActionableIds)}
                    ariaLabel="Select all actionable profiles on this page"
                  />
                </th>
              )}
              <th className={`${showActionsCol ? 'w-[28%]' : 'w-[30%]'} py-3 pr-4`}>Person</th>
              <th className={`${showActionsCol ? 'w-[17%]' : 'w-[18%]'} py-3 pr-4`}>Company &amp; location</th>
              <th className="w-[10%] py-3 pr-4">Status</th>
              <th className="w-[14%] py-3 pr-4">Date</th>
              <th className={`${showActionsCol ? 'w-[14%]' : 'w-[28%]'} py-3 pr-4`}>Note / query</th>
              {showActionsCol && <th className="w-[14%] py-3 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {!isCurrent && !loadError && (
              <tr>
                <td colSpan={colSpan} className="py-12 text-center text-[13px] text-faint">
                  Loading profiles…
                </td>
              </tr>
            )}
            {isCurrent && rows.length === 0 && (
              <tr>
                <td colSpan={colSpan} className="py-12 text-center text-[13px] text-faint">
                  <p>
                    {hasActiveFilters
                      ? 'No profiles match these filters.'
                      : 'No profiles yet. Everyone you send, save for later or skip is listed here.'}
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="mt-2.5 cursor-pointer text-[12.5px] font-medium text-accent hover:underline"
                    >
                      Clear filters
                    </button>
                  )}
                </td>
              </tr>
            )}
            {rows.length > 0 &&
              groupedSections.map((group) => {
                const groupActionableIds = group.items
                  .filter(canEdit)
                  .map((item) => item._id);
                const groupAllSelected =
                  groupActionableIds.length > 0 &&
                  groupActionableIds.every((id) => selectedIds.has(id));
                const groupSomeSelected = groupActionableIds.some((id) => selectedIds.has(id));

                return (
                  <Fragment key={group.key}>
                    {group.label && (
                      <tr className="bg-subtle">
                        <td colSpan={colSpan} className="py-2 pl-0 pr-4 text-[12px] font-semibold text-ink">
                          <div className="flex items-center gap-2.5 pl-1">
                            {showActionsCol && groupActionableIds.length > 0 && (
                              <IndeterminateCheckbox
                                checked={groupAllSelected}
                                indeterminate={groupSomeSelected}
                                onChange={() => toggleIds(groupActionableIds)}
                                ariaLabel={`Select all actionable profiles in ${group.label}`}
                              />
                            )}
                            <span>
                              {group.label}{' '}
                              <span className="num ml-1 font-normal text-faint">({group.items.length})</span>
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {group.items.map(renderRow)}
                  </Fragment>
                );
              })}
          </tbody>
        </table>
      </div>

      {/* Pagination + per-page density */}
      <footer className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[12.5px] text-quiet">
        <div className="flex flex-wrap items-center gap-3">
          <span className="num">
            {isCurrent ? `Showing ${startIdx}–${endIdx} of ${total}` : loading ? 'Loading…' : 'Not loaded'}
          </span>
          <select
            aria-label="Rows per page"
            value={limitParam}
            onChange={(e) => updateParams({ limit: Number(e.target.value), page: 1 })}
            className="h-7 rounded-control border border-line bg-subtle px-2 text-[12px] text-ink"
          >
            {LIMIT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={pageParam <= 1}
            onClick={() => updateParams({ page: Math.max(1, pageParam - 1) })}
            className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            Previous
          </button>
          <span className="num px-1">
            Page {pageParam}
            {isCurrent ? ` of ${data.totalPages}` : ''}
          </span>
          <button
            type="button"
            disabled={!isCurrent || pageParam >= data.totalPages}
            onClick={() => updateParams({ page: Math.min(data.totalPages, pageParam + 1) })}
            className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            Next
          </button>
        </div>
      </footer>

      {/* Sticky Bulk Action Bar */}
      {selectedRows.length > 0 && (
        <div
          role="region"
          aria-label="Bulk actions for selected profiles"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur-sm md:left-[228px]"
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-3.5 lg:px-10">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-quiet">
              <span className="num font-semibold text-ink">{selectedRows.length} selected</span>
              {selectedRows.length !== selectedSendable.length && selectedSendable.length > 0 && (
                <span className="num text-[12px] text-faint">({selectedBreakdown})</span>
              )}
              <button
                type="button"
                onClick={clearSelection}
                className="cursor-pointer text-[12.5px] font-medium text-faint hover:text-ink"
              >
                Clear
              </button>
              {allPageSelected &&
                total > rows.length &&
                (statusParam === 'later' || statusParam === 'failed') && (
                  <span className="text-[12px] text-faint">
                    Use &ldquo;{statusParam === 'later' ? `Send all later (${bulkCount})` : `Retry all failed (${bulkCount})`}&rdquo; above for all pages.
                  </span>
                )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedToLater.length > 0 && (
                <button
                  type="button"
                  disabled={!canChange}
                  onClick={handleBulkMoveToLater}
                  className="num h-9 cursor-pointer rounded-control border border-line-strong bg-surface px-3.5 text-[13px] font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Move to Later ({selectedToLater.length})
                </button>
              )}
              {selectedToSkip.length > 0 && (
                <button
                  type="button"
                  disabled={!canChange}
                  onClick={() => {
                    setBulkSkipNote('');
                    setBulkModal('skip');
                  }}
                  className="num h-9 cursor-pointer rounded-control border border-line-strong bg-surface px-3.5 text-[13px] font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Skip ({selectedToSkip.length})
                </button>
              )}
              <button
                type="button"
                disabled={!canChange}
                onClick={() => setBulkModal('remove')}
                className="num h-9 cursor-pointer rounded-control border border-danger/35 bg-surface px-3.5 text-[13px] font-medium text-danger hover:bg-[var(--danger-soft)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {allSelectedAreSkipped ? `Un-skip (${selectedRows.length})` : `Remove (${selectedRows.length})`}
              </button>
              {selectedSendable.length > 0 && (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={sendSelectedNow}
                  className="num h-9 cursor-pointer rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {sendSelectedLabel}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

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
        title={`Skip ${selectedToSkip.length} profile${selectedToSkip.length === 1 ? '' : 's'}?`}
        description="They will be hidden from future searches. Add an optional reason to apply to all selected profiles."
        inputLabel="Skip reason (optional)"
        inputPlaceholder="e.g. Not relevant role"
        inputValue={bulkSkipNote}
        onInputChange={setBulkSkipNote}
        confirmLabel={`Skip ${selectedToSkip.length}`}
        onCancel={() => {
          setBulkModal(null);
          setBulkSkipNote('');
        }}
        onConfirm={handleBulkSkipConfirm}
      />

      <ConfirmModal
        isOpen={bulkModal === 'remove'}
        title={
          allSelectedAreSkipped
            ? `Un-skip ${selectedRows.length} profile${selectedRows.length === 1 ? '' : 's'}?`
            : `Remove ${selectedRows.length} profile${selectedRows.length === 1 ? '' : 's'}?`
        }
        description={
          allSelectedAreSkipped
            ? 'These profiles will be removed from your Skipped list and can appear in future searches again.'
            : 'These Later, Failed, or Skipped records will be removed from History. Sent and Accepted profiles are never affected.'
        }
        confirmLabel={allSelectedAreSkipped ? `Un-skip ${selectedRows.length}` : `Remove ${selectedRows.length}`}
        destructive
        onCancel={() => setBulkModal(null)}
        onConfirm={handleBulkRemoveConfirm}
      />
    </div>
  );
}
