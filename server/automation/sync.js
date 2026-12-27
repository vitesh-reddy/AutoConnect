import {
  SYNC_CONTROLS,
  SYNC_PAGES,
  SYNC_WORDS,
  isBrowserClosedError,
  isIdStyleSlug,
  isWindowGone,
} from './selectors.js';
import { ensureAuthenticated } from './checkpoint.js';
import { clickButton, drawOnce, nameWords, scanPage, scrollOn } from './syncPage.js';
import { createAbortError, interruptibleDelay, randomIntInclusive, untilAborted } from './delay.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';
import { createLogger } from '../utils/logger.js';

// Everyone on these pages who was not invited by this app is a stranger to it: log counts only,
// and no Playwright messages, which quote the page.
const log = createLogger('sync');

const DAY_MS = 24 * 60 * 60 * 1000;
// Readings in a row that find nothing new: with a total, or dates, to compare with, and without.
const QUIET_CHECKS = 3;
const QUIET_CHECKS_WITHOUT_TOTAL = 6;
const MAX_IDLE_STEPS = 8;
const MAX_DETOURS = 5;
// A handful of rows can look newest-first by chance, for example when the list is sorted by name.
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

const toSource = (value) =>
  Array.isArray(value) ? `[${value.map(toSource)}]` : value instanceof RegExp ? String(value) : JSON.stringify(value);
const toObjectSource = (object) => `{${Object.entries(object).map(([key, value]) => `${key}: ${toSource(value)}`)}}`;

// Sent as source text because LinkedIn's content security policy forbids building functions in the page.
const scanSource = (stage) => {
  const patterns = [SYNC_PAGES[stage], SYNC_CONTROLS, SYNC_WORDS].map(toObjectSource);
  return `(${scanPage})(${[normalizeLinkedInUrl, nameWords, ...patterns]})`;
};

/**
 * "December 20, 2026", "Dec 20, 2026" or "20 December 2026" as 12:00 that day, but never later
 * than `now`. Null for anything else.
 */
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
function isPastInvitation(rows, sentAt) {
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

function countReasons(unclear) {
  const counts = {};
  for (const reason of unclear.values()) counts[reason] = (counts[reason] ?? 0) + 1;
  return counts;
}

function listStatus(list, stopped) {
  if (!list.opened) return 'skipped';
  if (list.rows.size === 0 && !list.empty) return stopped ? 'partial' : 'unreadable';
  return list.ended && list.unclear.size === 0 ? 'complete' : 'partial';
}

/**
 * Reads what is on screen. Null when the browser is not on the list page (any more): another page
 * can show people and Message buttons too.
 */
async function scanList(page, stage) {
  try {
    const drawn = await page.evaluate(drawOnce);
    const scan = await page.evaluateHandle(scanSource(stage));
    const data = await scan.evaluate((result) => result.data);
    if (!`${data.path}/`.startsWith(new URL(SYNC_PAGES[stage].url).pathname)) return null;
    return { ...data, loading: data.loading || !drawn, handle: scan };
  } catch (err) {
    if (await isWindowGone(page, err)) throw err;
    log.debug('Page changed while it was read', { stage, error: err.name });
    return null;
  }
}

/** Scrolls on, or uses the list's button once scrolling moves nothing. Returns whether the page moved. */
async function goFurther({ handle }, signal) {
  try {
    if (await handle.evaluate(scrollOn)) return true;
    // Nobody waits for this after Stop, but it still runs on when a frozen page comes back.
    if (!signal?.aborted) await handle.evaluate(clickButton);
  } catch (err) {
    if (isBrowserClosedError(err)) throw err;
    log.debug('Could not move on in the list', { error: err.name });
  }
  return false;
}

/**
 * Reads the Sent invitations and Connections pages and reports which of `candidates` are on them
 * (REQ-F21). Read-only: the one thing it clicks is the list's own "Load more" button.
 * Never throws once reading has begun; `stopReason` says why it ended early.
 *
 * @param {import('playwright').Page} page
 * @param {{ candidates: { id: string, slug: string, name: string, sentAt: Date|null, settled: boolean }[] }} params
 *   `slug` is the normalised one, or '' when the stored link cannot be read.
 *   `name` only ever withholds "no longer pending": people are matched by their link.
 *   `settled` people are already "no longer pending": updated when seen, but never a reason to read on.
 * @param {object} options
 * @param {(candidate: object) => Promise<boolean|void>} options.onPending Awaited before the next
 *   step. Returning false means the record was not updated.
 * @param {(candidate: object, acceptedAt: Date|null) => Promise<boolean|void>} options.onAccepted
 * @param {number} [options.waitScale] Multiplies every wait; only tests lower it.
 * @param {number} [options.maxSteps] Steps per page; only tests lower it.
 * @returns {Promise<{
 *   invitations: { status: 'complete'|'partial'|'unreadable'|'skipped', read: number },
 *   connections: { status: 'complete'|'partial'|'unreadable'|'skipped', read: number },
 *   notPendingIds: string[],
 *   uncheckedIds: string[],
 *   stopReason: null|'aborted'|'window_closed'|'interrupted'|'layout_not_recognised',
 * }>}
 */
export async function runConnectionSync(
  page,
  { candidates },
  { signal, emit, requestManualAttention, onAccepted, onPending, waitScale = 1, maxSteps = 200 }
) {
  const auth = { signal, requestManualAttention, waitScale };
  const now = new Date();
  const bySlug = new Map(
    candidates.filter(({ slug }) => slug && !isIdStyleSlug(slug)).map((c) => [c.slug.normalize('NFC'), c])
  );
  // Candidate id -> 'pending', 'accepted', or 'changed' when the record was no longer ours to update.
  const found = new Map();
  const newList = () => ({
    opened: false,
    rows: new Map(), // slug -> connected on, or null
    unclear: new Map(), // slug, or a stand-in -> why nothing can be said about it
    undated: new Set(), // slugs of rows that have not shown a date, once a list can have them
    dated: false,
    names: new Map(), // slug -> words of the name shown with it
    total: 0,
    empty: false,
    settled: false, // the last few readings found nothing new
    ended: false,
    unfinished: [], // why it has not ended, for the log
  });
  const mentioned = new Set();
  const lists = { invitations: newList(), connections: newList() };

  const stillOpen = () => [...bySlug.values()].filter(({ id, settled }) => !settled && !found.has(id));
  const pause = () => interruptibleDelay(randomIntInclusive(2, 5), signal, undefined, 1000 * waitScale);

  const save = async (stage, candidate, date) => {
    const state = stage === 'connections' ? 'accepted' : 'pending';
    if (found.get(candidate.id) === state || found.get(candidate.id) === 'changed') return;
    const saved = state === 'accepted' ? await onAccepted(candidate, date) : await onPending(candidate);
    found.set(candidate.id, saved === false ? 'changed' : state);
  };

  /**
   * Adds what is on screen to the list, saving everyone recognised.
   * @returns {Promise<{ added: number, readAgain: boolean }>} `readAgain`: look once more before
   *   moving on, because a row that should have a date may not be fully drawn.
   */
  const takeRows = async (stage, scan) => {
    const list = lists[stage];
    const before = list.rows.size;
    let readAgain = false;
    list.total = Math.max(list.total, scan.total);
    list.empty = scan.empty;
    list.dated ||= scan.rows.some(({ date }) => date);
    for (const slug of scan.mentions) mentioned.add(slug);
    if (scan.strayEvidence) list.unclear.set('#stray', 'stray');

    for (const [i, { slug, names, kind, reason, date: text, inList }] of scan.rows.entries()) {
      if (kind === 'suggestion') {
        if (slug) list.unclear.delete(slug);
        continue;
      }
      if (slug && names.length > 0) list.names.set(slug, names);

      let problem = reason;
      if (text) list.undated.delete(slug);
      else if (!problem && SYNC_PAGES[stage].evidenceDate) {
        const firstTime = !list.undated.has(slug);
        list.undated.add(slug);
        readAgain ||= firstTime;
        if (firstTime || list.dated) problem = 'undated';
        // Only labels are left to go by, and those are read as English.
        else if (!scan.declaresLanguage) problem = 'noLanguage';
        else if (!inList) problem = 'alone';
      }
      if (problem) {
        if (!list.rows.has(slug)) list.unclear.set(slug || `#${i}`, problem);
        continue;
      }

      // A row can be drawn before its buttons, so a clear reading replaces an unclear one.
      list.unclear.delete(slug);
      const date = parseConnectedOn(text, now);
      if (!list.rows.get(slug)) list.rows.set(slug, date);
      if (isIdStyleSlug(slug)) list.unclear.set(slug, 'idLink');
      else if (bySlug.has(slug)) await save(stage, bySlug.get(slug), date);
    }
    if (list.dated) for (const slug of list.undated) list.unclear.set(slug, 'undated');
    return { added: list.rows.size - before, readAgain };
  };

  const report = (stage) =>
    emit('sync_progress', {
      stage,
      read: lists[stage].rows.size,
      settled: [...found.values()].filter((state) => state !== 'changed').length,
      total: candidates.length,
    });

  const isSignInNeeded = () => untilAborted(signal, () => ensureAuthenticated(page, auth));

  const readList = async (stage) => {
    const list = lists[stage];
    const stopFor = (reason) => {
      list.unfinished = [reason];
    };
    let mustOpen = false;
    let detours = 0;
    let still = 0; // readings in a row that found nothing new, with nothing loading
    let quiet = 0; // those of them that were at the end of the list
    let idle = 0;

    for (let step = 0; step < maxSteps; step++) {
      if (step > 0) await pause();
      if (signal?.aborted) throw createAbortError();

      if (step === 0) {
        list.opened = true;
        report(stage);
      }

      // Open the list before looking for a login page: an earlier run may have left one on screen.
      // After a login pause the browser can be anywhere, so the list is read again from the top.
      if (step === 0 || (await isSignInNeeded()) || mustOpen) {
        do {
          await untilAborted(signal, () =>
            page.goto(SYNC_PAGES[stage].url, { waitUntil: 'domcontentloaded', timeout: 60000 })
          );
        } while (await isSignInNeeded());
        mustOpen = false;
      }

      const scan = await untilAborted(signal, () => scanList(page, stage));
      if (!scan) {
        if (++detours === MAX_DETOURS) return stopFor('not the list page');
        mustOpen = true;
        continue;
      }
      if (!scan.english) {
        list.unclear.set('#language', 'language');
        return stopFor('not in English');
      }

      const { added, readAgain } = await takeRows(stage, scan);
      report(stage);
      const recognised = list.rows.size > 0 || list.empty;
      list.unfinished = [
        !recognised && 'no rows',
        scan.loading && 'still loading',
        scan.morePages && 'more pages offered',
        list.rows.size < list.total && `read ${list.rows.size} of ${list.total}`,
        !scan.atBottom && 'not at the bottom',
      ].filter(Boolean);
      if (readAgain) {
        still = quiet = idle = 0;
        continue;
      }

      const open = stillOpen();
      if (recognised && open.length === 0) return stopFor('everybody found');

      still = added === 0 && !scan.loading ? still + 1 : 0;
      quiet = still > 0 && list.unfinished.length === 0 ? quiet + 1 : 0;
      list.settled = still >= QUIET_CHECKS;
      if (quiet >= (list.total > 0 ? QUIET_CHECKS : QUIET_CHECKS_WITHOUT_TOTAL)) {
        list.ended = true;
        return;
      }

      // Past everybody's date, or about to run out of steps: stay here until the list has settled.
      const past = open.filter(({ sentAt }) => stage === 'connections' && isPastInvitation(list.rows, sentAt));
      if (past.length === open.length && list.settled) return stopFor('past every invitation date');
      const stay = past.length === open.length || (past.length > 0 && maxSteps - step <= QUIET_CHECKS + 1);

      const moved = !stay && (await untilAborted(signal, () => goFurther(scan, signal)));
      if (added > 0 || moved) idle = 0;
      else if (quiet === 0) idle += 1;
      if (idle === MAX_IDLE_STEPS) return;
    }
    list.unfinished.push('step limit');
  };

  log.info('Starting connections sync', { candidates: candidates.length });
  let failure = null;
  try {
    const nobodyToLookFor = stillOpen().length === 0;
    await readList('invitations');
    if (nobodyToLookFor ? found.size < candidates.length : stillOpen().length > 0) {
      await pause();
      await readList('connections');
    }
  } catch (err) {
    failure = err;
  }

  let stopReason = null;
  if (failure) {
    const windowGone = await untilAborted(signal, () => isWindowGone(page, failure)).catch(() => false);
    stopReason = windowGone ? 'window_closed' : 'interrupted';
  }
  if (signal?.aborted) stopReason = 'aborted';

  const summary = {};
  for (const [stage, list] of Object.entries(lists)) {
    summary[stage] = { status: listStatus(list, stopReason !== null), read: list.rows.size };
  }
  if (!stopReason && Object.values(summary).every(({ status }) => status === 'unreadable')) {
    stopReason = 'layout_not_recognised';
  }

  /** They may have renamed their profile, or it is somebody else. */
  const isNameElsewhere = (slug, name) => {
    const words = nameWords(name ?? '', SYNC_WORDS.nameless);
    return Object.values(lists).some((list) =>
      [...list.names].some(([other, names]) => other !== slug && isSameName(words, names))
    );
  };
  const isGone = ([slug, { name, sentAt }]) =>
    summary.invitations.status === 'complete' &&
    lists.connections.unclear.size === 0 &&
    (summary.connections.status === 'complete' ||
      (lists.connections.settled && isPastInvitation(lists.connections.rows, sentAt))) &&
    !mentioned.has(slug) &&
    !isNameElsewhere(slug, name);
  const open = stillOpen();
  const notPendingIds = stopReason
    ? []
    : [...bySlug]
        .filter(([, c]) => open.includes(c))
        .filter(isGone)
        .map(([, { id }]) => id);
  const uncheckedIds = candidates
    .filter(({ id, settled }) =>
      found.has(id) ? found.get(id) === 'changed' : !settled && !notPendingIds.includes(id)
    )
    .map(({ id }) => id);

  log.info('Connections sync finished', {
    ...summary,
    unfinishedInvitations: lists.invitations.unfinished,
    unfinishedConnections: lists.connections.unfinished,
    unclearInvitations: countReasons(lists.invitations.unclear),
    unclearConnections: countReasons(lists.connections.unclear),
    notPending: notPendingIds.length,
    unchecked: uncheckedIds.length,
    stopReason,
    ...(failure && { error: failure.name }),
  });
  return { ...summary, notPendingIds, uncheckedIds, stopReason };
}
