import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import PastRunsDrawer from '../components/PastRunsDrawer.jsx';
import SoftCapModal from '../components/SoftCapModal.jsx';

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

function formatDateTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getItemDate(item) {
  return item.status === 'accepted'
    ? item.acceptedAt || item.updatedAt
    : item.status === 'sent'
      ? item.sentAt || item.updatedAt
      : item.updatedAt;
}

function formatDateGroupLabel(value) {
  if (!value) return 'Unknown date';
  const d = new Date(value);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfItem) / 86400000);
  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatSearchTag(ctx = {}) {
  if (ctx.queryPreview) return ctx.queryPreview;
  const parts = [ctx.company, ctx.location, ctx.role].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '—';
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

  const [searchInput, setSearchInput] = useState(queryParam);
  const [data, setData] = useState({
    items: [],
    total: 0,
    page: 1,
    totalPages: 1,
    counts: {},
    facets: { companies: [], locations: [], blankCompanyCount: 0 },
  });
  const [loading, setLoading] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [error, setError] = useState('');

  const [noteDrafts, setNoteDrafts] = useState({});
  const [noteStatus, setNoteStatus] = useState({});
  const [confirmRemoveId, setConfirmRemoveId] = useState(null);
  const [pendingSend, setPendingSend] = useState(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [runs, setRuns] = useState([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState('');

  const updateParams = useCallback(
    (patch) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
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
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  // Sync URL query param back into input on browser Back / Forward navigation.
  useEffect(() => {
    setSearchInput(queryParam);
  }, [queryParam]);

  // Clear stale inline delete confirmation whenever view/filter/page changes.
  useEffect(() => {
    setConfirmRemoveId(null);
  }, [statusParam, companyParam, locationParam, rangeParam, pageParam, queryParam]);

  // Sync debounced search text into the URL query string.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== queryParam) {
        updateParams({ q: searchInput.trim(), page: 1 });
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [searchInput, queryParam, updateParams]);

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.listProfiles({
        status: statusParam,
        q: queryParam,
        company: companyParam,
        location: locationParam,
        range: rangeParam,
        sort: sortParam,
        page: pageParam,
        limit: limitParam,
      });
      if (res.page > res.totalPages && pageParam > 1) {
        updateParams({ page: Math.max(1, res.totalPages) });
        return;
      }
      setData({
        ...res,
        facets: res.facets || { companies: [], locations: [], blankCompanyCount: 0 },
      });
      const drafts = {};
      for (const item of res.items) drafts[item._id] = item.skipNote || '';
      setNoteDrafts(drafts);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [statusParam, queryParam, companyParam, locationParam, rangeParam, sortParam, pageParam, limitParam, updateParams]);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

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
      setNoteStatus((prev) => ({ ...prev, [item._id]: { saved: true, error: '' } }));
      setTimeout(() => {
        setNoteStatus((prev) => (prev[item._id]?.saved ? { ...prev, [item._id]: { saved: false, error: '' } } : prev));
      }, 2000);
    } catch (err) {
      setNoteStatus((prev) => ({ ...prev, [item._id]: { saved: false, error: err.message } }));
    }
  };

  const handleMoveToSkip = async (id) => {
    try {
      await api.updateProfile(id, { status: 'skipped' });
      loadProfiles();
      refreshHistoryCount();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRemove = async (id) => {
    try {
      await api.deleteProfile(id);
      setConfirmRemoveId(null);
      loadProfiles();
      refreshHistoryCount();
    } catch (err) {
      setError(err.message);
    }
  };

  const executePendingSend = async (items, label) => {
    setPendingSend(null);
    setError('');
    try {
      await startSendJob({
        selectedProfiles: items,
        laterProfiles: [],
        skippedProfiles: [],
        searchContext: {},
        fetchedCount: items.length,
        label,
        fromReview: false,
      });
      navigate('/activity');
    } catch (err) {
      setError(err.message);
    }
  };

  const sendProfilesNow = async (items, label) => {
    if (!items || items.length === 0) return;
    if (dailyCount.sentLast24h + items.length > runConfig.dailySoftLimit) {
      setPendingSend({ items, label });
      return;
    }
    await executePendingSend(items, label);
  };

  const handleSendAllForStatus = async (targetStatus, label) => {
    setBulkLoading(true);
    setError('');
    try {
      const res = await api.listProfiles({
        status: targetStatus,
        q: queryParam,
        company: companyParam,
        location: locationParam,
        range: rangeParam,
        sort: sortParam,
        page: 1,
        limit: 100,
      });
      if (res.items.length === 0) return;
      await sendProfilesNow(res.items, label);
    } catch (err) {
      setError(err.message);
    } finally {
      setBulkLoading(false);
    }
  };

  const groupedSections = useMemo(() => {
    if (viewParam === 'list') return [{ key: 'all', label: '', items: data.items }];
    const map = new Map();
    for (const item of data.items) {
      const label =
        viewParam === 'company'
          ? item.company || 'No company listed'
          : formatDateGroupLabel(getItemDate(item));
      if (!map.has(label)) map.set(label, []);
      map.get(label).push(item);
    }
    return [...map.entries()].map(([label, items]) => ({ key: label, label, items }));
  }, [data.items, viewParam]);

  const startIdx = data.total === 0 ? 0 : (data.page - 1) * limitParam + 1;
  const endIdx = Math.min(data.total, data.page * limitParam);
  const showActionsCol = data.items.some(
    (item) => item.status === 'later' || item.status === 'failed' || item.status === 'skipped'
  );
  const colSpan = showActionsCol ? 6 : 5;
  const canSend = dbConnected && browserReady && !isJobActive && !bulkLoading;
  const bulkCount = Math.min(100, data.total);

  const renderRow = (item) => {
    const avatarSrc = item.avatarUrl || '';
    const displayDate = getItemDate(item);
    const ns = noteStatus[item._id] || {};

    return (
      <tr key={item._id} className="hover:bg-hover/60">
        <td className="max-w-0 py-3 pr-4 align-middle">
          <div className="flex items-center gap-3">
            <a
              href={item.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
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
                  onBlur={() => saveNote(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    else if (e.key === 'Escape') {
                      setNoteDrafts((prev) => ({ ...prev, [item._id]: item.skipNote || '' }));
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
            {item.status === 'skipped' &&
              (confirmRemoveId === item._id ? (
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRemove(item._id)}
                    className="cursor-pointer font-semibold text-danger hover:underline"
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
                <button
                  type="button"
                  onClick={() => setConfirmRemoveId(item._id)}
                  className="cursor-pointer font-medium text-quiet hover:text-ink"
                >
                  Un-skip
                </button>
              ))}

            {(item.status === 'later' || item.status === 'failed') &&
              (confirmRemoveId === item._id ? (
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRemove(item._id)}
                    className="cursor-pointer font-semibold text-danger hover:underline"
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
                    onClick={() => handleMoveToSkip(item._id)}
                    className="cursor-pointer text-quiet hover:text-ink"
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
    <div className="mx-auto max-w-6xl px-6 py-8 lg:px-10 lg:py-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-ink">History</h1>
          <p className="mt-1 text-[13.5px] text-quiet">
            Filter, sort, and group everyone you&apos;ve contacted, deferred, or skipped.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {statusParam === 'later' && data.total > 0 && (
            <button
              type="button"
              disabled={!canSend}
              onClick={() => handleSendAllForStatus('later', 'Saved for later queue')}
              className="num h-8 cursor-pointer rounded-control bg-accent px-3.5 text-[12.5px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {bulkLoading ? 'Loading…' : `Send all later (${bulkCount})`}
            </button>
          )}
          {statusParam === 'failed' && data.total > 0 && (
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
                <span className="num ml-0.5 text-[12px] opacity-75">
                  {data.counts?.[tab.id] ?? 0}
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
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by company"
            value={companyParam}
            onChange={(e) => updateParams({ company: e.target.value, page: 1 })}
            className="h-8 rounded-control border border-line bg-subtle px-2.5 text-[12.5px] text-ink"
          >
            <option value="">All companies</option>
            {data.facets.companies.map((c) => (
              <option key={c.value} value={c.value}>
                {c.value} ({c.count})
              </option>
            ))}
            {data.facets.blankCompanyCount > 0 && (
              <option value="__none__">No company ({data.facets.blankCompanyCount})</option>
            )}
          </select>

          <select
            aria-label="Filter by location"
            value={locationParam}
            onChange={(e) => updateParams({ location: e.target.value, page: 1 })}
            className="h-8 rounded-control border border-line bg-subtle px-2.5 text-[12.5px] text-ink"
          >
            <option value="">All locations</option>
            {data.facets.locations.map((l) => (
              <option key={l.value} value={l.value}>
                {l.value} ({l.count})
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

      {error && (
        <p className="mt-4 rounded-control bg-[var(--danger-soft)] px-4 py-2.5 text-[13px] font-medium text-danger">
          {error}
        </p>
      )}

      {/* Open Table (flat or grouped by company / date) */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13.5px]">
          <thead className="border-b border-line text-[11.5px] font-semibold text-faint">
            <tr>
              <th className="w-[30%] py-3 pr-4">Person</th>
              <th className="w-[18%] py-3 pr-4">Company &amp; location</th>
              <th className="w-[10%] py-3 pr-4">Status</th>
              <th className="w-[14%] py-3 pr-4">Date</th>
              <th className={`${showActionsCol ? 'w-[14%]' : 'w-[28%]'} py-3 pr-4`}>Note / query</th>
              {showActionsCol && <th className="w-[14%] py-3 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading && (
              <tr>
                <td colSpan={colSpan} className="py-12 text-center text-[13px] text-faint">
                  Loading profiles…
                </td>
              </tr>
            )}
            {!loading && data.items.length === 0 && (
              <tr>
                <td colSpan={colSpan} className="py-12 text-center text-[13px] text-faint">
                  <p>No profiles match these filters.</p>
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
            {!loading &&
              groupedSections.map((group) => (
                <Fragment key={group.key}>
                  {group.label && (
                    <tr className="bg-subtle">
                      <td colSpan={colSpan} className="py-2 pl-2.5 pr-4 text-[12px] font-semibold text-ink">
                        {group.label}{' '}
                        <span className="num ml-1 font-normal text-faint">({group.items.length})</span>
                      </td>
                    </tr>
                  )}
                  {group.items.map(renderRow)}
                </Fragment>
              ))}
          </tbody>
        </table>
      </div>

      {/* Pagination + per-page density */}
      <footer className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[12.5px] text-quiet">
        <div className="flex flex-wrap items-center gap-3">
          <span className="num">
            Showing {startIdx}–{endIdx} of {data.total}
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
            Page {data.page} of {data.totalPages}
          </span>
          <button
            type="button"
            disabled={pageParam >= data.totalPages}
            onClick={() => updateParams({ page: Math.min(data.totalPages, pageParam + 1) })}
            className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            Next
          </button>
        </div>
      </footer>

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
        onProceed={() => pendingSend && executePendingSend(pendingSend.items, pendingSend.label)}
      />
    </div>
  );
}
