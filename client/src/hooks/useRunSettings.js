import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { dropSavedEdits, mergeRunEdits, toRunConfig, updateRunEdits } from '../lib/runSettings.js';
import { readJson } from '../lib/stagedQueue.js';
import { SESSION_KEYS, readSession, writeSession } from '../lib/storage.js';

/** The saved settings, and `runConfig`: the same with what was changed in this tab but not saved as default. */
export function useRunSettings(setDailyCount) {
  const [settings, setSettings] = useState(null);
  const [runEdits, setRunEdits] = useState({});
  const runConfig = useMemo(() => toRunConfig(settings, runEdits), [settings, runEdits]);

  useEffect(() => {
    if (!settings) return; // The edits stored before a reload have not been read yet.
    writeSession(SESSION_KEYS.runSettings, Object.keys(runEdits).length > 0 && runEdits);
  }, [settings, runEdits]);

  const showSettings = useCallback((saved) => {
    const stored = readJson(readSession(SESSION_KEYS.runSettings));
    setSettings(saved);
    setRunEdits((typed) => mergeRunEdits(stored, typed, saved));
  }, []);

  const updateSettings = async (partial) => {
    const updated = await api.updateSettings(partial);
    setSettings(updated);
    setRunEdits((edits) => dropSavedEdits(edits, updated));
    setDailyCount((prev) => ({ ...prev, dailySoftLimit: updated.dailySoftLimit }));
    return updated;
  };

  return {
    settings,
    showSettings,
    updateSettings,
    runConfig,
    setRunConfig: (update) => setRunEdits((edits) => updateRunEdits(edits, update, settings)),
    resetRunConfigToDefaults: () => setRunEdits({}),
  };
}
