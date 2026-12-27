import { jobPage } from '../../context/jobState.js';
import { formatDate } from './format.js';

export const STATE_LABEL = {
  accepted: 'Accepted',
  pending: 'Still pending',
  not_pending: 'No longer pending',
  unchecked: 'Not checked yet',
};

/** LinkedIn gives the day of an acceptance but not the time, and sometimes not even the day. */
export function acceptedText({ state, acceptedAt }) {
  return state === 'accepted' ? formatDate(acceptedAt) : '';
}

export const CONNECTION_FILTERS = [
  { id: 'all', label: 'All' },
  ...Object.entries(STATE_LABEL).map(([id, label]) => ({ id, label })),
];

export const PAGE_SIZES = [25, 50, 100];

const DEFAULTS = { state: 'all', q: '', page: 1, limit: 25 };

export function parseListParams(searchParams) {
  const state = searchParams.get('state');
  const limit = Number(searchParams.get('limit'));
  return {
    state: CONNECTION_FILTERS.some((filter) => filter.id === state) ? state : DEFAULTS.state,
    q: searchParams.get('q') || '',
    page: Math.max(1, Number.parseInt(searchParams.get('page'), 10) || 1),
    limit: PAGE_SIZES.includes(limit) ? limit : DEFAULTS.limit,
  };
}

export function mergeParams(searchParams, patch) {
  const next = new URLSearchParams(searchParams);
  for (const [key, value] of Object.entries(patch)) {
    if (value === DEFAULTS[key]) next.delete(key);
    else next.set(key, String(value));
  }
  return next;
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

export function syncProgressView(progress) {
  if (!progress) return { title: 'Opening the browser…', rows: '', people: '', pct: 0 };
  const { stage, read, settled, total } = progress;
  return {
    title: stage === 'connections' ? 'Reading page 2 of 2: Connections' : 'Reading page 1 of 2: Sent invitations',
    rows: `${plural(read, 'row', 'rows')} read on this page`,
    people: `${settled} of ${plural(total, 'person', 'people')} checked`,
    pct: total > 0 ? Math.min(100, Math.round((settled / total) * 100)) : 0,
  };
}

const READ_TEXT = {
  complete: (read) => `${read} read`,
  partial: (read) => `${read} read, not the whole list`,
  unreadable: () => "Couldn't be read",
  skipped: () => 'Not opened',
};

/** What a sync read on each page. Empty when the browser never opened, which leaves no summary. */
export function readCounts(summary) {
  return [
    { label: 'Sent invitations', list: summary?.invitationsList, read: summary?.invitationsRead },
    { label: 'Connections', list: summary?.connectionsList, read: summary?.connectionsRead },
  ]
    .filter(({ list }) => READ_TEXT[list])
    .map(({ label, list, read }) => ({ label, text: READ_TEXT[list](read ?? 0) }));
}

/**
 * The sync result to show: what the server stored, unless that is from before the run this tab saw end.
 * This tab's own result fills in when nothing newer was stored: the browser never opened, saving failed,
 * contact was lost, or the list has not been fetched again yet.
 */
export function latestSyncResult(ended, stored) {
  const isStoredOlder = ended && stored && new Date(stored.finishedAt) < ended.startedAt;
  if (stored && !isStoredOlder) return stored;
  if (!ended) return null;
  return { ...ended.summary, status: ended.status, message: ended.message, finishedAt: ended.endedAt };
}

/** How the numbers from `readCounts` relate to the ones LinkedIn shows. */
export function comparisonText({ status, invitationsList, connectionsList, uncheckedCount }) {
  if (status !== 'completed') return '';
  const listsThatAre = (wanted) =>
    [
      ['Sent invitations', invitationsList],
      ['Connections', connectionsList],
    ]
      .filter(([, list]) => list === wanted)
      .map(([name]) => name);
  const complete = listsThatAre('complete');
  const partial = listsThatAre('partial');
  return [
    complete.length === 2 && 'Compare these numbers with the ones LinkedIn shows.',
    complete.length === 1 && `Compare the ${complete[0]} number with the one LinkedIn shows.`,
    partial.length > 0 &&
      `The sync did not read ${partial.join(' or ')} to the end${
        uncheckedCount ? ', so some people may have no answer yet.' : '. That is fine, because everyone has an answer.'
      }`,
  ]
    .filter(Boolean)
    .join(' ');
}

export function attentionText(needsAttention) {
  return (
    needsAttention.message ||
    'LinkedIn asked for a sign-in or a security check. Finish it in the LinkedIn window, then click Resume.'
  );
}

/** What a screen reader is told. The row counts are left out because they change every few seconds. */
export function syncAnnouncement({ isSyncing, needsAttention, result }) {
  if (!isSyncing) return result?.message ?? '';
  return needsAttention ? `Sync paused. ${attentionText(needsAttention)}` : 'Sync is running.';
}

export function syncBlockedReason({ dbConnected, browserReady, job }) {
  if (!dbConnected) return 'The database is not connected.';
  if (!browserReady) return 'The browser for LinkedIn is not installed.';
  return job ? `Wait for the active run on ${jobPage(job.type).name} to finish first.` : '';
}

/** `counts` follow the search but not the state filter. */
export function emptyListText({ state, q, counts }) {
  const search = q.trim();
  if (!counts?.all) {
    return search
      ? `Nobody matches “${search}”.`
      : 'Nobody invited yet. People appear here once you have sent them an invite.';
  }
  return `Nobody ${search ? `matching “${search}” ` : ''}is in “${STATE_LABEL[state]}”.`;
}
