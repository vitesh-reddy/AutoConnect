import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import SoftCapModal from '../components/SoftCapModal.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { exceedsSoftCap, sendSettingsError } from '../utils/runSettings.js';

export default function ReviewPage() {
  const navigate = useNavigate();
  const {
    dbConnected,
    browserReady,
    dailyCount,
    runConfig,
    reviewData,
    activeQuery,
    decisions,
    setDecisions,
    savedNotice,
    setSavedNotice,
    dirtyDecisions,
    setDirtyDecisions,
    discardQueue,
    resetSearchForm,
    refreshDailyCount,
    refreshHistoryCount,
    isJobActive,
    startSendJob,
    jobError,
    setJobError,
  } = useWorkbench();

  const [filterTab, setFilterTab] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [showLaterBefore, setShowLaterBefore] = useState(false);
  const [showSkippedBefore, setShowSkippedBefore] = useState(false);
  const [savingDecisions, setSavingDecisions] = useState(false);
  const [startingSend, setStartingSend] = useState(false);
  const [softCapOpen, setSoftCapOpen] = useState(false);
  const [confirmMode, setConfirmMode] = useState(null); // 'discard' | 'new_search' | null
  const [focusNoteUrl, setFocusNoteUrl] = useState(null);
  const noteInputRefs = useRef({});

  const freshProfiles = reviewData?.freshProfiles || [];
  const previouslyLater = reviewData?.previouslyLater || [];
  const previouslySkipped = reviewData?.previouslySkipped || [];
  const alreadySentCount = reviewData?.alreadySentCount ?? 0;

  useEffect(() => {
    if (focusNoteUrl && noteInputRefs.current[focusNoteUrl]) {
      noteInputRefs.current[focusNoteUrl].focus();
      setFocusNoteUrl(null);
    }
  }, [focusNoteUrl]);

  const rows = useMemo(() => {
    const combined = [
      ...freshProfiles.map((p) => ({ ...p, bucket: 'fresh' })),
      ...(showLaterBefore ? previouslyLater.map((p) => ({ ...p, bucket: 'later_before' })) : []),
      ...(showSkippedBefore ? previouslySkipped.map((p) => ({ ...p, bucket: 'skipped_before' })) : []),
    ];
    const q = searchText.trim().toLowerCase();
    return combined.filter((p) => {
      const d = decisions[p.profileUrl] || { status: 'send' };
      if (filterTab !== 'all' && d.status !== filterTab) return false;
      if (!q) return true;
      return [p.name, p.headline, p.company, p.location, p.snippet]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(q));
    });
  }, [freshProfiles, previouslyLater, previouslySkipped, showLaterBefore, showSkippedBefore, decisions, filterTab, searchText]);

  const counts = useMemo(() => {
    const pool = [
      ...freshProfiles,
      ...(showLaterBefore ? previouslyLater : []),
      ...(showSkippedBefore ? previouslySkipped : []),
    ];
    const c = { all: pool.length, send: 0, later: 0, skip: 0 };
    for (const p of pool) {
      const s = decisions[p.profileUrl]?.status || 'send';
      c[s] = (c[s] || 0) + 1;
    }
    return c;
  }, [freshProfiles, previouslyLater, previouslySkipped, showLaterBefore, showSkippedBefore, decisions]);

  const allPool = useMemo(
    () => [
      ...freshProfiles,
      ...(showLaterBefore ? previouslyLater : []),
      ...(showSkippedBefore ? previouslySkipped : []),
    ],
    [freshProfiles, previouslyLater, previouslySkipped, showLaterBefore, showSkippedBefore]
  );

  const selectedProfiles = allPool.filter((p) => (decisions[p.profileUrl]?.status || 'send') === 'send');
  const unsavedLaterProfiles = allPool.filter((p) => {
    const d = decisions[p.profileUrl];
    return d?.status === 'later' && !d.saved;
  });
  const unsavedSkippedProfiles = allPool.filter((p) => {
    const d = decisions[p.profileUrl];
    return d?.status === 'skip' && !d.saved;
  });

  const setRowStatus = (url, nextStatus) => {
    setDirtyDecisions(true);
    setSavedNotice('');
    setDecisions((prev) => {
      const cur = prev[url] || { status: 'send', note: '', saved: false };
      return {
        ...prev,
        [url]: {
          status: nextStatus,
          note: nextStatus === 'skip' ? cur.note : '',
          saved: false,
        },
      };
    });
    if (nextStatus === 'skip') setFocusNoteUrl(url);
  };

  const setRowNote = (url, note) => {
    setDirtyDecisions(true);
    setSavedNotice('');
    setDecisions((prev) => ({
      ...prev,
      [url]: { ...(prev[url] || { status: 'skip', saved: false }), note, saved: false },
    }));
  };

  const bulkSet = (targetStatus) => {
    if (rows.length === 0) return;
    setDirtyDecisions(true);
    setSavedNotice('');
    setDecisions((prev) => {
      const next = { ...prev };
      for (const p of rows) {
        const cur = next[p.profileUrl] || { status: 'send', note: '', saved: false };
        if (targetStatus === 'send' && cur.status === 'skip') continue;
        next[p.profileUrl] = {
          status: targetStatus,
          note: targetStatus === 'skip' ? cur.note : '',
          saved: false,
        };
      }
      return next;
    });
  };

  const handleSaveDecisions = async () => {
    if (unsavedLaterProfiles.length === 0 && unsavedSkippedProfiles.length === 0) return;
    setSavingDecisions(true);
    setJobError('');
    setDirtyDecisions(false); // Before the request, so an edit made while it runs marks the queue unsaved again.
    try {
      const res = await api.saveDecisions({
        laterProfiles: unsavedLaterProfiles,
        skippedProfiles: unsavedSkippedProfiles.map((p) => ({
          ...p,
          skipNote: decisions[p.profileUrl]?.note || '',
        })),
        searchContext: activeQuery || {},
      });
      setDecisions((prev) => {
        const next = { ...prev };
        for (const p of [...unsavedLaterProfiles, ...unsavedSkippedProfiles]) {
          // Rows edited while the request was running still hold unsaved changes.
          if (prev[p.profileUrl] !== decisions[p.profileUrl]) continue;
          next[p.profileUrl] = { ...prev[p.profileUrl], saved: true };
        }
        return next;
      });
      setSavedNotice(`Saved ${res.savedLaterCount} later, ${res.savedSkippedCount} skipped.`);
      refreshHistoryCount();
    } catch (err) {
      setDirtyDecisions(true);
      setJobError(err.message);
    } finally {
      setSavingDecisions(false);
    }
  };

  const executeSend = async () => {
    setSoftCapOpen(false);
    setStartingSend(true);
    try {
      await startSendJob({
        selectedProfiles,
        laterProfiles: unsavedLaterProfiles,
        skippedProfiles: unsavedSkippedProfiles.map((p) => ({
          ...p,
          skipNote: decisions[p.profileUrl]?.note || '',
        })),
        searchContext: activeQuery || {},
        fetchedCount: reviewData?.totalScraped ?? freshProfiles.length,
        label: activeQuery?.queryPreview || `${selectedProfiles.length} invites`,
        fromReview: true,
      });
      navigate('/activity');
    } catch (err) {
      setJobError(err.message);
    } finally {
      setStartingSend(false);
    }
  };

  const sendBlocked = selectedProfiles.length === 0 || !dbConnected || !browserReady || isJobActive || startingSend;

  const handleSendClick = async () => {
    if (sendBlocked) return;
    setJobError('');
    setStartingSend(true);
    // The count in memory can be hours old, or miss invites sent from another tab.
    const { sentLast24h } = (await refreshDailyCount()) || dailyCount;
    setStartingSend(false);
    const usage = { sentLast24h, dailySoftLimit: runConfig.dailySoftLimit };
    // startSendJob reports invalid settings; a limit that is not a number can't be compared here.
    if (!sendSettingsError(runConfig) && exceedsSoftCap(usage, selectedProfiles.length)) {
      setSoftCapOpen(true);
      return;
    }
    executeSend();
  };

  const performConfirmAction = () => {
    const mode = confirmMode;
    setConfirmMode(null);
    discardQueue();
    if (mode === 'discard') resetSearchForm();
    navigate('/');
  };

  const handleNewSearch = () => {
    setConfirmMode('new_search');
  };

  const handleDiscardSearch = () => {
    setConfirmMode('discard');
  };

  if (!reviewData) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-20 text-center">
        <h1 className="text-[22px] font-bold tracking-tight text-ink">No profiles staged for review</h1>
        <p className="mt-2 text-[14px] text-quiet">
          Run a people search first to collect candidates into this queue before deciding who to invite.
        </p>
        {jobError && (
          <p role="alert" className="mt-4 rounded-control border border-line bg-subtle px-4 py-2 text-[12.5px] text-warn">
            {jobError}
          </p>
        )}
        <Link
          to="/"
          className="mt-6 inline-flex h-10 items-center rounded-control bg-accent px-5 text-[13.5px] font-semibold text-on-accent no-underline hover:bg-accent-hover"
        >
          Go to Search
        </Link>
      </div>
    );
  }

  const unsavedTotal = unsavedLaterProfiles.length + unsavedSkippedProfiles.length;
  const saveLabel =
    unsavedLaterProfiles.length > 0 && unsavedSkippedProfiles.length > 0
      ? `Save ${unsavedLaterProfiles.length} later & ${unsavedSkippedProfiles.length} skip`
      : unsavedLaterProfiles.length > 0
        ? `Save ${unsavedLaterProfiles.length} later`
        : unsavedSkippedProfiles.length > 0
          ? `Save ${unsavedSkippedProfiles.length} skip`
          : 'All choices saved';

  return (
    <div className="flex min-h-screen flex-col">
      <div className="mx-auto w-full max-w-5xl flex-1 px-6 pt-8 pb-28 lg:px-10">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight text-ink">Review queue</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-quiet">
              {activeQuery?.queryPreview && (
                <span className="font-mono text-[12px] text-ink">{activeQuery.queryPreview}</span>
              )}
              <span className="num">
                {freshProfiles.length} new · {alreadySentCount} already invited hidden
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDiscardSearch}
              className="h-8 cursor-pointer rounded-control border border-line bg-surface px-3 text-[12.5px] font-medium text-danger hover:bg-[var(--danger-soft)]"
            >
              Discard search
            </button>
            <button
              type="button"
              onClick={handleNewSearch}
              className="h-8 cursor-pointer rounded-control border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-hover"
            >
              Edit / new search
            </button>
          </div>
        </header>

        {jobError && (
          <div
            role="alert"
            className="mt-4 rounded-control border border-line bg-subtle px-4 py-2 text-[12.5px] text-warn"
          >
            {jobError}
          </div>
        )}

        {/* Secondary bucket toggles */}
        {(previouslyLater.length > 0 || previouslySkipped.length > 0) && (
          <div className="mt-4 flex flex-wrap items-center gap-4 text-[12.5px]">
            {previouslyLater.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-quiet hover:text-ink">
                <input
                  type="checkbox"
                  checked={showLaterBefore}
                  onChange={(e) => setShowLaterBefore(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Show previously saved for later ({previouslyLater.length})
              </label>
            )}
            {previouslySkipped.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-quiet hover:text-ink">
                <input
                  type="checkbox"
                  checked={showSkippedBefore}
                  onChange={(e) => setShowSkippedBefore(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Show previously skipped ({previouslySkipped.length})
              </label>
            )}
          </div>
        )}

        {/* Filter underline bar + search + bulk actions */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-line">
          <div className="flex items-center gap-5" role="tablist" aria-label="Filter queue by decision">
            {[
              { id: 'all', label: 'All' },
              { id: 'send', label: 'Send' },
              { id: 'later', label: 'Later' },
              { id: 'skip', label: 'Skip' },
            ].map((tab) => {
              const active = filterTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilterTab(tab.id)}
                  className={`relative cursor-pointer pb-2.5 text-[13px] font-medium transition-colors ${
                    active ? 'text-ink' : 'text-faint hover:text-ink'
                  }`}
                >
                  {tab.label} <span className="num ml-0.5 text-[12px]">{counts[tab.id]}</span>
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3 pb-2">
            <button
              type="button"
              disabled={startingSend}
              onClick={() => bulkSet('send')}
              className="cursor-pointer text-[12.5px] font-medium text-accent hover:underline"
            >
              Set non-skipped to Send
            </button>
            <button
              type="button"
              disabled={startingSend}
              onClick={() => bulkSet('later')}
              className="cursor-pointer text-[12.5px] font-medium text-quiet hover:text-ink"
            >
              Set all to Later
            </button>
            <input
              type="search"
              aria-label="Filter fetched profiles"
              placeholder="Filter names or roles…"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="h-8 w-48 rounded-control border border-line bg-subtle px-2.5 text-[12.5px] text-ink placeholder:text-faint focus:border-accent"
            />
          </div>
        </div>

        <p className="mt-3 text-[12px] text-faint">
          Click any name or photo to open their LinkedIn profile in a new tab. Every new profile starts as Send.
        </p>

        {/* Profile List (clean hairline rows, no nested boxes) */}
        {rows.length === 0 ? (
          <div className="py-14 text-center text-[13.5px] text-faint">
            <p>
              {freshProfiles.length === 0 && (previouslyLater.length > 0 || previouslySkipped.length > 0)
                ? 'No brand-new profiles matched. Toggle saved-for-later or previously-skipped above to review them.'
                : 'No profiles match your current filter.'}
            </p>
            {(filterTab !== 'all' || searchText.trim()) && (
              <button
                type="button"
                onClick={() => {
                  setFilterTab('all');
                  setSearchText('');
                }}
                className="mt-3 cursor-pointer text-[13px] font-medium text-accent hover:underline"
              >
                Clear filter
              </button>
            )}
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {rows.map((p) => {
              const dec = decisions[p.profileUrl] || { status: 'send', note: '', saved: false };
              const avatarSrc = p.avatarUrl || '';
              const degree = p.degree || '';
              const mutualText = p.mutualText || '';
              const metaLine = [p.company, p.location].filter(Boolean).join(' · ');

              return (
                <li
                  key={p.profileUrl}
                  className="py-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-1 items-start gap-3.5">
                      <a
                        href={p.profileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0"
                      >
                        <ProfileAvatar name={p.name} src={avatarSrc} size="md" />
                      </a>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={p.profileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`text-[14.5px] font-semibold no-underline decoration-accent/50 underline-offset-2 hover:text-accent hover:underline ${
                              dec.status === 'skip' ? 'text-quiet' : 'text-ink'
                            }`}
                          >
                            {p.name}
                          </a>

                          {degree && (
                            <span className="num text-[11.5px] text-faint">{degree}</span>
                          )}
                          {p.bucket === 'later_before' && (
                            <span className="rounded-control bg-[var(--warn-soft)] px-1.5 py-0.5 text-[11px] font-medium text-warn">
                              Saved before
                            </span>
                          )}
                          {p.bucket === 'skipped_before' && (
                            <span className="rounded-control bg-[var(--muted-soft)] px-1.5 py-0.5 text-[11px] font-medium text-quiet">
                              Skipped before
                            </span>
                          )}
                          {p.previousError && (
                            <span className="rounded-control bg-[var(--danger-soft)] px-1.5 py-0.5 text-[11px] font-medium text-danger">
                              Failed before
                            </span>
                          )}
                          {dec.saved && (dec.status === 'later' || dec.status === 'skip') && (
                            <span className="text-[11px] font-medium text-ok">Saved</span>
                          )}
                        </div>

                        {p.headline && (
                          <p className="mt-0.5 line-clamp-1 text-[13px] text-quiet" title={p.headline}>
                            {p.headline}
                          </p>
                        )}

                        <p className="mt-0.5 truncate text-[12px] text-faint">
                          {metaLine || '—'}
                          {mutualText ? ` · ${mutualText}` : ''}
                        </p>

                        {dec.status === 'skip' && (
                          <div className="mt-2.5">
                            <input
                              ref={(el) => {
                                if (el) noteInputRefs.current[p.profileUrl] = el;
                              }}
                              type="text"
                              maxLength={500}
                              aria-label={`Skip reason for ${p.name}`}
                              placeholder="Skip reason (optional, e.g. Recruiter)"
                              value={dec.note || ''}
                              onChange={(e) => setRowNote(p.profileUrl, e.target.value)}
                              className="h-8 w-full max-w-sm rounded-control border border-line-strong bg-subtle px-2.5 text-[12.5px] text-ink placeholder:text-faint focus:border-accent"
                            />
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Mutually exclusive Send | Later | Skip */}
                    <div
                      role="group"
                      aria-label={`Decision for ${p.name}`}
                      className="inline-flex shrink-0 self-start rounded-control border border-line bg-subtle p-0.5 sm:self-center"
                    >
                      {[
                        { id: 'send', label: 'Send' },
                        { id: 'later', label: 'Later' },
                        { id: 'skip', label: 'Skip' },
                      ].map((opt) => {
                        const active = dec.status === opt.id;
                        const activeCls =
                          opt.id === 'send'
                            ? 'bg-accent text-on-accent'
                            : opt.id === 'later'
                              ? 'bg-[var(--warn-soft)] text-warn ring-1 ring-inset ring-warn/25'
                              : 'bg-[var(--skip-bg)] text-[var(--skip-ink)]';
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={active}
                            disabled={startingSend}
                            onClick={() => setRowStatus(p.profileUrl, opt.id)}
                            className={`h-7 cursor-pointer rounded-[4px] px-3 text-[12.5px] font-medium transition-colors ${
                              active ? activeCls : 'text-quiet hover:text-ink'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Bottom Sticky Action Bar */}
      <div className="sticky bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-3.5 lg:px-10">
          <div className="num flex items-center gap-3 text-[13px] text-quiet">
            <span>
              <strong className="text-ink">{selectedProfiles.length}</strong> send
            </span>
            <span>·</span>
            <span>
              <strong className="text-ink">{counts.later}</strong> later
            </span>
            <span>·</span>
            <span>
              <strong className="text-ink">{counts.skip}</strong> skip
            </span>
            {savedNotice && (
              <span className="ml-2 font-medium text-ok">{savedNotice}</span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={unsavedTotal === 0 || savingDecisions || !dbConnected}
              onClick={handleSaveDecisions}
              className="h-9 cursor-pointer rounded-control border border-line-strong bg-surface px-3.5 text-[13px] font-medium text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {savingDecisions ? 'Saving…' : saveLabel}
            </button>
            <button
              type="button"
              disabled={sendBlocked}
              onClick={handleSendClick}
              className="h-9 cursor-pointer rounded-control bg-accent px-4 text-[13px] font-semibold text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              Send {selectedProfiles.length} invite{selectedProfiles.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      </div>

      <SoftCapModal
        isOpen={softCapOpen}
        sentLast24h={dailyCount.sentLast24h}
        dailySoftLimit={runConfig.dailySoftLimit}
        selectedCount={selectedProfiles.length}
        onCancel={() => setSoftCapOpen(false)}
        onProceed={executeSend}
      />

      <ConfirmModal
        isOpen={Boolean(confirmMode)}
        title={confirmMode === 'discard' ? 'Discard this search?' : 'Start a new search?'}
        description={
          dirtyDecisions
            ? 'Your staged search results and any unsaved Later or Skip choices will be cleared. Anything already saved in History stays safe.'
            : confirmMode === 'discard'
              ? 'This clears your staged Review queue and resets the search form.'
              : 'This clears your staged Review queue and returns to Search with your current filters.'
        }
        confirmLabel={confirmMode === 'discard' ? 'Discard search' : 'Clear queue & edit'}
        destructive={confirmMode === 'discard' || dirtyDecisions}
        onCancel={() => setConfirmMode(null)}
        onConfirm={performConfirmAction}
      />
    </div>
  );
}
