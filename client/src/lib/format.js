export const countOf = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const UNKNOWN_DATE = 'Date not known';

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value) {
  const date = toDate(value);
  if (!date) return UNKNOWN_DATE;
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(value) {
  const date = toDate(value);
  return date ? date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : UNKNOWN_DATE;
}

export function formatDateGroupLabel(value, now = new Date()) {
  const date = toDate(value);
  if (!date) return UNKNOWN_DATE;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfItem) / 86400000);
  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Yesterday';
  return formatDate(date);
}

/** Empty when no search was recorded. */
export function formatSearchTag(search) {
  return search?.queryPreview || [search?.company, search?.location, search?.role].filter(Boolean).join(', ');
}

const RUN_STATUS_TEXT = {
  completed: 'Finished',
  running: 'Running',
  aborted: 'Stopped',
  failed: 'Failed',
  rate_limited: 'Stopped by a LinkedIn limit',
};

/** What ended a run early. The server writes about "the user", who is the one reading this. */
export const stopReason = (reason) => (reason ?? '').replace(/^Stopped by user\b/, 'Stopped by you');

export function runStatus(status) {
  return {
    text: RUN_STATUS_TEXT[status] ?? String(status || 'Status not known').replaceAll('_', ' '),
    isProblem: ['failed', 'rate_limited'].includes(status),
  };
}
