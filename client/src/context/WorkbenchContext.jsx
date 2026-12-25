import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, subscribeToJob } from '../api/client.js';

const WorkbenchContext = createContext(null);
const STAGING_KEY = 'outreach_staged_review_v1';

const DEFAULT_DRAFT_SEARCH = {
  company: '',
  companyLocationOp: 'AND',
  location: '',
  locationRoleOp: 'AND',
  role: '',
};

function loadStaged() {
  try {
    const raw = sessionStorage.getItem(STAGING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Ignore storage issues.
  }
  return null;
}

export function WorkbenchProvider({ children }) {
  const initialStaged = useMemo(() => loadStaged(), []);

  // System health & settings
  const [dbConnected, setDbConnected] = useState(true);
  const [browserReady, setBrowserReady] = useState(true);
  const [browserPath, setBrowserPath] = useState('');
  const [settings, setSettings] = useState(null);
  const [dailyCount, setDailyCount] = useState({ sentLast24h: 0, dailySoftLimit: 60 });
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
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('theme', dark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors.
    }
  }, [dark]);

  // Search form draft
  const [searchDraft, setSearchDraft] = useState(initialStaged?.activeQuery || DEFAULT_DRAFT_SEARCH);
  const [runConfig, setRunConfig] = useState({
    maxFetch: 50,
    minDelaySec: 15,
    maxDelaySec: 45,
    dailySoftLimit: 60,
  });

  // Staged review queue (persisted in sessionStorage so reload on /review preserves work)
  const [reviewData, setReviewData] = useState(initialStaged?.reviewData || null);
  const [activeQuery, setActiveQuery] = useState(initialStaged?.activeQuery || null);
  const [decisions, setDecisions] = useState(initialStaged?.decisions || {});
  const [savedNotice, setSavedNotice] = useState(initialStaged?.savedNotice || '');
  const [dirtyDecisions, setDirtyDecisions] = useState(false);

  // Live job state (persists across route navigation!)
  const [job, setJob] = useState(null); // { jobId, type: 'fetch'|'send', label }
  const [fetchProgress, setFetchProgress] = useState(null);
  const [sendProgress, setSendProgress] = useState(null);
  const [sendOutcomes, setSendOutcomes] = useState({});
  const [sendLog, setSendLog] = useState([]);
  const [delayTick, setDelayTick] = useState(null);
  const [needsAttention, setNeedsAttention] = useState(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [lastJobDone, setLastJobDone] = useState(null);
  const [jobError, setJobError] = useState('');
  const [activeBatchProfiles, setActiveBatchProfiles] = useState([]);

  const unsubJobRef = useRef(null);

  useEffect(() => {
    try {
      if (reviewData) {
        sessionStorage.setItem(
          STAGING_KEY,
          JSON.stringify({ reviewData, activeQuery, decisions, savedNotice })
        );
      } else {
        sessionStorage.removeItem(STAGING_KEY);
      }
    } catch {
      // Ignore quota errors.
    }
  }, [reviewData, activeQuery, decisions, savedNotice]);

  const refreshDailyCount = useCallback(async () => {
    try {
      const count = await api.getDailyCount();
      setDailyCount(count);
    } catch {
      // Surfaced by health guard.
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

  const attachToJob = useCallback(
    (jobId, type, label = '', targetCount = null) => {
      unsubJobRef.current?.();
      setJobError('');
      setLastJobDone(null);
      setNeedsAttention(null);
      setDelayTick(null);
      setJob({ jobId, type, label });
      if (type === 'fetch') {
        setFetchProgress({ collected: 0, target: targetCount ?? 50, page: 0 });
      }

      unsubJobRef.current = subscribeToJob(jobId, {
        onReconnectChange: setReconnecting,
        fetch_progress: (payload) => setFetchProgress(payload),
        fetch_complete: (payload) => {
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
          setSendProgress(payload);
          if (payload.state !== 'visiting') {
            setDelayTick(null);
            setSendOutcomes((prev) => ({
              ...prev,
              [payload.profileUrl]: { state: payload.state, errorReason: payload.errorReason || null },
            }));
            setSendLog((prev) => [
              { ...payload, ts: Date.now() },
              ...prev.filter((item) => item.profileUrl !== payload.profileUrl),
            ]);
          }
        },
        delay_tick: (payload) => setDelayTick(payload),
        needs_attention: (payload) => setNeedsAttention(payload),
        resumed: () => setNeedsAttention(null),
        job_done: (payload) => {
          setJob(null);
          setNeedsAttention(null);
          setDelayTick(null);
          setReconnecting(false);
          setLastJobDone(payload);
          if (payload.type === 'send') {
            refreshDailyCount();
            refreshRecentRuns();
            refreshHistoryCount();
          }
          unsubJobRef.current = null;
        },
      });
    },
    [refreshDailyCount, refreshRecentRuns, refreshHistoryCount]
  );

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const health = await api.getHealth();
        if (cancelled) return;
        const connected = health.db === 'connected';
        setDbConnected(connected);
        setBrowserReady(health.browserReady !== false);
        setBrowserPath(health.browserExecutablePath || '');

        if (health.activeJob?.jobId) {
          attachToJob(health.activeJob.jobId, health.activeJob.type, 'Reconnected active run');
        }

        if (connected) {
          const [s, d, r, h] = await Promise.all([
            api.getSettings().catch(() => null),
            api.getDailyCount().catch(() => null),
            api.listRuns(6).catch(() => null),
            api.listProfiles({ status: 'all', page: 1, limit: 1 }).catch(() => null),
          ]);
          if (cancelled) return;
          if (s) {
            setSettings(s);
            setRunConfig({
              maxFetch: s.defaultMaxFetch,
              minDelaySec: s.minDelaySec,
              maxDelaySec: s.maxDelaySec,
              dailySoftLimit: s.dailySoftLimit,
            });
          }
          if (d) setDailyCount(d);
          if (r) setRecentRuns(r.items || []);
          if (h) setHistoryTotal(h.counts?.all ?? h.total ?? 0);
        }
      } catch {
        if (!cancelled) setDbConnected(false);
      }
    }
    boot();

    return () => {
      cancelled = true;
      unsubJobRef.current?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateSettings = useCallback(async (partial) => {
    const updated = await api.updateSettings(partial);
    setSettings(updated);
    setDailyCount((prev) => ({ ...prev, dailySoftLimit: updated.dailySoftLimit }));
    return updated;
  }, []);

  const startFetchJob = useCallback(
    async (payload) => {
      setJobError('');
      setActiveQuery({
        company: payload.company,
        companyLocationOp: payload.companyLocationOp,
        location: payload.location,
        locationRoleOp: payload.locationRoleOp,
        role: payload.role,
        maxFetch: payload.maxFetch,
        queryPreview: payload.queryPreview || '',
      });
      setSendOutcomes({});
      setSendLog([]);
      setSendProgress(null);
      setActiveBatchProfiles([]);
      const { jobId } = await api.startFetch(payload);
      attachToJob(jobId, 'fetch', payload.queryPreview || 'People search', payload.maxFetch);
      return jobId;
    },
    [attachToJob]
  );

  const startSendJob = useCallback(
    async ({ selectedProfiles, laterProfiles = [], skippedProfiles = [], searchContext = {}, fetchedCount = 0, label = '' }) => {
      setJobError('');
      setSendOutcomes({});
      setSendLog([]);
      setSendProgress(null);
      setActiveBatchProfiles(selectedProfiles);

      // Persist delay/limit tweaks silently without clobbering defaultMaxFetch.
      if (settings) {
        const minD = Number(runConfig.minDelaySec);
        const maxD = Number(runConfig.maxDelaySec);
        const cap = Number(runConfig.dailySoftLimit);
        const changed =
          minD !== settings.minDelaySec ||
          maxD !== settings.maxDelaySec ||
          cap !== settings.dailySoftLimit;
        if (changed && Number.isInteger(minD) && Number.isInteger(maxD) && minD <= maxD) {
          await updateSettings({
            defaultMaxFetch: settings.defaultMaxFetch,
            minDelaySec: minD,
            maxDelaySec: maxD,
            dailySoftLimit: cap,
          }).catch(() => {});
        }
      }

      const { jobId } = await api.startSend({
        selectedProfiles,
        laterProfiles,
        skippedProfiles,
        searchContext,
        fetchedCount,
      });
      attachToJob(jobId, 'send', label || `${selectedProfiles.length} invites`);
      setDirtyDecisions(false);
      return jobId;
    },
    [attachToJob, settings, runConfig, updateSettings]
  );

  const clearReview = useCallback(() => {
    setReviewData(null);
    setDecisions({});
    setSavedNotice('');
    setDirtyDecisions(false);
    setLastJobDone(null);
  }, []);

  const value = {
    dbConnected,
    browserReady,
    browserPath,
    settings,
    dailyCount,
    historyTotal,
    recentRuns,
    dark,
    toggleTheme: () => setDark((d) => !d),
    searchDraft,
    setSearchDraft,
    runConfig,
    setRunConfig,
    updateSettings,
    refreshDailyCount,
    refreshRecentRuns,
    refreshHistoryCount,
    reviewData,
    setReviewData,
    activeQuery,
    decisions,
    setDecisions,
    savedNotice,
    setSavedNotice,
    dirtyDecisions,
    setDirtyDecisions,
    clearReview,
    job,
    isJobActive: Boolean(job),
    fetchProgress,
    sendProgress,
    sendOutcomes,
    sendLog,
    delayTick,
    needsAttention,
    reconnecting,
    lastJobDone,
    jobError,
    setJobError,
    activeBatchProfiles,
    startFetchJob,
    startSendJob,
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
