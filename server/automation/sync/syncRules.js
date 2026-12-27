import { nameWords } from './syncPage.js';
import { SYNC_WORDS } from './syncWords.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A handful of rows can look newest-first by chance, for example when the list is sorted by name. */
const MIN_ROWS_FOR_DATE_ORDER = 10;

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** "December 20, 2026", "Dec 20, 2026" or "20 December 2026" as 12:00 that day, never later than `now`. Else null. */
export function parseConnectedOn(text, now = new Date()) {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const monthFirst = clean.match(/^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/i);
  const dayFirst = clean.match(/^(\d{1,2}) ([a-z]{3,9})\.?,? (\d{4})$/i);
  if (!monthFirst && !dayFirst) return null;

  const [name, day, year] = monthFirst ? monthFirst.slice(1) : [dayFirst[2], dayFirst[1], dayFirst[3]];
  const month = MONTHS.findIndex((full) => full.startsWith(name.toLowerCase()));
  const date = new Date(Number(year), month, Number(day), 12);
  if (month === -1 || date.getMonth() !== month || date.getDate() !== Number(day)) return null;
  return date > now ? now : date;
}

/** Newest-first dates down to two days before the invitation: that person cannot be further down. */
export function isPastInvitation(rows, sentAt) {
  const dates = [...rows.values()];
  if (!sentAt || dates.length < MIN_ROWS_FOR_DATE_ORDER) return false;
  if (dates.some((date, i) => !date || (i > 0 && date > dates[i - 1]))) return false;
  return dates.at(-1).getTime() <= new Date(sentAt).getTime() - 2 * DAY_MS;
}

/** One shared first name is not enough, unless it is all there is. */
function isSameName(words, otherWords) {
  const [shorter, longer] = [new Set(words), new Set(otherWords)].sort((a, b) => a.size - b.size);
  return shorter.size > 0 && [...shorter].every((word) => longer.has(word)) && (shorter.size > 1 || longer.size === 1);
}

export function countReasons(unclear) {
  const counts = {};
  for (const reason of unclear.values()) counts[reason] = (counts[reason] ?? 0) + 1;
  return counts;
}

export function listStatus(list, stopped) {
  if (!list.opened) return 'skipped';
  if (list.rows.size === 0 && !list.empty) return stopped ? 'partial' : 'unreadable';
  return list.ended && list.unclear.size === 0 ? 'complete' : 'partial';
}

/** Whether another row shows this name: they may have renamed their profile, or it is somebody else. */
function isNameElsewhere(lists, slug, name) {
  const words = nameWords(name ?? '', SYNC_WORDS.nameless);
  return lists.some((list) => [...list.names].some(([other, names]) => other !== slug && isSameName(words, names)));
}

/**
 * Whether somebody whom neither list shows is proven to be gone. LinkedIn never says so, so both lists must have been
 * read far enough, and nothing on them may point to that person.
 */
export function isGone({ slug, name, sentAt }, { invitations, connections }, summary, mentioned) {
  const isConnectionsReadFarEnough =
    summary.connections.status === 'complete' || (connections.settled && isPastInvitation(connections.rows, sentAt));
  return (
    summary.invitations.status === 'complete' &&
    connections.unclear.size === 0 &&
    isConnectionsReadFarEnough &&
    !mentioned.has(slug) &&
    !isNameElsewhere([invitations, connections], slug, name)
  );
}
