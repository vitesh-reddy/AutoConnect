import { createContext, useContext, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useActiveRun } from '../hooks/useActiveRun.js';
import { useCounts } from '../hooks/useCounts.js';
import { useHealth } from '../hooks/useHealth.js';
import { useReviewQueue } from '../hooks/useReviewQueue.js';
import { useRunSettings } from '../hooks/useRunSettings.js';
import { useRunStarters } from '../hooks/useRunStarters.js';
import { useTheme } from '../hooks/useTheme.js';
import { EMPTY_JOB_VIEW, parseJobRecord } from '../lib/jobState.js';
import { DEFAULT_DRAFT_SEARCH, parseStagedQueue, toSearchDraft } from '../lib/stagedQueue.js';
import { SESSION_KEYS, readSession } from '../lib/storage.js';

const WorkbenchContext = createContext(null);

/** What every page shares: the state of the app, the settings, the Review queue and the active run. */
export function WorkbenchProvider({ children }) {
  const initialStaged = useMemo(() => parseStagedQueue(readSession(SESSION_KEYS.staging)), []);
  const initialRecord = useMemo(() => parseJobRecord(readSession(SESSION_KEYS.job)), []);
  const initialQuery = initialStaged?.activeQuery || initialRecord?.search || null;

  const { dark, toggleTheme } = useTheme();
  const [searchDraft, setSearchDraft] = useState(() => toSearchDraft(initialQuery));
  const counts = useCounts();
  const runSettings = useRunSettings(counts.setDailyCount);
  const review = useReviewQueue(initialStaged, initialQuery);
  const run = useActiveRun(initialRecord, { review, counts });
  const health = useHealth({ run, runSettings, counts });
  const starters = useRunStarters({ run, review, runSettings, refreshHealth: health.refreshHealth });

  const { job, jobView, setJobView } = run;
  const discardQueue = () => {
    review.clearReview();
    run.setJobError('');
    if (run.isFollowingRun()) return; // Keep showing the run that is still going.
    setJobView(EMPTY_JOB_VIEW);
    run.setActiveBatchProfiles([]);
  };

  const value = {
    ...health,
    dailyCount: counts.dailyCount,
    isCountKnown: counts.isCountKnown,
    historyTotal: counts.historyTotal,
    recentRuns: counts.recentRuns,
    refreshDailyCount: counts.refreshDailyCount,
    refreshHistoryCount: counts.refreshHistoryCount,

    dark,
    toggleTheme,

    searchDraft,
    setSearchDraft,
    resetSearchForm: () => setSearchDraft(DEFAULT_DRAFT_SEARCH),

    settings: runSettings.settings,
    updateSettings: runSettings.updateSettings,
    runConfig: runSettings.runConfig,
    setRunConfig: runSettings.setRunConfig,
    resetRunConfigToDefaults: runSettings.resetRunConfigToDefaults,

    reviewData: review.reviewData,
    activeQuery: review.activeQuery,
    decisions: review.decisions,
    setDecisions: review.setDecisions,
    savedNotice: review.savedNotice,
    setSavedNotice: review.setSavedNotice,
    hasUnsavedDecisions: review.hasUnsavedDecisions,
    setHasUnsavedDecisions: review.setHasUnsavedDecisions,
    discardQueue,

    job,
    isJobActive: Boolean(job),
    ...jobView,
    reconnecting: run.reconnecting,
    clearLastJobDone: () => setJobView((prev) => ({ ...prev, lastJobDone: null })),
    lastFetchPayload: run.lastFetchPayload,
    jobError: run.jobError,
    setJobError: run.setJobError,
    activeBatchProfiles: run.activeBatchProfiles,
    ...starters,
    resumeActiveJob: async () => job && api.resumeJob(job.jobId),
    abortActiveJob: async () => job && api.abortJob(job.jobId),
  };

  return <WorkbenchContext.Provider value={value}>{children}</WorkbenchContext.Provider>;
}

export function useWorkbench() {
  const workbench = useContext(WorkbenchContext);
  if (!workbench) throw new Error('useWorkbench must be used inside WorkbenchProvider');
  return workbench;
}
