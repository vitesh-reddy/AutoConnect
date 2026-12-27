export const SESSION_KEYS = {
  staging: 'autoconnect_staged_review_v1',
  job: 'autoconnect_active_job_v1',
  runSettings: 'autoconnect_run_settings_v1',
};

export function readSession(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null; // Storage can be blocked.
  }
}

export function writeSession(key, value) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // A full or blocked storage only costs what a reload would have restored.
  }
}
