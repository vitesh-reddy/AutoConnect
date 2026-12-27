/** The bounds below are those of SETTINGS_BOUNDS in server/models/Settings.js. */
function wholeNumberIn(value, min, max) {
  // Number() alone would accept true, null and [20], which stored settings can hold.
  const n = ['number', 'string'].includes(typeof value) && value !== '' ? Number(value) : NaN;
  return Number.isInteger(n) && n >= min && n <= max;
}

export function maxFetchError(maxFetch) {
  return wholeNumberIn(maxFetch, 1, 150) ? '' : 'People to find must be a whole number from 1 to 150.';
}

/** What is wrong with the settings that a send depends on, or ''. */
export function sendSettingsError({ minDelaySec, maxDelaySec, dailySoftLimit }) {
  if (!wholeNumberIn(minDelaySec, 5, 120)) {
    return 'Wait between invites: the first number must be a whole number of seconds from 5 to 120.';
  }
  if (!wholeNumberIn(maxDelaySec, 5, 300) || Number(maxDelaySec) < Number(minDelaySec)) {
    return 'Wait between invites: the second number must be a whole number of seconds, from the first number up to 300.';
  }
  if (!wholeNumberIn(dailySoftLimit, 1, 200)) {
    return 'Daily invite limit must be a whole number from 1 to 200.';
  }
  return '';
}

/** What is typed in the form, as the settings the server stores. */
export function toSettings({ maxFetch, minDelaySec, maxDelaySec, dailySoftLimit }) {
  return {
    defaultMaxFetch: Number(maxFetch),
    minDelaySec: Number(minDelaySec),
    maxDelaySec: Number(maxDelaySec),
    dailySoftLimit: Number(dailySoftLimit),
  };
}

/** The send settings that differ from the saved ones, or null when there is nothing to save. */
export function changedSendSettings(runConfig, saved) {
  const { minDelaySec, maxDelaySec, dailySoftLimit } = toSettings(runConfig);
  const next = { minDelaySec, maxDelaySec, dailySoftLimit };
  return Object.keys(next).some((key) => next[key] !== saved[key]) ? next : null;
}

/** Shown until the saved settings arrive. Same values as DEFAULT_SETTINGS in server/models/Settings.js. */
const BUILT_IN = { defaultMaxFetch: 50, minDelaySec: 15, maxDelaySec: 45, dailySoftLimit: 60 };

/** What the Search form shows: the saved settings with this tab's unsaved edits on top. */
export function toRunConfig(saved, edits = {}) {
  const { defaultMaxFetch, minDelaySec, maxDelaySec, dailySoftLimit } = saved || BUILT_IN;
  return { maxFetch: defaultMaxFetch, minDelaySec, maxDelaySec, dailySoftLimit, ...edits };
}

export function dropSavedEdits(edits, saved) {
  const defaults = toRunConfig(saved);
  return Object.fromEntries(Object.entries(edits).filter(([key, value]) => Number(value) !== defaults[key]));
}

export function updateRunEdits(edits, update, saved) {
  const current = toRunConfig(saved, edits);
  const changed = Object.entries(update(current)).filter(([key, value]) => value !== current[key]);
  const next = { ...edits, ...Object.fromEntries(changed) };
  return saved ? dropSavedEdits(next, saved) : next; // Until they load, nothing is known to match the saved ones.
}

/** The edits to keep once the saved settings arrive: valid ones from before a reload, then any typed since. */
export function mergeRunEdits(stored, typed, saved) {
  const { maxFetch, minDelaySec, maxDelaySec, dailySoftLimit } = toRunConfig(saved, stored || {});
  const defaults = toRunConfig(saved);
  const restored = {};
  if (!maxFetchError(maxFetch)) restored.maxFetch = maxFetch;
  if (!sendSettingsError({ ...defaults, minDelaySec, maxDelaySec }))
    Object.assign(restored, { minDelaySec, maxDelaySec });
  if (!sendSettingsError({ ...defaults, dailySoftLimit })) restored.dailySoftLimit = dailySoftLimit;
  return dropSavedEdits({ ...restored, ...typed }, saved);
}

export function exceedsSoftCap({ sentLast24h, dailySoftLimit }, selectedCount) {
  return sentLast24h + selectedCount > Number(dailySoftLimit);
}
