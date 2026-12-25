import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { buildQueryPreview } from '../utils/queryPreview.js';

function LogicSwitch({ value, onChange, ariaLabel, hint, dimmed = false }) {
  return (
    <div className={`flex items-center gap-3 py-2.5 pl-3 transition-opacity ${dimmed ? 'opacity-45' : ''}`}>
      <div className="h-5 w-px bg-line-strong" aria-hidden="true" />
      <div
        role="group"
        aria-label={ariaLabel}
        className="inline-flex rounded-control border border-line bg-subtle p-0.5 text-[11.5px]"
      >
        {['AND', 'OR'].map((op) => {
          const active = value === op;
          return (
            <button
              key={op}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(op)}
              className={`cursor-pointer rounded-[4px] px-2.5 py-0.5 font-semibold transition-colors ${
                active
                  ? 'bg-surface text-accent shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-inset ring-line'
                  : 'text-faint hover:text-ink'
              }`}
            >
              {op}
            </button>
          );
        })}
      </div>
      {hint && <span className="text-[12px] text-faint">{hint}</span>}
    </div>
  );
}

export default function SearchPage() {
  const navigate = useNavigate();
  const {
    dbConnected,
    browserReady,
    settings,
    dailyCount,
    recentRuns,
    searchDraft,
    setSearchDraft,
    resetSearchForm,
    runConfig,
    setRunConfig,
    resetRunConfigToDefaults,
    updateSettings,
    isJobActive,
    startFetchJob,
    jobError,
    setJobError,
    reviewData,
    dirtyDecisions,
    discardQueue,
  } = useWorkbench();

  const [submitting, setSubmitting] = useState(false);
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [defaultsNotice, setDefaultsNotice] = useState('');
  const [validationError, setValidationError] = useState('');
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const preview = useMemo(() => buildQueryPreview(searchDraft), [searchDraft]);
  const hasFilter = preview.hasAny;
  const stagedCount = reviewData?.freshProfiles?.length ?? 0;
  const hasStagedQueue = Boolean(
    reviewData &&
      (reviewData.freshProfiles?.length ||
        reviewData.previouslyLater?.length ||
        reviewData.previouslySkipped?.length)
  );
  const locationEmptyWithCompanyAndRole =
    !searchDraft.location.trim() && searchDraft.company.trim() && searchDraft.role.trim();

  const settingsDirty = Boolean(
    settings &&
      (Number(runConfig.maxFetch) !== settings.defaultMaxFetch ||
        Number(runConfig.minDelaySec) !== settings.minDelaySec ||
        Number(runConfig.maxDelaySec) !== settings.maxDelaySec ||
        Number(runConfig.dailySoftLimit) !== settings.dailySoftLimit)
  );

  const recentUniqueSearches = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const r of recentRuns) {
      const p = r.searchParams || {};
      const key = `${p.company || ''}|${p.location || ''}|${p.role || ''}|${p.companyLocationOp || ''}|${p.locationRoleOp || ''}`;
      if ((!p.company && !p.location && !p.role) || seen.has(key)) continue;
      seen.add(key);
      out.push(p);
      if (out.length >= 4) break;
    }
    return out;
  }, [recentRuns]);

  const executeFetch = async () => {
    setConfirmReplaceOpen(false);
    const maxFetchNum = Number(runConfig.maxFetch);
    const activeCount = [searchDraft.company, searchDraft.location, searchDraft.role].filter((v) =>
      v.trim()
    ).length;
    const derivedMode =
      activeCount <= 1
        ? 'AND'
        : searchDraft.companyLocationOp === searchDraft.locationRoleOp
          ? searchDraft.companyLocationOp
          : 'CUSTOM';

    setSubmitting(true);
    try {
      await startFetchJob({
        company: searchDraft.company.trim(),
        companyLocationOp: searchDraft.companyLocationOp,
        location: searchDraft.location.trim(),
        locationRoleOp: searchDraft.locationRoleOp,
        role: searchDraft.role.trim(),
        mode: derivedMode,
        queryPreview: preview.previewText,
        maxFetch: maxFetchNum,
      });
      navigate('/activity');
    } catch (err) {
      setJobError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleFetch = async (e) => {
    if (e) e.preventDefault();
    setValidationError('');
    setJobError('');

    if (!hasFilter) {
      setValidationError('Enter at least one of Company, Location, or Role.');
      return;
    }
    const maxFetchNum = Number(runConfig.maxFetch);
    if (!Number.isInteger(maxFetchNum) || maxFetchNum < 1 || maxFetchNum > 150) {
      setValidationError('Max profiles to fetch must be a whole number between 1 and 150.');
      return;
    }
    if (!dbConnected || !browserReady || isJobActive || submitting) return;

    if (hasStagedQueue && dirtyDecisions) {
      setConfirmReplaceOpen(true);
      return;
    }
    executeFetch();
  };

  const handleSaveDefaults = async () => {
    setValidationError('');
    setDefaultsNotice('');
    const maxFetch = Number(runConfig.maxFetch);
    const minDelaySec = Number(runConfig.minDelaySec);
    const maxDelaySec = Number(runConfig.maxDelaySec);
    const dailySoftLimit = Number(runConfig.dailySoftLimit);

    if (!Number.isInteger(maxFetch) || maxFetch < 1 || maxFetch > 150) {
      setValidationError('Max fetch must be between 1 and 150.');
      return;
    }
    if (!Number.isInteger(minDelaySec) || minDelaySec < 5 || minDelaySec > 120) {
      setValidationError('Minimum delay must be between 5 and 120 seconds.');
      return;
    }
    if (!Number.isInteger(maxDelaySec) || maxDelaySec < 5 || maxDelaySec > 300 || minDelaySec > maxDelaySec) {
      setValidationError('Maximum delay must be between minimum delay and 300 seconds.');
      return;
    }
    if (!Number.isInteger(dailySoftLimit) || dailySoftLimit < 1 || dailySoftLimit > 200) {
      setValidationError('Daily soft limit must be between 1 and 200.');
      return;
    }

    setSavingDefaults(true);
    try {
      await updateSettings({ defaultMaxFetch: maxFetch, minDelaySec, maxDelaySec, dailySoftLimit });
      setDefaultsNotice('Defaults saved.');
      setTimeout(() => setDefaultsNotice(''), 2500);
    } catch (err) {
      setValidationError(err.message);
    } finally {
      setSavingDefaults(false);
    }
  };

  const blockedReason = !dbConnected
    ? 'Database is offline.'
    : !browserReady
      ? 'Browser is not installed — see Guide to set it up.'
      : isJobActive
        ? 'Wait for the active run on Activity to finish first.'
        : !hasFilter
          ? 'Add at least one search filter to fetch profiles.'
          : '';

  const quotaPct =
    runConfig.dailySoftLimit > 0
      ? Math.min(100, Math.round((dailyCount.sentLast24h / runConfig.dailySoftLimit) * 100))
      : 0;

  const errorBanner = validationError || jobError;

  return (
    <div className="mx-auto max-w-5xl px-6 py-8 lg:px-10 lg:py-10">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-ink">Search LinkedIn people</h1>
          <p className="mt-1 text-[13.5px] text-quiet">
            Find people on LinkedIn. Nothing is sent until you review and approve the list.
          </p>
        </div>
        {hasStagedQueue && (
          <div className="flex items-center gap-2">
            <Link
              to="/review"
              className="inline-flex h-8 items-center rounded-control border border-line bg-subtle px-3 text-[12.5px] font-medium text-ink no-underline hover:bg-hover"
            >
              Resume review ({stagedCount || 'saved'})
            </Link>
            <button
              type="button"
              onClick={() => (dirtyDecisions ? setConfirmDiscardOpen(true) : discardQueue())}
              className="h-8 cursor-pointer rounded-control px-2.5 text-[12.5px] font-medium text-faint hover:bg-hover hover:text-danger"
            >
              Discard
            </button>
          </div>
        )}
      </header>

      {errorBanner && (
        <div
          role="alert"
          className="mb-6 rounded-control border border-danger/25 bg-[var(--danger-soft)] px-4 py-2.5 text-[13px] font-medium text-danger"
        >
          {errorBanner}
        </div>
      )}

      <form onSubmit={handleFetch} className="grid gap-10 lg:grid-cols-[minmax(0,1.45fr)_minmax(280px,1fr)]">
        {/* Left: Search Filters */}
        <section aria-label="Search criteria">
          <div className="space-y-0">
            <div>
              <div className="mb-1.5 flex items-baseline justify-between">
                <label htmlFor="search-company" className="text-[13px] font-semibold text-ink">
                  Company
                </label>
                {hasFilter && (
                  <button
                    type="button"
                    onClick={resetSearchForm}
                    className="cursor-pointer text-[12px] font-medium text-faint hover:text-ink"
                  >
                    Clear fields
                  </button>
                )}
              </div>
              <input
                id="search-company"
                type="text"
                placeholder="e.g. Google, Microsoft, IDFC First Bank"
                value={searchDraft.company}
                onChange={(e) => setSearchDraft((prev) => ({ ...prev, company: e.target.value }))}
                className="h-10 w-full rounded-control border border-line-strong bg-surface px-3.5 text-[14px] text-ink placeholder:text-faint transition-colors focus:border-accent"
              />
            </div>

            <LogicSwitch
              value={searchDraft.companyLocationOp}
              onChange={(op) => setSearchDraft((prev) => ({ ...prev, companyLocationOp: op }))}
              ariaLabel="Logic between Company and Location"
              hint={locationEmptyWithCompanyAndRole ? 'Joins Company directly to Role' : ''}
            />

            <div>
              <label htmlFor="search-location" className="mb-1.5 block text-[13px] font-semibold text-ink">
                Location
              </label>
              <input
                id="search-location"
                type="text"
                placeholder="e.g. Hyderabad, Bengaluru, Chennai"
                value={searchDraft.location}
                onChange={(e) => setSearchDraft((prev) => ({ ...prev, location: e.target.value }))}
                className="h-10 w-full rounded-control border border-line-strong bg-surface px-3.5 text-[14px] text-ink placeholder:text-faint transition-colors focus:border-accent"
              />
            </div>

            <LogicSwitch
              value={searchDraft.locationRoleOp}
              onChange={(op) => setSearchDraft((prev) => ({ ...prev, locationRoleOp: op }))}
              ariaLabel="Logic between Location and Role"
              dimmed={locationEmptyWithCompanyAndRole}
              hint={locationEmptyWithCompanyAndRole ? 'Used when Location is filled' : ''}
            />

            <div>
              <label htmlFor="search-role" className="mb-1.5 block text-[13px] font-semibold text-ink">
                Role / Title
              </label>
              <input
                id="search-role"
                type="text"
                placeholder="e.g. Senior Android Engineer, Technical Recruiter"
                value={searchDraft.role}
                onChange={(e) => setSearchDraft((prev) => ({ ...prev, role: e.target.value }))}
                className="h-10 w-full rounded-control border border-line-strong bg-surface px-3.5 text-[14px] text-ink placeholder:text-faint transition-colors focus:border-accent"
              />
            </div>
          </div>

          {/* Inline Live Query Preview */}
          <div className="mt-7 border-t border-line pt-5">
            <p className="text-[12px] font-semibold text-faint">Query preview</p>
            {hasFilter ? (
              <div className="mt-1.5 space-y-1.5">
                <p className="text-[14px] text-ink">{preview.plainSummary}</p>
                <p className="font-mono text-[12px] text-quiet">{preview.previewText}</p>
                {preview.nativeFilters.length > 0 && (
                  <p className="text-[12px] text-accent">
                    Using LinkedIn filters: {preview.nativeFilters.join(' · ')}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-1 text-[13.5px] text-faint">
                Fill in any field above to preview the exact Boolean query LinkedIn will receive.
              </p>
            )}
          </div>

          {/* Recent Searches quick-fill */}
          {recentUniqueSearches.length > 0 && (
            <div className="mt-7 border-t border-line pt-5">
              <p className="mb-2.5 text-[12px] font-semibold text-faint">Recent searches</p>
              <div className="flex flex-wrap gap-2">
                {recentUniqueSearches.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() =>
                      setSearchDraft({
                        company: p.company || '',
                        companyLocationOp: p.companyLocationOp || 'AND',
                        location: p.location || '',
                        locationRoleOp: p.locationRoleOp || 'AND',
                        role: p.role || '',
                      })
                    }
                    className="cursor-pointer rounded-control border border-line bg-subtle px-2.5 py-1 text-[12.5px] text-quiet transition-colors hover:border-edge hover:text-ink"
                  >
                    {p.queryPreview || [p.company, p.location, p.role].filter(Boolean).join(' · ')}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right: Run Settings (single flat divider column, no nested cards) */}
        <aside aria-label="Run settings" className="space-y-6 lg:border-l lg:border-line lg:pl-9">
          <div>
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <label htmlFor="cfg-max-fetch" className="text-[13px] font-semibold text-ink">
                Max profiles to fetch
              </label>
              <div className="flex items-center gap-1">
                {[25, 50, 100].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRunConfig((prev) => ({ ...prev, maxFetch: preset }))}
                    className={`num cursor-pointer rounded-control px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                      Number(runConfig.maxFetch) === preset
                        ? 'bg-accent-soft text-accent'
                        : 'text-faint hover:bg-hover hover:text-ink'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={1}
                max={150}
                value={Math.min(150, Math.max(1, Number(runConfig.maxFetch) || 1))}
                onChange={(e) => setRunConfig((prev) => ({ ...prev, maxFetch: Number(e.target.value) }))}
                className="desk-range flex-1"
                aria-label="Max profiles slider"
              />
              <input
                id="cfg-max-fetch"
                type="number"
                min={1}
                max={150}
                value={runConfig.maxFetch}
                onChange={(e) => setRunConfig((prev) => ({ ...prev, maxFetch: e.target.value }))}
                className="num h-8 w-16 rounded-control border border-line-strong bg-surface px-2 text-center text-[13px] font-semibold text-ink"
              />
            </div>
            <p className="mt-1.5 text-[12px] text-faint">
              Search results (1–150) staged into your Review queue. Sending happens in a separate step.
            </p>
          </div>

          <div className="border-t border-line pt-5">
            <p className="mb-2 text-[13px] font-semibold text-ink">Delay between invites</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="cfg-min-delay" className="mb-1 block text-[11.5px] text-faint">
                  Min (5–120 sec)
                </label>
                <input
                  id="cfg-min-delay"
                  type="number"
                  min={5}
                  max={120}
                  value={runConfig.minDelaySec}
                  onChange={(e) => setRunConfig((prev) => ({ ...prev, minDelaySec: e.target.value }))}
                  className="num h-9 w-full rounded-control border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink"
                />
              </div>
              <div>
                <label htmlFor="cfg-max-delay" className="mb-1 block text-[11.5px] text-faint">
                  Max (5–300 sec)
                </label>
                <input
                  id="cfg-max-delay"
                  type="number"
                  min={5}
                  max={300}
                  value={runConfig.maxDelaySec}
                  onChange={(e) => setRunConfig((prev) => ({ ...prev, maxDelaySec: e.target.value }))}
                  className="num h-9 w-full rounded-control border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink"
                />
              </div>
            </div>
            <p className="mt-1.5 text-[12px] text-faint">
              Random pause between blank connection requests to pace activity naturally.
            </p>
          </div>

          <div className="border-t border-line pt-5">
            <div className="mb-1.5 flex items-baseline justify-between">
              <label htmlFor="cfg-daily-cap" className="text-[13px] font-semibold text-ink">
                24h soft warning limit
              </label>
              <input
                id="cfg-daily-cap"
                type="number"
                min={1}
                max={200}
                value={runConfig.dailySoftLimit}
                onChange={(e) => setRunConfig((prev) => ({ ...prev, dailySoftLimit: e.target.value }))}
                className="num h-8 w-16 rounded-control border border-line-strong bg-surface px-2 text-center text-[13px] font-semibold text-ink"
              />
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
              <div
                className={`h-full rounded-full ${quotaPct >= 100 ? 'bg-warn' : 'bg-accent'}`}
                style={{ width: `${quotaPct}%` }}
              />
            </div>
            <p className="num mt-1.5 text-[12px] text-faint">
              {dailyCount.sentLast24h} / {runConfig.dailySoftLimit} used. Prompts before exceeding, never hard-blocks.
            </p>
          </div>

          <div className="space-y-2.5 border-t border-line pt-5">
            <button
              type="submit"
              disabled={Boolean(blockedReason) || submitting}
              className="h-10 w-full cursor-pointer rounded-control bg-accent px-4 text-[13.5px] font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? 'Starting browser…' : 'Fetch profiles'}
            </button>

            {blockedReason && (
              <p className="text-[12px] text-faint">
                {blockedReason}{' '}
                {isJobActive && (
                  <Link to="/activity" className="font-medium text-accent hover:underline">
                    View Activity
                  </Link>
                )}
              </p>
            )}

            {(settingsDirty || defaultsNotice) && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px]">
                {defaultsNotice ? (
                  <span className="font-medium text-ok">{defaultsNotice}</span>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={savingDefaults || !dbConnected}
                      onClick={handleSaveDefaults}
                      className="cursor-pointer font-medium text-accent hover:underline disabled:opacity-50"
                    >
                      {savingDefaults ? 'Saving…' : 'Save settings as default'}
                    </button>
                    <button
                      type="button"
                      onClick={resetRunConfigToDefaults}
                      className="cursor-pointer text-faint hover:text-ink"
                    >
                      Reset
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </aside>
      </form>

      <ConfirmModal
        isOpen={confirmReplaceOpen}
        title="Replace staged Review queue?"
        description={`You have unsaved Later or Skip choices in your current Review queue (${stagedCount} profiles). Starting a new search discards those unsaved choices.`}
        confirmLabel="Discard and fetch"
        destructive
        onCancel={() => setConfirmReplaceOpen(false)}
        onConfirm={executeFetch}
      />

      <ConfirmModal
        isOpen={confirmDiscardOpen}
        title="Discard Review queue?"
        description="Your staged search results and unsaved Later or Skip choices will be cleared. Profiles already saved in History stay untouched."
        confirmLabel="Discard queue"
        destructive
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          discardQueue();
        }}
      />
    </div>
  );
}
