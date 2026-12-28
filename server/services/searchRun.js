import { MAX_VALUES, splitValues } from '../automation/search/searchQuery.js';
import { httpError } from '../utils/httpError.js';
import { deduplicateProfiles } from './deduplicate.js';
import { normalizeSearchContext } from './searchContext.js';

/** Searches that were cut short but still returned the people they had found, by `stopReason`. */
const EARLY_STOPS = {
  aborted: { status: 'aborted', reason: 'Stopped before the search finished. ' },
  window_closed: { status: 'aborted', reason: 'The browser window was closed before the search finished. ' },
  interrupted: { status: 'failed', reason: 'The search stopped early because of a problem on LinkedIn. ' },
};

const isMissingOr = (value, allowed) => value === undefined || allowed.includes(value);

export function parseSearchParams(body = {}) {
  const fail = (message) => {
    throw httpError(400, 'INVALID_SEARCH', message);
  };
  const search = normalizeSearchContext(body);
  const maxFetch = body.maxFetch === undefined ? 50 : Number(body.maxFetch);

  if (!search.queryPreview) fail('Enter at least one of Company, Location, or Role.');
  if ([search.location, search.role].some((text) => splitValues(text).length > MAX_VALUES)) {
    fail(`Use up to ${MAX_VALUES} locations and ${MAX_VALUES} roles in one search.`);
  }
  if (!isMissingOr(body.mode, ['AND', 'OR', 'CUSTOM'])) fail('Mode must be "AND", "OR", or "CUSTOM".');
  if (!isMissingOr(body.companyLocationOp, ['AND', 'OR']) || !isMissingOr(body.locationRoleOp, ['AND', 'OR'])) {
    fail('Operators must be "AND" or "OR".');
  }
  if (!Number.isInteger(maxFetch) || maxFetch < 1 || maxFetch > 150) {
    fail('maxFetch must be an integer between 1 and 150.');
  }
  return { ...search, maxFetch };
}

/** How many people LinkedIn showed, and how many of them the app does not have yet. */
function foundMessage({ totalScraped, freshProfiles }, isCutShort) {
  if (totalScraped === 0) return isCutShort ? 'Nobody had been found yet.' : 'LinkedIn showed nobody for this search.';
  const fresh = freshProfiles.length;
  if (totalScraped === 1) return `LinkedIn showed 1 person, who is ${fresh ? '' : 'not '}new.`;
  const newPart = fresh === totalScraped ? 'all of them' : fresh === 0 ? 'none of them' : `${fresh} of them`;
  return `LinkedIn showed ${totalScraped} people, ${newPart} new.`;
}

/** Finds people and announces them. The browser stays open after a search that was cut short. */
export async function runSearch(searchParams, { signal, emit, requestManualAttention }, automation) {
  emit('fetch_progress', { collected: 0, target: searchParams.maxFetch, page: 0 });
  const { page } = await automation.getBrowserPage();
  const { profiles, stopReason } = await automation.runSearchFetch(page, searchParams, {
    signal,
    emit,
    requestManualAttention,
  });
  const earlyStop = EARLY_STOPS[signal.aborted ? 'aborted' : stopReason];

  let found;
  try {
    found = await deduplicateProfiles(profiles);
  } finally {
    if (!earlyStop) await automation.closeBrowser();
  }

  emit('fetch_complete', found);
  emit('job_done', {
    type: 'fetch',
    status: earlyStop?.status ?? 'completed',
    summary: {
      freshCount: found.freshProfiles.length,
      previouslyLaterCount: found.previouslyLater.length,
      previouslySkippedCount: found.previouslySkipped.length,
      alreadySentCount: found.alreadySentCount,
      totalScraped: found.totalScraped,
    },
    message: `${earlyStop?.reason ?? ''}${foundMessage(found, Boolean(earlyStop))}`,
  });
}
