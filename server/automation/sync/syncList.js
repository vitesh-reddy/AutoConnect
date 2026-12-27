import { parseConnectedOn } from './syncRules.js';
import { SYNC_PAGES, isIdStyleSlug } from './syncWords.js';

/** What a sync knows about one of the two LinkedIn lists while it reads it. */
export const createList = () => ({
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

/** Why a row without a date proves nothing yet. Empty when its labels are proof enough. */
function undatedProblem(list, scan, { isFirstTime, inList }) {
  if (isFirstTime || list.dated) return 'undated';
  // Only labels are left to go by, and those are read as English.
  if (!scan.declaresLanguage) return 'noLanguage';
  return inList ? '' : 'alone';
}

/**
 * Adds what is on screen to the list and passes everyone with a clear row to `onPerson`.
 * @returns {Promise<{ added: number, readAgain: boolean }>} `readAgain`: look once more before moving on, because a
 *   row that should have a date may not be fully drawn.
 */
export async function takeRows(list, stage, scan, { now, onPerson }) {
  const countBefore = list.rows.size;
  let readAgain = false;
  list.total = Math.max(list.total, scan.total);
  list.empty = scan.empty;
  list.dated ||= scan.rows.some(({ date }) => date);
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
      const isFirstTime = !list.undated.has(slug);
      list.undated.add(slug);
      readAgain ||= isFirstTime;
      problem = undatedProblem(list, scan, { isFirstTime, inList });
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
    else await onPerson(slug, date);
  }
  if (list.dated) for (const slug of list.undated) list.unclear.set(slug, 'undated');
  return { added: list.rows.size - countBefore, readAgain };
}
