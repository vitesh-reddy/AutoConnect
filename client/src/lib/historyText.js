import { countOf } from './format.js';

export const MAX_PER_RUN = 100;

const HEADINGS = {
  all: (people) => people,
  sent: (people) => `${people} invited`,
  accepted: (people) => `${people} accepted`,
  later: (people) => `${people} saved for later`,
  skipped: (people) => `${people} skipped`,
  failed: (people) => `${people} whose invite failed`,
};

export const peopleShown = (status, total) => HEADINGS[status](countOf(total, 'person', 'people'));

/** What an empty status says. */
export const NOBODY = {
  sent: { title: 'No invites waiting', text: 'People you invite are listed here until they accept.' },
  accepted: { title: 'Nobody has accepted yet', text: 'Sync now on Connections finds out who has.' },
  later: { title: 'Nobody saved for later', text: 'Choose Later for a person in Review to keep them here.' },
  skipped: { title: 'Nobody skipped', text: 'Choose Skip for a person in Review to leave them out of later searches.' },
  failed: { title: 'No failed invites', text: 'An invite that could not be sent is listed here, with the reason.' },
};

/** The two lists that can be sent as a whole. `runLabel` names the run in Activity and Past runs. */
export const SEND_ALL = {
  later: { verb: 'Send', runLabel: 'Saved for later queue' },
  failed: { verb: 'Retry', runLabel: 'Retry failed queue' },
};

export function sendAllText(verb, total) {
  if (total > MAX_PER_RUN) return `${verb} the first ${MAX_PER_RUN} invites`;
  return total === 1 ? `${verb} 1 invite` : `${verb} all ${total} invites`;
}

/** "2 later, 1 failed" */
export function statusBreakdown(items) {
  return ['later', 'failed', 'skipped']
    .map((status) => [items.filter((item) => item.status === status).length, status])
    .filter(([count]) => count > 0)
    .map(([count, status]) => `${count} ${status}`)
    .join(', ');
}

/** The name, in Activity and Past runs, of a run for the selected people. */
export function selectionRunLabel(items) {
  const isAll = (status) => items.every((item) => item.status === status);
  if (isAll('failed')) return `Retry ${items.length} failed`;
  return isAll('later') ? `Send ${items.length} saved for later` : `Selected history (${items.length})`;
}
