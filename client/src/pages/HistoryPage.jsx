import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import PastRunsDrawer from '../components/PastRunsDrawer.jsx';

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
    isJobActive,
    startSendJob,
    refreshHistoryCount,
  } = useWorkbench();

  const statusParam = STATUS_TABS.some((t) => t.id === searchParams.get('status'))
    ? searchParams.get('status')
    : 'all';
  const pageParam = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1);
  const queryParam = searchParams.get('q') || '';

  const [searchInput, setSearchInput] = useState(queryParam);
  const [data, setData] = useState({ items: [], total: 0, page: 1, totalPages: 1, counts: {} });
  const [loading, setLoading] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [error, setError] = useState('');

  const [noteDrafts, setNoteDrafts] = useState({});
  const [noteStatus, setNoteStatus] = useState({});
  const [confirmRemoveId, setConfirmRemoveId] = useState(null);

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
            if (!v || (k === 'status' && v === 'all') || (k === 'page' && String(v) === '1')) {
              next.delete(k);
            } else {
              next.set(k, String(v));
            }
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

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
      const res = await api.listProfiles({ status: statusParam, q: queryParam, page: pageParam, limit: 25 });
      if (res.page > res.totalPages && pageParam > 1) {
        updateParams({ page: Math.max(1, res.totalPages) });
        return;
      }
      setData(res);
      const drafts = {};
      for (const item of res.items) drafts[item._id] = item.skipNote || '';
      setNoteDrafts(drafts);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [statusParam, queryParam, pageParam, updateParams]);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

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

  const sendProfilesNow = async (items, label) => {
    setError('');
    try {
      await startSendJob({
        selectedProfiles: items,
        laterProfiles: [],
        skippedProfiles: [],
        searchContext: {},
        fetchedCount: items.length,
        label,
      });
      navigate('/activity');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSendAllForStatus = async (targetStatus, label) => {
    setBulkLoading(true);
    setError('');
    try {
      const res = await api.listProfiles({ status: targetStatus, q: queryParam, page: 1, limit: 100 });
      if (res.items.length === 0) return;
      await sendProfilesNow(res.items, label);
    } catch (err) {
      setError(err.message);
    } finally {
      setBulkLoading(false);
    }
  };

  const startIdx = data.total === 0 ? 0 : (data.page - 1) * 25 + 1;
  const endIdx = Math.min(data.total, data.page * 25);
  const showActionsCol = data.items.some(
    (item) => item.status === 'later' || item.status === 'failed' || item.status === 'skipped'
  );
  const canSend = dbConnected && browserReady && !isJobActive && !bulkLoading;

  return (
    <div className="mx-auto max-w-6xl px-6 py-8 lg:px-10 lg:py-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-ink">History</h1>
          <p className="mt-1 text-[13.5px] text-quiet">
            Synced across devices via MongoDB Atlas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {statusParam === 'later' && (data.counts?.later ?? 0) > 0 && (
            <button
              type="button"
              disabled={!canSend}
              onClick={() => handleSendAllForStatus('later', 'Saved for later queue')}
              className="num h-8 cursor-pointer rounded-control bg-accent px-3.5 text-[12.5px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {bulkLoading ? 'Loading…' : `Send all later (${Math.min(100, data.counts.later)})`}
            </button>
          )}
          {statusParam === 'failed' && (data.counts?.failed ?? 0) > 0 && (
            <button
              type="button"
              disabled={!canSend}
              onClick={() => handleSendAllForStatus('failed', 'Retry failed queue')}
              className="num h-8 cursor-pointer rounded-control bg-accent px-3.5 text-[12.5px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {bulkLoading ? 'Loading…' : `Retry all failed (${Math.min(100, data.counts.failed)})`}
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

      {/* Underline status tabs + search */}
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

      {error && (
        <p className="mt-4 rounded-control bg-[var(--danger-soft)] px-4 py-2.5 text-[13px] font-medium text-danger">
          {error}
        </p>
      )}

      {/* Open Table (no enclosing card box) */}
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
                <td colSpan={showActionsCol ? 6 : 5} className="py-12 text-center text-[13px] text-faint">
                  Loading profiles…
                </td>
              </tr>
            )}
            {!loading && data.items.length === 0 && (
              <tr>
                <td colSpan={showActionsCol ? 6 : 5} className="py-12 text-center text-[13px] text-faint">
                  No profiles match this filter.
                </td>
              </tr>
            )}
            {!loading &&
              data.items.map((item) => {
                const avatarSrc = item.avatarUrl || '';
                const displayDate =
                  item.status === 'accepted'
                    ? item.acceptedAt || item.updatedAt
                    : item.status === 'sent'
                      ? item.sentAt || item.updatedAt
                      : item.updatedAt;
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
              })}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <footer className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[12.5px] text-quiet">
        <span className="num">
          Showing {startIdx}–{endIdx} of {data.total}
        </span>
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
    </div>
  );
}
