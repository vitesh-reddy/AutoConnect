import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { subscribeToJob } from '../api/jobStream.js';
import {
  EMPTY_JOB_VIEW,
  createJobRecord,
  handledUrls,
  isNewInvite,
  lostJobResult,
  parseJobRecord,
  reduceJobEvent,
  withTabNotes,
} from '../lib/jobState.js';
import {
  changedSendSettings,
  dropSavedEdits,
  mergeRunEdits,
  sendSettingsError,
  toRunConfig,
  updateRunEdits,
} from '../lib/runSettings.js';
import {
  DEFAULT_DRAFT_SEARCH,
  dropFromReview,
  hasStagedRows,
  hasUnsavedChoices,
  parseStagedQueue,
  readJson,
  toActiveQuery,
  toSearchDraft,
} from '../lib/stagedQueue.js';

export { DEFAULT_DRAFT_SEARCH };

const WorkbenchContext = createContext(null);
const STAGING_KEY = 'autoconnect_staged_review_v1';
const JOB_KEY = 'autoconnect_active_job_v1';
const RUN_SETTINGS_KEY = 'autoconnect_run_settings_v1';
const COUNT_REFRESH_DELAY_MS = 500;

function readSession(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null; // Storage can be blocked.
  }
}

function writeSession(key, value) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // Ignore quota errors.
  }
}

export function WorkbenchProvider({ children }) {
  const initialStaged = useMemo(() => parseStagedQueue(readSession(STAGING_KEY)), []);
  const initialRecord = useMemo(() => parseJobRecord(readSession(JOB_KEY)), []);
  const initialQuery = initialStaged?.activeQuery || initialRecord?.search || null;

  // System health & settings
  const [dbConnected, setDbConnected] = useState(true);
  const [browserReady, setBrowserReady] = useState(true);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [isHealthKnown, setIsHealthKnown] = useState(false); // Before the first answer the two above are only guesses.
  const [settings, setSettings] = useState(null);
  const [dailyCount, setDailyCount] = useState({ sentLast24h: 0, dailySoftLimit: 60 });
  const [isCountKnown, setIsCountKnown] = useState(false);
  const [historyTotal, setHistoryTotal] = useState(null);
  const [recentRuns, setRecentRuns] = useState([]);

  // Theme
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem('theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const desk = getComputedStyle(document.documentElement).getPropertyValue('--desk').trim();
    if (desk) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', desk);
    try {
      localStorage.setItem('theme', dark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors.
    }
  }, [dark]);

  // Search form draft
  const [searchDraft, setSearchDraft] = useState(() => toSearchDraft(initialQuery));
  const [runEdits, setRunEdits] = useState({}); // Run settings changed in this tab but not saved as default.
  const runConfig = useMemo(() => toRunConfig(settings, runEdits), [settings, runEdits]);
  const setRunConfig = useCallback(
    (update) => setRunEdits((edits) => updateRunEdits(edits, update, settings)),
    [settings]
  );

  useEffect(() => {
    if (!settings) return; // The edits stored before a reload have not been read yet.
    writeSession(RUN_SETTINGS_KEY, Object.keys(runEdits).length > 0 && runEdits);
  }, [settings, runEdits]);

  // Staged review queue (persisted in sessionStorage so reload on /review preserves work)
  const [reviewData, setReviewData] = useState(initialStaged?.reviewData || null);
  const [activeQuery, setActiveQuery] = useState(initialQuery);
  const [decisions, setDecisions] = useState(initialStaged?.decisions || {});
  const [savedNotice, setSavedNotice] = useState(initialStaged?.savedNotice || '');
  const [decisionsChanged, setDirtyDecisions] = useState(() => hasUnsavedChoices(initialStaged?.decisions || {}));
  const dirtyDecisions = decisionsChanged && Boolean(reviewData); // An emptied queue has nothing left to save.

  // Live job state (persists across route navigation!)
  const [job, setJob] = useState(null); // { jobId, type: 'fetch'|'send'|'sync', label }
  const [jobView, setJobView] = useState(EMPTY_JOB_VIEW);
  const [reconnecting, setReconnecting] = useState(false);
  const [jobError, setJobError] = useState('');
  const [activeBatchProfiles, setActiveBatchProfiles] = useState(initialRecord?.batch || []);
  const [lastFetchPayload, setLastFetchPayload] = useState(initialRecord?.search || null);

  const unsubJobRef = useRef(null);
  const jobRecordRef = useRef(null); // The run this tab is following, mirrored in sessionStorage.
  const startingRef = useRef(false);
  const countTimerRef = useRef(null);
  const reviewDataRef = useRef(reviewData); // For job events, which outlive the render that subscribed to them.

  useEffect(() => {
    reviewDataRef.current = reviewData;
    writeSession(STAGING_KEY, reviewData && { reviewData, activeQuery, decisions, savedNotice });
  }, [reviewData, activeQuery, decisions, savedNotice]);

  // Warn before closing/reloading the browser tab during an active run or with unsaved Review edits.
  useEffect(() => {
    if (!dirtyDecisions && !job) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirtyDecisions, job]);

  const refreshDailyCount = useCallback(async () => {
    try {
      const count = await api.getDailyCount();
      setDailyCount(count);
      setIsCountKnown(true);
      return count;
    } catch {
      return null; // Surfaced by health guard.
    }
  }, []);

  const refreshRecentRuns = useCallback(async () => {
    try {
      const res = await api.listRuns(6);
      setRecentRuns(res.items || []);
    } catch {
      // Non-critical.
    }
  }, []);

  const refreshHistoryCount = useCallback(async () => {
    try {
      const res = await api.listProfiles({ status: 'all', page: 1, limit: 1 });
      setHistoryTotal(res.counts?.all ?? res.total ?? 0);
    } catch {
      // Non-critical.
    }
  }, []);

  // One request for a burst of outcomes, such as those missed while disconnected.
  const refreshCountsSoon = useCallback(() => {
    if (countTimerRef.current) return;
    countTimerRef.current = setTimeout(() => {
      countTimerRef.current = null;
      refreshDailyCount();
      refreshRecentRuns();
    }, COUNT_REFRESH_DELAY_MS);
  }, [refreshDailyCount, refreshRecentRuns]);

  const clearReview = useCallback(() => {
    setReviewData(null);
    setActiveQuery(null);
    setDecisions({});
    setSavedNotice('');
    setDirtyDecisions(false);
  }, []);

  const removeFromReview = useCallback((urls) => {
    if (urls.size === 0) return;
    setReviewData((prev) => dropFromReview(prev, urls));
    setDecisions((prev) => Object.fromEntries(Object.entries(prev).filter(([url]) => !urls.has(url))));
  }, []);

  const finishJob = useCallback(
    async (record, result) => {
      if (jobRecordRef.current !== record) return;
      jobRecordRef.current = null;
      unsubJobRef.current = null;
      writeSession(JOB_KEY, null);
      setJob(null);
      setReconnecting(false);
      if (record.type !== 'send') return;

      refreshDailyCount();
      refreshRecentRuns();
      refreshHistoryCount();
      if (record.fromReview && result.status === 'completed') {
        clearReview();
        return;
      }
      // Stopped, rate-limited or failed: keep the rows that were not reached so they can still be sent.
      removeFromReview(handledUrls(record));
      // Outcomes this tab missed while it was disconnected are still in History.
      const recorded = await Promise.all(
        ['sent', 'accepted'].map((status) => api.listProfiles({ status, limit: 100 }).catch(() => null))
      );
      removeFromReview(new Set(recorded.flatMap((page) => page?.items || []).map((p) => p.profileUrl)));
    },
    [clearReview, removeFromReview, refreshDailyCount, refreshRecentRuns, refreshHistoryCount]
  );

  const attachToJob = useCallback(
    (record) => {
      unsubJobRef.current?.();
      jobRecordRef.current = record;
      writeSession(JOB_KEY, record);
      setJob({ jobId: record.jobId, type: record.type, label: record.label });

      let view = { ...EMPTY_JOB_VIEW, sendLog: record.log };
      if (record.type === 'fetch') {
        view.fetchProgress = { collected: 0, target: record.search?.maxFetch ?? 50, page: 0 };
      }
      setJobView(view);
      const apply = (eventName) => (payload) => {
        view = reduceJobEvent(view, eventName, payload);
        setJobView(view);
      };
      const finish = (payload) => {
        const result = { ...withTabNotes(payload, record), startedAt: record.startedAt, endedAt: Date.now() };
        apply('job_done')(result);
        finishJob(record, result);
      };

      unsubJobRef.current = subscribeToJob(
        record.jobId,
        {
          onReconnectChange: setReconnecting,
          fetch_progress: apply('fetch_progress'),
          fetch_complete: (payload) => {
            // A search started in another tab must not replace the choices being made in this one.
            if (!record.search && hasStagedRows(reviewDataRef.current)) {
              record.keptQueue = true;
              return;
            }
            setReviewData(payload);
            const init = {};
            for (const p of payload.freshProfiles || []) {
              init[p.profileUrl] = { status: 'send', note: '', saved: false };
            }
            for (const p of payload.previouslyLater || []) {
              init[p.profileUrl] = { status: 'later', note: '', saved: true };
            }
            for (const p of payload.previouslySkipped || []) {
              init[p.profileUrl] = { status: 'skip', note: p.skipNote || '', saved: true };
            }
            setDecisions(init);
            setSavedNotice('');
            setDirtyDecisions(false);
          },
          send_progress: (payload) => {
            if (isNewInvite(view, payload)) refreshCountsSoon();
            apply('send_progress')(payload);
            if (payload.state === 'visiting') return;
            record.log = view.sendLog;
            writeSession(JOB_KEY, record);
          },
          delay_tick: apply('delay_tick'),
          sync_progress: apply('sync_progress'),
          sync_result: apply('sync_result'),
          needs_attention: apply('needs_attention'),
          resumed: apply('resumed'),
          job_done: finish,
          onLost: () => finish(lostJobResult(record)),
        },
        { getHealth: api.getHealth }
      );
    },
    [finishJob, refreshCountsSoon]
  );

  const loadSettingsAndCounts = useCallback(async (isCancelled = () => false) => {
    const [s, d, r, h] = await Promise.all([
      api.getSettings().catch(() => null),
      api.getDailyCount().catch(() => null),
      api.listRuns(6).catch(() => null),
      api.listProfiles({ status: 'all', page: 1, limit: 1 }).catch(() => null),
    ]);
    if (isCancelled()) return;
    if (s) {
      const stored = readJson(readSession(RUN_SETTINGS_KEY));
      setSettings(s);
      setRunEdits((typed) => mergeRunEdits(stored, typed, s));
    }
    if (d) {
      setDailyCount(d);
      setIsCountKnown(true);
    }
    if (r) setRecentRuns(r.items || []);
    if (h) setHistoryTotal(h.counts?.all ?? h.total ?? 0);
  }, []);

  const applyHealth = useCallback(
    (health) => {
      const connected = health.db === 'connected';
      setDbConnected(connected);
      setBrowserReady(health.browserReady !== false);
      setIsHealthKnown(true);
      if (health.activeJob?.jobId && !jobRecordRef.current) {
        setActiveBatchProfiles([]); // Another tab started this run: the people kept here are from an earlier one.
        attachToJob(createJobRecord({ ...health.activeJob, label: 'Reconnected active run' }));
      }
      return connected;
    },
    [attachToJob]
  );

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    try {
      const health = await api.getHealth();
      const connected = applyHealth(health);
      if (connected && !settings) {
        await loadSettingsAndCounts();
      } else if (connected) {
        await Promise.all([refreshDailyCount(), refreshHistoryCount()]);
      }
      return health;
    } catch {
      setDbConnected(false);
      return null;
    } finally {
      setCheckingHealth(false);
    }
  }, [settings, applyHealth, loadSettingsAndCounts, refreshDailyCount, refreshHistoryCount]);

  useEffect(() => {
    let cancelled = false;
    if (initialRecord) attachToJob(initialRecord);
    async function boot() {
      try {
        const health = await api.getHealth();
        if (cancelled) return;
        if (applyHealth(health)) {
          await loadSettingsAndCounts(() => cancelled);
        }
      } catch {
        if (cancelled) return;
        setDbConnected(false);
        setIsHealthKnown(true);
      }
    }
    boot();

    return () => {
      cancelled = true;
      unsubJobRef.current?.();
    };
    // Run exactly once on mount so user edits to runConfig never trigger re-boot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateSettings = useCallback(async (partial) => {
    const updated = await api.updateSettings(partial);
    setSettings(updated);
    setRunEdits((edits) => dropSavedEdits(edits, updated));
    setDailyCount((prev) => ({ ...prev, dailySoftLimit: updated.dailySoftLimit }));
    return updated;
  }, []);

  const resetRunConfigToDefaults = useCallback(() => setRunEdits({}), []);

  const resetSearchForm = useCallback(() => {
    setSearchDraft(DEFAULT_DRAFT_SEARCH);
  }, []);

  const discardQueue = useCallback(() => {
    clearReview();
    setJobError('');
    if (jobRecordRef.current) return; // Keep showing the run that is still going.
    setJobView(EMPTY_JOB_VIEW);
    setActiveBatchProfiles([]);
  }, [clearReview]);

  const startOnce = useCallback(
    async (start) => {
      if (startingRef.current || jobRecordRef.current) throw new Error('Another run is already starting or active.');
      startingRef.current = true;
      try {
        return await start();
      } catch (err) {
        // The database or browser went away since the last check, or another tab's run is active:
        // show the banner with Retry, or follow that run.
        if ([409, 503].includes(err.status) || err.code === 'BROWSER_NOT_INSTALLED') refreshHealth();
        throw err;
      } finally {
        startingRef.current = false;
      }
    },
    [refreshHealth]
  );

  const startFetchJob = useCallback(
    (payload) =>
      startOnce(async () => {
        setJobError('');
        const { jobId } = await api.startFetch(payload);
        // Clear the previous queue only once the run is accepted: a rejected request must not lose it,
        // and an accepted one must not leave stale profiles in Review mid-run.
        clearReview();
        setActiveQuery(toActiveQuery(payload));
        setLastFetchPayload(payload);
        setActiveBatchProfiles([]);
        attachToJob(
          createJobRecord({ jobId, type: 'fetch', label: payload.queryPreview || 'People search', search: payload })
        );
        return jobId;
      }),
    [attachToJob, clearReview, startOnce]
  );

  const startSendJob = useCallback(
    ({
      selectedProfiles,
      laterProfiles = [],
      skippedProfiles = [],
      searchContext = {},
      fetchedCount = 0,
      label = '',
      fromReview = false,
    }) =>
      startOnce(async () => {
        setJobError('');
        // Before the saved settings load, the caller checked the 24h limit against a built-in one.
        if (!settings) {
          refreshHealth();
          throw new Error('Nothing was sent: your run settings have not loaded yet. Try again in a moment.');
        }
        // The server paces the run from its saved settings, so they must be right before anything is sent.
        const problem = sendSettingsError(runConfig);
        if (problem) throw new Error(`${problem} Fix it on the Search page, then send again.`);
        const changed = changedSendSettings(runConfig, settings);
        if (changed) {
          await updateSettings(changed).catch((err) => {
            throw new Error(`Nothing was sent: your delay settings could not be saved (${err.message}).`);
          });
        }

        const { jobId, alreadySentCount } = await api
          .startSend({ selectedProfiles, laterProfiles, skippedProfiles, searchContext, fetchedCount })
          .catch((err) => {
            if (fromReview && err.code === 'ALREADY_SENT') {
              removeFromReview(new Set(selectedProfiles.map((p) => p.profileUrl)));
              err.message += ' They were removed from Review.';
            }
            throw err;
          });
        setActiveBatchProfiles(selectedProfiles);
        if (fromReview) setDirtyDecisions(false); // Its Later and Skip choices were saved with the send.
        attachToJob(
          createJobRecord({
            jobId,
            type: 'send',
            label: label || `${selectedProfiles.length} invites`,
            fromReview,
            batch: selectedProfiles,
            savedUrls: [...laterProfiles, ...skippedProfiles].map((p) => p.profileUrl),
            alreadySentCount,
          })
        );
        return jobId;
      }),
    [attachToJob, refreshHealth, removeFromReview, settings, runConfig, startOnce, updateSettings]
  );

  // Leaves Review and the active search alone: a sync only reads who accepted.
  const startSyncJob = useCallback(
    () =>
      startOnce(async () => {
        setJobError('');
        const { jobId } = await api.startSync();
        setActiveBatchProfiles([]);
        attachToJob(createJobRecord({ jobId, type: 'sync', label: 'Connections sync' }));
        return jobId;
      }),
    [attachToJob, startOnce]
  );

  const value = {
    dbConnected,
    browserReady,
    checkingHealth,
    isHealthKnown,
    refreshHealth,
    settings,
    dailyCount,
    isCountKnown,
    historyTotal,
    recentRuns,
    dark,
    toggleTheme: () => setDark((d) => !d),
    searchDraft,
    setSearchDraft,
    resetSearchForm,
    runConfig,
    setRunConfig,
    resetRunConfigToDefaults,
    updateSettings,
    refreshDailyCount,
    refreshRecentRuns,
    refreshHistoryCount,
    reviewData,
    activeQuery,
    decisions,
    setDecisions,
    savedNotice,
    setSavedNotice,
    dirtyDecisions,
    setDirtyDecisions,
    discardQueue,
    job,
    isJobActive: Boolean(job),
    ...jobView, // The fields of EMPTY_JOB_VIEW
    reconnecting,
    clearLastJobDone: () => setJobView((prev) => ({ ...prev, lastJobDone: null })),
    lastFetchPayload,
    jobError,
    setJobError,
    activeBatchProfiles,
    startFetchJob,
    startSendJob,
    startSyncJob,
    resumeActiveJob: () => (job?.jobId ? api.resumeJob(job.jobId) : Promise.resolve()),
    abortActiveJob: () => (job?.jobId ? api.abortJob(job.jobId) : Promise.resolve()),
  };

  return <WorkbenchContext.Provider value={value}>{children}</WorkbenchContext.Provider>;
}

export function useWorkbench() {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) throw new Error('useWorkbench must be used inside WorkbenchProvider');
  return ctx;
}
