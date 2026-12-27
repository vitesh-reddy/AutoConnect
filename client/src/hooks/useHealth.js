import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { createJobRecord } from '../lib/jobState.js';
import { fetchCounts } from './useCounts.js';

/** Whether the database and the browser are there. Loads the rest once they are, and follows a run already going on. */
export function useHealth({ run, runSettings, counts }) {
  const { attachToJob, isFollowingRun, setActiveBatchProfiles } = run;
  const { settings, showSettings } = runSettings;
  const { showCounts, refreshDailyCount, refreshHistoryCount } = counts;

  const [dbConnected, setDbConnected] = useState(true);
  const [browserReady, setBrowserReady] = useState(true);
  const [isHealthKnown, setIsHealthKnown] = useState(false); // Before the first answer the two above are only guesses.
  const [checkingHealth, setCheckingHealth] = useState(false);

  const loadSettingsAndCounts = useCallback(
    async (isCancelled = () => false) => {
      const [saved, latest] = await Promise.all([api.getSettings().catch(() => null), fetchCounts()]);
      if (isCancelled()) return;
      if (saved) showSettings(saved);
      showCounts(latest);
    },
    [showSettings, showCounts]
  );

  const applyHealth = useCallback(
    (health) => {
      const connected = health.db === 'connected';
      setDbConnected(connected);
      setBrowserReady(health.browserReady !== false);
      setIsHealthKnown(true);
      if (health.activeJob?.jobId && !isFollowingRun()) {
        setActiveBatchProfiles([]); // Another tab started this run: the people kept here are from an earlier one.
        attachToJob(createJobRecord({ ...health.activeJob, label: 'Reconnected active run' }));
      }
      return connected;
    },
    [attachToJob, isFollowingRun, setActiveBatchProfiles]
  );

  const refreshHealth = async () => {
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
  };

  // Runs once: nothing it depends on ever changes. A second run would replace what the user typed meanwhile.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const health = await api.getHealth();
        if (cancelled) return;
        if (applyHealth(health)) await loadSettingsAndCounts(() => cancelled);
      } catch {
        if (cancelled) return;
        setDbConnected(false);
        setIsHealthKnown(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyHealth, loadSettingsAndCounts]);

  return { dbConnected, browserReady, isHealthKnown, checkingHealth, refreshHealth };
}
