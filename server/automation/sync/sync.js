import { createLogger } from '../../utils/logger.js';
import { normalizeLinkedInUrl } from '../../utils/normalizeUrl.js';
import { ensureAuthenticated } from '../checkpoint.js';
import { createAbortError, interruptibleDelay, randomIntInclusive, untilAborted } from '../delay.js';
import { isBrowserClosedError, isWindowGone } from '../page.js';
import { createList, takeRows } from './syncList.js';
import { clickButton, drawOnce, nameWords, scanPage, scrollOn } from './syncPage.js';
import { countReasons, isGone, isPastInvitation, listStatus } from './syncRules.js';
import { SYNC_CONTROLS, SYNC_PAGES, SYNC_WORDS, isIdStyleSlug } from './syncWords.js';

/**
 * Everyone on these pages who was not invited by this app is a stranger to it. So log counts only, and no Playwright
 * messages, which quote the page.
 */
const log = createLogger('sync');

/** Readings in a row that find nothing new before a list counts as read: with a total to compare with, and without. */
const QUIET_CHECKS = 3;
const QUIET_CHECKS_WITHOUT_TOTAL = 6;
const MAX_IDLE_STEPS = 8;
const MAX_DETOURS = 5;

const toSource = (value) =>
  Array.isArray(value) ? `[${value.map(toSource)}]` : value instanceof RegExp ? String(value) : JSON.stringify(value);
const toObjectSource = (object) => `{${Object.entries(object).map(([key, value]) => `${key}: ${toSource(value)}`)}}`;

/** Sent as source text, because LinkedIn's content security policy forbids building functions in the page. */
const scanSource = (stage) => {
  const patterns = [SYNC_PAGES[stage], SYNC_CONTROLS, SYNC_WORDS].map(toObjectSource);
  return `(${scanPage})(${[normalizeLinkedInUrl, nameWords, ...patterns]})`;
};

/**
 * Reads what is on screen. Null when the browser is not on the list page (any more): another page can show people and
 * Message buttons too.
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

/** Reads one list to its end, or as far as anybody who is still open can be. `run` is shared by both lists. */
async function readList(page, stage, run) {
  const { signal, emit, maxSteps, lists, found, candidates } = run;
  const list = lists[stage];
  const stopFor = (reason) => {
    list.unfinished = [reason];
  };
  const report = () =>
    emit('sync_progress', {
      stage,
      read: list.rows.size,
      settled: [...found.values()].filter((state) => state !== 'changed').length,
      total: candidates.length,
    });
  const isSignInNeeded = () => untilAborted(signal, () => ensureAuthenticated(page, run));

  let mustOpen = false;
  let detours = 0;
  let still = 0; // readings in a row that found nothing new, with nothing loading
  let quiet = 0; // those of them that were at the end of the list
  let idle = 0;

  for (let step = 0; step < maxSteps; step++) {
    if (step > 0) await run.pause();
    if (signal?.aborted) throw createAbortError();

    if (step === 0) {
      list.opened = true;
      report();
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

    for (const slug of scan.mentions) run.mentioned.add(slug);
    const { added, readAgain } = await takeRows(list, stage, scan, {
      now: run.startedAt,
      onPerson: (slug, date) => run.save(stage, slug, date),
    });
    report();
    const isRecognised = list.rows.size > 0 || list.empty;
    list.unfinished = [
      !isRecognised && 'no rows',
      scan.loading && 'still loading',
      scan.morePages && 'more pages offered',
      list.rows.size < list.total && `read ${list.rows.size} of ${list.total}`,
      !scan.atBottom && 'not at the bottom',
    ].filter(Boolean);
    if (readAgain) {
      still = quiet = idle = 0;
      continue;
    }

    const open = run.stillOpen();
    if (isRecognised && open.length === 0) return stopFor('everybody found');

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
    const shouldStay = past.length === open.length || (past.length > 0 && maxSteps - step <= QUIET_CHECKS + 1);

    const hasMoved = !shouldStay && (await untilAborted(signal, () => goFurther(scan, signal)));
    if (added > 0 || hasMoved) idle = 0;
    else if (quiet === 0) idle += 1;
    if (idle === MAX_IDLE_STEPS) return;
  }
  list.unfinished.push('step limit');
}

/** Everything both lists share: who is looked for, who was found, and how results are saved. */
function createSyncRun(candidates, options) {
  const { signal, waitScale, onAccepted, onPending } = options;
  const bySlug = new Map(
    candidates.filter(({ slug }) => slug && !isIdStyleSlug(slug)).map((c) => [c.slug.normalize('NFC'), c])
  );
  // Candidate id -> 'pending', 'accepted', or 'changed' when the record was no longer ours to update.
  const found = new Map();

  return {
    ...options,
    candidates,
    found,
    startedAt: new Date(),
    mentioned: new Set(),
    lists: { invitations: createList(), connections: createList() },

    stillOpen: () =>
      [...bySlug].filter(([, { id, settled }]) => !settled && !found.has(id)).map(([slug, c]) => ({ ...c, slug })),
    pause: () => interruptibleDelay(randomIntInclusive(2, 5), signal, undefined, 1000 * waitScale),

    async save(stage, slug, date) {
      const candidate = bySlug.get(slug);
      if (!candidate) return;
      const state = stage === 'connections' ? 'accepted' : 'pending';
      if (found.get(candidate.id) === state || found.get(candidate.id) === 'changed') return;
      const saved = state === 'accepted' ? await onAccepted(candidate, date) : await onPending(candidate);
      found.set(candidate.id, saved === false ? 'changed' : state);
    },
  };
}

async function findStopReason(page, failure, signal) {
  if (!failure) return signal?.aborted ? 'aborted' : null;
  const windowGone = await untilAborted(signal, () => isWindowGone(page, failure)).catch(() => false);
  if (signal?.aborted) return 'aborted';
  return windowGone ? 'window_closed' : 'interrupted';
}

/**
 * Reads the Sent invitations and Connections pages and reports which of `candidates` are on them. Read-only: the one
 * thing it clicks is the list's own "Load more" button. Once reading has begun it never throws; `stopReason` says why
 * it ended early.
 *
 * @param {import('playwright').Page} page
 * @param {{ candidates: { id: string, slug: string, name: string, sentAt: Date|null, settled: boolean }[] }} params
 *   `slug` is the normalised one, or '' when the stored link cannot be read.
 *   `name` only ever withholds "no longer pending": people are matched by their link.
 *   `settled` people are already "no longer pending": updated when seen, but never a reason to read on.
 * @param {object} options
 * @param {(candidate: object) => Promise<boolean|void>} options.onPending Awaited before the next step. Returning
 *   false means the record was not updated.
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
export async function runConnectionSync(page, { candidates }, { waitScale = 1, maxSteps = 200, ...options }) {
  const { signal } = options;
  const run = createSyncRun(candidates, { ...options, waitScale, maxSteps });
  const { lists, found, mentioned } = run;

  log.info('Starting connections sync', { candidates: candidates.length });
  let failure = null;
  try {
    const nobodyToLookFor = run.stillOpen().length === 0;
    await readList(page, 'invitations', run);
    if (nobodyToLookFor ? found.size < candidates.length : run.stillOpen().length > 0) {
      await run.pause();
      await readList(page, 'connections', run);
    }
  } catch (err) {
    failure = err;
  }

  let stopReason = await findStopReason(page, failure, signal);
  const summary = {};
  for (const [stage, list] of Object.entries(lists)) {
    summary[stage] = { status: listStatus(list, stopReason !== null), read: list.rows.size };
  }
  if (!stopReason && Object.values(summary).every(({ status }) => status === 'unreadable')) {
    stopReason = 'layout_not_recognised';
  }

  const notPendingIds = stopReason
    ? []
    : run
        .stillOpen()
        .filter((candidate) => isGone(candidate, lists, summary, mentioned))
        .map(({ id }) => id);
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
