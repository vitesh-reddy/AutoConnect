import { countOf, formatDate } from './format.js';
import { jobPage } from './jobState.js';
import { chosenId, mergeListParams, pageNumber } from './listParams.js';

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
  const limit = Number(searchParams.get('limit'));
  return {
    state: chosenId(searchParams, 'state', CONNECTION_FILTERS, DEFAULTS),
    q: searchParams.get('q') || DEFAULTS.q,
    page: pageNumber(searchParams),
    limit: PAGE_SIZES.includes(limit) ? limit : DEFAULTS.limit,
  };
}

export const mergeParams = (searchParams, patch) => mergeListParams(searchParams, patch, DEFAULTS);

export const peopleChecked = ({ settled, total }) => `${settled} of ${countOf(total, 'person', 'people')} checked`;

export function syncProgressView(progress) {
  if (!progress) return { title: 'Opening the browser…', rows: '', people: '', pct: 0 };
  const { stage, read, settled, total } = progress;
  return {
    title: stage === 'connections' ? 'Reading page 2 of 2: Connections' : 'Reading page 1 of 2: Sent invitations',
    rows: `${countOf(read, 'row', 'rows')} read on this page`,
    people: peopleChecked(progress),
    pct: total > 0 ? Math.min(100, Math.round((settled / total) * 100)) : 0,
  };
}

const SHOWN_TEXT = {
  all: (people) => people,
  accepted: (people) => `${people} accepted`,
  pending: (people) => `${people} still pending`,
  not_pending: (people) => `${people} no longer pending`,
  unchecked: (people) => `${people} not checked yet`,
};

export const peopleShown = (state, total) => SHOWN_TEXT[state](countOf(total, 'person', 'people'));

/** The answers so far in one sentence. `counts` follow the search box. */
export function answersSoFar({ all = 0, accepted = 0, unchecked = 0 }, isSearch) {
  if (all === 0) return '';
  const people = `${isSearch ? 'matching ' : ''}${all === 1 ? 'person' : 'people'}`;
  if (unchecked === all) return `${all} ${people} invited, nobody checked yet.`;
  return `${accepted} of ${all} ${people} accepted your invite.`;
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
 * The sync result to show: what the server stored, or the end that this tab saw when nothing newer was stored. That
 * happens when the browser never opened, saving failed, contact was lost or the list is not fetched again yet.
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

const EMPTY_STATE = {
  accepted: { title: 'Nobody has accepted yet' },
  pending: { title: 'No invite is still pending' },
  not_pending: {
    title: 'No invite has disappeared',
    text: 'People are listed here when their invite is gone from LinkedIn and you are not connected.',
  },
  unchecked: { title: 'Everyone has an answer', text: 'The last sync found where every invite stands.' },
};

/** Why the list is empty: { title, text }. `counts` follow the search box. */
export function emptyList({ state, q, counts }) {
  const { all = 0, unchecked = 0 } = counts ?? {};
  if (q.trim()) {
    return {
      title: `Nobody matches “${q.trim()}”`,
      text:
        all > 0
          ? `${countOf(all, 'person', 'people')} with another answer ${all === 1 ? 'does' : 'do'}.`
          : 'The search looks at names, headlines and companies.',
    };
  }
  if (all === 0) return { title: 'Nobody invited yet', text: 'People appear here once you have sent them an invite.' };
  const { title, text } = EMPTY_STATE[state];
  if (text) return { title, text };
  return {
    title,
    text:
      unchecked > 0
        ? `${countOf(unchecked, 'person has', 'people have')} not been checked. Sync now finds out.`
        : 'Sync again later to see new answers.',
  };
}
