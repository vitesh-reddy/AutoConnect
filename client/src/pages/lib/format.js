function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value) {
  const date = toDate(value);
  if (!date) return '—';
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
  return date ? date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
}

export function formatDateGroupLabel(value, now = new Date()) {
  const date = toDate(value);
  if (!date) return 'Unknown date';
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfItem) / 86400000);
  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Yesterday';
  return formatDate(date);
}

export function formatSearchTag(ctx, separator = ' · ') {
  if (ctx?.queryPreview) return ctx.queryPreview;
  return [ctx?.company, ctx?.location, ctx?.role].filter(Boolean).join(separator) || '—';
}

export const RUN_STATUS_CLASS = {
  completed: 'text-ok',
  running: 'text-live',
  aborted: 'text-quiet',
  failed: 'text-danger',
  rate_limited: 'text-warn',
};

export const formatRunStatus = (status) => String(status || '').replaceAll('_', ' ');
