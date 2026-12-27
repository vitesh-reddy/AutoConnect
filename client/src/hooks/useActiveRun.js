import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { subscribeToJob } from '../api/jobStream.js';
import {
  EMPTY_JOB_VIEW,
  handledUrls,
  isNewInvite,
  lostJobResult,
  reduceJobEvent,
  withTabNotes,
} from '../lib/jobState.js';
import { SESSION_KEYS, writeSession } from '../lib/storage.js';

/** Follows one run at a time, also through a reload (`initialRecord`), and tidies Review when it ends. */
export function useActiveRun(initialRecord, { review, counts }) {
  const { hasUnsavedDecisions, hasStagedRowsNow, fillReview, clearReview, removeFromReview } = review;
  const { refreshDailyCount, refreshRecentRuns, refreshHistoryCount, refreshCountsSoon } = counts;

  const [job, setJob] = useState(null); // { jobId, type: 'fetch'|'send'|'sync', label }
  const [jobView, setJobView] = useState(EMPTY_JOB_VIEW);
  const [reconnecting, setReconnecting] = useState(false);
  const [jobError, setJobError] = useState('');
  const [activeBatchProfiles, setActiveBatchProfiles] = useState(initialRecord?.batch || []);
  const [lastFetchPayload, setLastFetchPayload] = useState(initialRecord?.search || null);
  const unsubscribeRef = useRef(null);
  const recordRef = useRef(null); // The run this tab is following, mirrored in sessionStorage.

  useEffect(() => {
    if (!hasUnsavedDecisions && !job) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedDecisions, job]);

  const finishJob = useCallback(
    async (record, result) => {
      if (recordRef.current !== record) return;
      recordRef.current = null;
      unsubscribeRef.current = null;
      writeSession(SESSION_KEYS.job, null);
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
      unsubscribeRef.current?.();
      recordRef.current = record;
      writeSession(SESSION_KEYS.job, record);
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

      unsubscribeRef.current = subscribeToJob(
        record.jobId,
        {
          onReconnectChange: setReconnecting,
          fetch_progress: apply('fetch_progress'),
          fetch_complete: (found) => {
            // A search started in another tab must not replace the choices being made in this one.
            if (!record.search && hasStagedRowsNow()) record.keptQueue = true;
            else fillReview(found);
          },
          send_progress: (payload) => {
            if (isNewInvite(view, payload)) refreshCountsSoon();
            apply('send_progress')(payload);
            if (payload.state === 'visiting') return;
            record.log = view.sendLog;
            writeSession(SESSION_KEYS.job, record);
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
    [finishJob, refreshCountsSoon, hasStagedRowsNow, fillReview]
  );

  useEffect(() => {
    if (initialRecord) attachToJob(initialRecord);
    return () => unsubscribeRef.current?.();
  }, [initialRecord, attachToJob]);

  return {
    job,
    jobView,
    setJobView,
    reconnecting,
    jobError,
    setJobError,
    activeBatchProfiles,
    setActiveBatchProfiles,
    lastFetchPayload,
    setLastFetchPayload,
    attachToJob,
    isFollowingRun: useCallback(() => Boolean(recordRef.current), []),
  };
}
