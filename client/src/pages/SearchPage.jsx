import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { jobPage } from '../context/jobState.js';
import WorkPage from '../components/WorkPage.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { hasStagedRows } from '../context/stagedQueue.js';
import { formatDate } from './lib/format.js';
import { hasLostFocus } from './lib/pageFocus.js';
import { countOf } from './lib/runView.js';
import { buildQueryPreview } from '../utils/queryPreview.js';
import { maxFetchError, sendSettingsError } from '../utils/runSettings.js';

const FORM_ID = 'search-form';
const PEOPLE_CHOICES = [25, 50, 100];

/** "with its own company filter set to Google", from the preview's "Company filter: Google". */
function describeFilters(nativeFilters) {
  if (nativeFilters.length === 0) return '';
  const filters = nativeFilters.map((filter) =>
    filter.replace(/^(\w+) filter: /, (_, field) => `${field.toLowerCase()} filter set to `)
  );
  return `, with its own ${filters.join(' and ')}`;
}

function describeRun({ fetchedCount, sentCount, startedAt }) {
  return [
    fetchedCount > 0 && `${fetchedCount} found`, // Zero means that nobody counted.
    `${sentCount > 0 ? sentCount : 'none'} sent`,
    startedAt && formatDate(startedAt),
  ]
    .filter(Boolean)
    .join(', ');
}

/** Joins the field before it to the field after it. Two buttons with the chosen one filled in, so it reads as a choice. */
function AndOr({ label, value, onChange, disabled }) {
  return (
    <div className="choice either" role="group" aria-label={label}>
      {['AND', 'OR'].map((op) => (
        <button key={op} type="button" aria-pressed={op === value} disabled={disabled} onClick={() => onChange(op)}>
          {op === 'AND' ? 'And' : 'Or'}
        </button>
      ))}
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
    job,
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
  const [settingsError, setSettingsError] = useState('');
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  // Where the focus goes when the button that was pressed leaves the page.
  const companyRef = useRef(null);
  const settingsStatusRef = useRef(null);
  const noticeTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(noticeTimerRef.current), []);

  const preview = useMemo(() => buildQueryPreview(searchDraft), [searchDraft]);
  const hasFilter = preview.hasAny;
  const stagedCount = reviewData?.freshProfiles?.length ?? 0;
  const hasStagedQueue = hasStagedRows(reviewData);
  // Review can hold only people from earlier searches, who are not in the count.
  const stagedPeople = stagedCount > 0 ? countOf(stagedCount, 'person', 'people') : 'Your last search';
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
      out.push({ key, search: p, run: r });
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
      setValidationError('Fill in a company, a location or a role first.');
      return;
    }
    const fetchProblem = maxFetchError(runConfig.maxFetch);
    if (fetchProblem) {
      setValidationError(fetchProblem);
      return;
    }
    if (blockedReason || submitting) return; // The button stays enabled while starting, so that a failed start does not lose the focus.

    if (hasStagedQueue) {
      setConfirmReplaceOpen(true);
      return;
    }
    executeFetch();
  };

  // The pressed button goes away, so its focus moves to the notice. Somebody who is typing elsewhere by now stays there.
  const showSettingsNotice = (notice, button) => {
    setDefaultsNotice(notice);
    if (hasLostFocus() || document.activeElement === button) settingsStatusRef.current?.focus();
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setDefaultsNotice(''), 2500);
  };

  const handleSaveDefaults = async ({ currentTarget }) => {
    if (savingDefaults) return; // The button stays enabled, so that a failed save does not lose the focus.
    setSettingsError('');
    setDefaultsNotice('');
    const problem = maxFetchError(runConfig.maxFetch) || sendSettingsError(runConfig);
    if (problem) {
      setSettingsError(problem);
      return;
    }

    setSavingDefaults(true);
    try {
      await updateSettings({
        defaultMaxFetch: Number(runConfig.maxFetch),
        minDelaySec: Number(runConfig.minDelaySec),
        maxDelaySec: Number(runConfig.maxDelaySec),
        dailySoftLimit: Number(runConfig.dailySoftLimit),
      });
      showSettingsNotice('Saved as default.', currentTarget);
    } catch (err) {
      setSettingsError(err.message);
    } finally {
      setSavingDefaults(false);
    }
  };

  const handleReset = ({ currentTarget }) => {
    setSettingsError('');
    resetRunConfigToDefaults();
    showSettingsNotice('Changes undone.', currentTarget);
  };

  const setField = (field) => (e) => setSearchDraft((prev) => ({ ...prev, [field]: e.target.value }));
  const setOp = (field) => (op) => setSearchDraft((prev) => ({ ...prev, [field]: op }));
  const runConfigRef = useRef(runConfig);
  runConfigRef.current = runConfig;
  // A number that cannot be used is reported when the focus leaves the numbers, not at the next send.
  const checkSettings = (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    const check = () =>
      setSettingsError(maxFetchError(runConfigRef.current.maxFetch) || sendSettingsError(runConfigRef.current));
    // A press elsewhere is finished first, or the message would move the pressed button away from under the pointer.
    if (document.querySelector(':active')) window.addEventListener('pointerup', () => setTimeout(check), { once: true });
    else check();
  };
  const setSetting = (field) => (e) => setRunConfig((prev) => ({ ...prev, [field]: e.target.value }));

  const activePage = jobPage(job?.type);
  const blockedReason = !dbConnected
    ? 'The database is not connected. You can search when it is.'
    : !browserReady
      ? 'The browser for LinkedIn is not installed. The bar below says how to install it.'
      : isJobActive
        ? 'A run is active. You can search when it ends.'
        : !hasFilter
          ? 'Fill in a company, a location or a role first.'
          : '';

  const errorBanner = validationError || jobError;

  const leavesReview = `${stagedPeople} will leave Review${
    dirtyDecisions ? ', with the choices you have not saved' : ''
  }. Anything already saved is still in History.`;

  return (
    <>
      <WorkPage>
        <div className="head">
          <h1>Search</h1>
          <p className="sub">Finding people only reads LinkedIn. Nothing is sent until you choose who to invite.</p>
        </div>

        {hasStagedQueue && (
          <section className="say split" aria-label="People waiting in Review">
            <p>
              <b>
                {stagedPeople} {stagedCount > 1 ? 'are' : 'is'} waiting in Review.
              </b>{' '}
              A new search replaces them.
            </p>
            <div className="line" style={{ '--gap': '8px' }}>
              <Link className="b" to="/review">
                Continue review
              </Link>
              <button type="button" className="b red" onClick={() => setConfirmDiscardOpen(true)}>
                Discard list
              </button>
            </div>
          </section>
        )}

        <form id={FORM_ID} className="panel" onSubmit={handleFetch}>
          <div className="terms">
            <label className="boxed">
              <span>Company</span>
              <input
                ref={companyRef}
                id="search-company"
                className="box"
                type="text"
                placeholder="Any company"
                value={searchDraft.company}
                onChange={setField('company')}
              />
            </label>
            <AndOr
              label="Between company and location"
              value={searchDraft.companyLocationOp}
              onChange={setOp('companyLocationOp')}
            />
            <label className="boxed">
              <span>Location</span>
              <input
                id="search-location"
                className="box"
                type="text"
                placeholder="Any location"
                value={searchDraft.location}
                onChange={setField('location')}
              />
            </label>
            <AndOr
              label="Between location and role"
              value={searchDraft.locationRoleOp}
              onChange={setOp('locationRoleOp')}
              disabled={Boolean(locationEmptyWithCompanyAndRole)}
            />
            <label className="boxed">
              <span>Role</span>
              <input
                id="search-role"
                className="box"
                type="text"
                placeholder="Any role"
                value={searchDraft.role}
                onChange={setField('role')}
              />
            </label>
          </div>

          <div>
            {hasFilter ? (
              <>
                <p>
                  <b>{preview.plainSummary}</b>
                </p>
                <p className="hint">
                  LinkedIn will search for {preview.previewText}
                  {describeFilters(preview.nativeFilters)}.
                  {locationEmptyWithCompanyAndRole && ' With no location, the first And / Or joins company and role.'}
                </p>
              </>
            ) : (
              <p className="hint">
                Choose And when both must match, and Or when either one is enough. Your search will show here in words.
              </p>
            )}
          </div>

          {errorBanner && (
            <p className="say bad" role="alert">
              {errorBanner}
            </p>
          )}

          <div className="line" style={{ '--gap': '10px' }}>
            <button type="submit" className="b main" disabled={Boolean(blockedReason)}>
              {submitting ? 'Opening the browser…' : 'Find people'}
            </button>
            {hasFilter && (
              <button
                type="button"
                className="b"
                onClick={() => {
                  resetSearchForm();
                  companyRef.current?.focus();
                }}
              >
                Clear
              </button>
            )}
            {blockedReason && (
              <p className="hint">
                {blockedReason} {isJobActive && <Link to={activePage.path}>Open {activePage.name}</Link>}
              </p>
            )}
          </div>
        </form>

        <section className="panel" aria-labelledby="settings-title">
          <div className="split">
            <h2 id="settings-title">Settings</h2>
            <div className="line" style={{ '--gap': '8px' }}>
              <p ref={settingsStatusRef} role="status" tabIndex={-1}>
                {defaultsNotice}
              </p>
              {settingsDirty && (
                <>
                  <button type="button" className="b small" disabled={!dbConnected} onClick={handleSaveDefaults}>
                    {savingDefaults ? 'Saving…' : 'Save as default'}
                  </button>
                  <button type="button" className="b small" onClick={handleReset}>
                    Undo changes
                  </button>
                </>
              )}
            </div>
          </div>
          {settingsError && (
            <p className="say bad" role="alert">
              {settingsError}
            </p>
          )}
          <div className="numbers" onBlur={checkSettings}>
            <div className="boxed">
              <label htmlFor="cfg-max-fetch">People to find</label>
              <div className="line">
                <input
                  id="cfg-max-fetch"
                  className="box num"
                  type="number"
                  form={FORM_ID}
                  min={1}
                  max={150}
                  value={runConfig.maxFetch}
                  onChange={setSetting('maxFetch')}
                />
                <div className="choice either three" role="group" aria-label="Quick choices for people to find">
                  {PEOPLE_CHOICES.map((maxFetch) => (
                    <button
                      key={maxFetch}
                      type="button"
                      aria-pressed={Number(runConfig.maxFetch) === maxFetch}
                      onClick={() => setRunConfig((prev) => ({ ...prev, maxFetch }))}
                    >
                      {maxFetch}
                    </button>
                  ))}
                </div>
              </div>
              <p className="hint">In one search. The most is 150.</p>
            </div>

            <div className="boxed" role="group" aria-labelledby="cfg-wait">
              <span id="cfg-wait">Wait between invites</span>
              <div className="line">
                <input
                  id="cfg-min-delay"
                  className="box num"
                  type="number"
                  form={FORM_ID}
                  min={5}
                  max={120}
                  aria-label="Shortest wait, in seconds"
                  value={runConfig.minDelaySec}
                  onChange={setSetting('minDelaySec')}
                />
                to
                <input
                  id="cfg-max-delay"
                  className="box num"
                  type="number"
                  form={FORM_ID}
                  min={5}
                  max={300}
                  aria-label="Longest wait, in seconds"
                  value={runConfig.maxDelaySec}
                  onChange={setSetting('maxDelaySec')}
                />
                seconds
              </div>
              <p className="hint">A random time between the two, to keep a natural pace.</p>
            </div>

            <div className="boxed">
              <label htmlFor="cfg-daily-limit">Daily invite limit</label>
              <div className="line">
                <input
                  id="cfg-daily-limit"
                  className="box num"
                  type="number"
                  form={FORM_ID}
                  min={1}
                  max={200}
                  value={runConfig.dailySoftLimit}
                  onChange={setSetting('dailySoftLimit')}
                />
                invites in 24 hours
              </div>
              <p className="hint">{dailyCount.sentLast24h} sent so far. The app asks you before it goes over.</p>
            </div>
          </div>
        </section>

        {recentUniqueSearches.length > 0 && (
          <section className="stack" style={{ '--gap': '8px' }} aria-labelledby="recent-title">
            <h2 id="recent-title">Recent searches</h2>
            <ul className="lines" role="list">
              {recentUniqueSearches.map(({ key, search, run }) => {
                const { title } = buildQueryPreview(search);
                return (
                  <li key={key}>
                    <p>{title}</p>
                    <p className="hint">{describeRun(run)}</p>
                    <button
                      type="button"
                      className="b small"
                      aria-label={`Use again: ${title}`}
                      onClick={() =>
                        setSearchDraft({
                          company: search.company || '',
                          companyLocationOp: search.companyLocationOp || 'AND',
                          location: search.location || '',
                          locationRoleOp: search.locationRoleOp || 'AND',
                          role: search.role || '',
                        })
                      }
                    >
                      Use again
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </WorkPage>

      <ConfirmModal
        isOpen={confirmReplaceOpen}
        title="Find people and empty Review?"
        description={leavesReview}
        confirmLabel="Find people"
        onCancel={() => setConfirmReplaceOpen(false)}
        onConfirm={executeFetch}
      />

      <ConfirmModal
        isOpen={confirmDiscardOpen}
        title="Discard this list?"
        description={leavesReview}
        confirmLabel="Discard list"
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          discardQueue();
          companyRef.current?.focus();
        }}
      />
    </>
  );
}
