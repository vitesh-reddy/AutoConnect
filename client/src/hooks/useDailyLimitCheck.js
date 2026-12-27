import { useWorkbench } from '../context/WorkbenchContext.jsx';
import { exceedsSoftCap, sendSettingsError } from '../lib/runSettings.js';

/** Returns a function that finds out whether `count` more invites go over the daily limit. */
export function useDailyLimitCheck() {
  const { dailyCount, refreshDailyCount, runConfig } = useWorkbench();
  return async (count) => {
    // The count in memory can be hours old, or miss invites sent from another tab.
    const { sentLast24h } = (await refreshDailyCount()) || dailyCount;
    // startSendJob reports invalid settings; a limit that is not a number can't be compared here.
    if (sendSettingsError(runConfig)) return false;
    return exceedsSoftCap({ sentLast24h, dailySoftLimit: runConfig.dailySoftLimit }, count);
  };
}
