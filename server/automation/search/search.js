import { createLogger } from '../../utils/logger.js';
import { ensureAuthenticated } from '../checkpoint.js';
import { createAbortError, interruptibleDelay, randomIntInclusive } from '../delay.js';
import { findFirstVisible, isWindowGone } from '../page.js';
import { SELECTORS } from '../selectors.js';
import { applyCompanyFilter } from './companyFilter.js';
import { readResultsFingerprint, scrapeCardsOnPage } from './searchCards.js';
import { buildSearchQuery } from './searchQuery.js';

const log = createLogger('search');

/** Pages full of connected or invited people are normal, but this many in a row mean that paging is stuck. */
const MAX_EMPTY_PAGES = 5;
const MAX_ATTEMPTS_PER_PAGE = 5;

function isResultsPage(rawUrl) {
  return new URL(rawUrl).pathname.startsWith('/search/results/people');
}

function resultsPageUrl(resultsUrl, pageNumber) {
  const url = new URL(resultsUrl);
  if (pageNumber > 1) url.searchParams.set('page', String(pageNumber));
  return url.toString();
}

const pause = (seconds, { signal, waitScale }) => interruptibleDelay(seconds, signal, undefined, 1000 * waitScale);

/** Waits for the next page's people, not just its URL, which can change before the cards do. */
async function waitForPageChange(page, before, ctx) {
  const deadline = Date.now() + 5000 * ctx.waitScale;
  while (Date.now() < deadline) {
    if (ctx.signal?.aborted) throw createAbortError();
    if (!isResultsPage(page.url())) return true;
    const fingerprint = await readResultsFingerprint(page);
    if (fingerprint && fingerprint !== before.fingerprint) return true;
    await pause(1, ctx);
  }
  return page.url() !== before.url;
}

async function scrollPageSmoothly(page, ctx) {
  for (let step = 0; step < 3; step++) {
    if (ctx.signal?.aborted) throw createAbortError();
    await page
      .evaluate((idx) => {
        const target = Math.floor((document.body.scrollHeight * (idx + 1)) / 3);
        window.scrollTo({ top: target, behavior: 'smooth' });
      }, step)
      .catch(() => {});
    await pause(1, ctx);
  }
}

async function openResults(page, url, ctx) {
  for (let redirects = 0; redirects < 2; redirects++) {
    do {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    } while (await ensureAuthenticated(page, ctx));
    if (isResultsPage(page.url())) return;
    log.debug('Redirected off search page, re-navigating', { currentUrl: page.url() });
  }
  throw new Error('LinkedIn did not open the search results page.');
}

/** Opens the first page of results and returns its address, with the company filter in it when that could be set. */
async function openFirstPage(page, query, ctx) {
  await openResults(page, query.companyFacetBaseUrl || query.url, ctx);
  const company = query.unmappedAndCompany;
  if (!company) return query.url;

  const isApplied = await applyCompanyFilter(page, company, ctx);
  log.info('Dynamic Current companies filter result', { company, applied: isApplied, finalUrl: page.url() });
  if (isApplied) return page.url();
  await openResults(page, query.url, ctx);
  return query.url;
}

/** Loads every card of the current page, and opens `url` again whenever LinkedIn has moved the browser elsewhere. */
async function loadCards(page, url, ctx) {
  const isOnResults = async () => !(await ensureAuthenticated(page, ctx)) && isResultsPage(page.url());
  let isReady = await isOnResults();
  for (let attempt = 1; ; attempt++) {
    if (!isReady) await openResults(page, url, ctx);
    await page
      .waitForSelector(SELECTORS.searchResultCards.join(', '), { timeout: 15000 * ctx.waitScale })
      .catch(() => {});
    await scrollPageSmoothly(page, ctx);
    isReady = await isOnResults(); // Checked again now, because LinkedIn can redirect late.
    if (isReady) return;
    if (attempt === MAX_ATTEMPTS_PER_PAGE) throw new Error('LinkedIn kept interrupting the search.');
  }
}

/** Goes to the next page. Returns why there is none, or whether the page changed. */
async function goToNextPage(page, ctx) {
  const next = await findFirstVisible(page, SELECTORS.searchNextButton, 2000 * ctx.waitScale);
  if (!next) return { stopReason: 'next_button_missing' };
  const isDisabled =
    (await next.isDisabled().catch(() => true)) ||
    (await next.getAttribute('aria-disabled').catch(() => null)) === 'true';
  if (isDisabled) return { stopReason: 'next_button_disabled' };

  const before = { url: page.url(), fingerprint: await readResultsFingerprint(page) };
  await next.click({ timeout: 8000 }).catch(() => null);
  const hasChanged = await waitForPageChange(page, before, ctx);
  await pause(randomIntInclusive(1, 2), ctx);
  await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  return { hasChanged };
}

/** Reads result pages into `people` until a stop condition is met, and returns which one. */
async function collectResults(page, query, maxFetch, people, ctx) {
  const maxPages = Math.min(40, Math.max(10, Math.ceil(maxFetch / 4) + 6));
  const { mode, keywords, geoUrns, companyIds, unmappedAndCompany } = query;
  log.info('Starting search fetch', { maxFetch, maxPages, mode, keywords, geoUrns, companyIds, unmappedAndCompany });

  let resultsUrl = await openFirstPage(page, query, ctx);
  let resultsPage = 1; // Stays behind `pageNum` when a click on Next changed nothing.
  let emptyPages = 0;

  for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
    if (ctx.signal?.aborted) throw createAbortError();
    await loadCards(page, resultsPageUrl(resultsUrl, resultsPage), ctx);
    resultsUrl = page.url();

    const { rawCount, profiles } = await scrapeCardsOnPage(page);
    if (rawCount === 0) {
      log.debug('No search cards found on page', { pageNum, url: page.url() });
      return 'no_cards_found';
    }

    const countBefore = people.size;
    for (const profile of profiles) {
      if (people.size >= maxFetch) break;
      if (!people.has(profile.profileUrl)) people.set(profile.profileUrl, profile);
    }
    const addedOnPage = people.size - countBefore;
    log.debug('Scraped search page', {
      pageNum,
      rawCount,
      validCards: profiles.length,
      addedOnPage,
      collected: people.size,
      maxFetch,
      url: page.url(),
    });
    ctx.emit('fetch_progress', { collected: people.size, target: maxFetch, page: pageNum });
    if (people.size >= maxFetch) return 'reached_max_fetch';

    emptyPages = addedOnPage === 0 ? emptyPages + 1 : 0;
    if (emptyPages >= MAX_EMPTY_PAGES) return 'max_empty_pages';

    const { stopReason, hasChanged } = await goToNextPage(page, ctx);
    if (stopReason) return stopReason;
    if (hasChanged) resultsPage++;
    log.debug('Paginated to next page', { fromPage: pageNum, changed: hasChanged, url: page.url() });
  }
  return 'max_pages_reached';
}

/**
 * Reads people from a LinkedIn search. It never clicks anything on a person's card. An interrupted search still
 * returns what it collected, and throws only if that is nothing. Only tests lower `waitScale`, which multiplies waits.
 * @returns {Promise<{ profiles: object[], query: object, stopReason: string }>}
 */
export async function runSearchFetch(page, params, { signal, emit, requestManualAttention, waitScale = 1 }) {
  const maxFetch = Math.min(150, Math.max(1, Number.parseInt(String(params.maxFetch ?? 50), 10) || 50));
  const ctx = { signal, emit, requestManualAttention, waitScale };
  const query = buildSearchQuery(params);
  const people = new Map();

  let stopReason;
  let failure = null;
  try {
    stopReason = await collectResults(page, query, maxFetch, people, ctx);
  } catch (err) {
    failure = err;
    stopReason = 'interrupted';
  }

  if (signal?.aborted) {
    failure = createAbortError();
    stopReason = 'aborted';
  } else if (await isWindowGone(page, failure)) {
    // A closed window mostly shows up as a page without cards, not as an error.
    failure = new Error('The browser window was closed before the search finished.');
    stopReason = 'window_closed';
  }
  if (failure && people.size === 0) throw failure;
  if (failure) log.warn('Search fetch interrupted, keeping what was collected', { error: failure.message });

  log.info('Search fetch complete', { collected: people.size, maxFetch, stopReason });
  return { profiles: [...people.values()], query, stopReason };
}
