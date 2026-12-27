import { useCallback, useRef, useState } from 'react';
import { api } from '../api/client.js';

const REFRESH_DELAY_MS = 500;

/** A count that cannot be read keeps its last value. The health check reports what is wrong. */
const readDaily = () => api.getDailyCount().catch(() => null);
const readRuns = () => api.listRuns(6).catch(() => null);
const readHistory = () => api.listProfiles({ status: 'all', page: 1, limit: 1 }).catch(() => null);

export async function fetchCounts() {
  const [daily, runs, history] = await Promise.all([readDaily(), readRuns(), readHistory()]);
  return { daily, runs, history };
}

/** The invites of the last 24 hours, the number of people in History and the latest runs. */
export function useCounts() {
  const [dailyCount, setDailyCount] = useState({ sentLast24h: 0, dailySoftLimit: 60 });
  const [isCountKnown, setIsCountKnown] = useState(false);
  const [historyTotal, setHistoryTotal] = useState(null);
  const [recentRuns, setRecentRuns] = useState([]);
  const timerRef = useRef(null);

  const showCounts = useCallback(({ daily, runs, history }) => {
    if (daily) {
      setDailyCount(daily);
      setIsCountKnown(true);
    }
    if (runs) setRecentRuns(runs.items || []);
    if (history) setHistoryTotal(history.counts?.all ?? history.total ?? 0);
  }, []);

  const refreshDailyCount = useCallback(async () => {
    const daily = await readDaily();
    showCounts({ daily });
    return daily;
  }, [showCounts]);

  const refreshRecentRuns = useCallback(async () => showCounts({ runs: await readRuns() }), [showCounts]);
  const refreshHistoryCount = useCallback(async () => showCounts({ history: await readHistory() }), [showCounts]);

  /** One request for a burst of outcomes, such as those missed while disconnected. */
  const refreshCountsSoon = useCallback(() => {
    if (timerRef.current) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      refreshDailyCount();
      refreshRecentRuns();
    }, REFRESH_DELAY_MS);
  }, [refreshDailyCount, refreshRecentRuns]);

  return {
    dailyCount,
    setDailyCount,
    isCountKnown,
    historyTotal,
    recentRuns,
    showCounts,
    refreshDailyCount,
    refreshRecentRuns,
    refreshHistoryCount,
    refreshCountsSoon,
  };
}
