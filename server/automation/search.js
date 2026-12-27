import { SELECTORS, GEO_REGIONS, GEO_ALIASES, COMPANY_ID_MAP, findFirstVisible, isWindowGone } from './selectors.js';
import { ensureAuthenticated } from './checkpoint.js';
import { interruptibleDelay, randomIntInclusive, createAbortError } from './delay.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('search');

function quoteTerm(term) {
  return `"${String(term).replace(/"/g, '').trim()}"`;
}

function normalizeOp(value, fallback) {
  if (value === 'AND' || value === 'OR') return value;
  return fallback;
}

/**
 * Combines active field clauses left-to-right with explicit parentheses whenever
 * AND and OR are mixed, so LinkedIn evaluates the exact logic shown in the UI preview.
 */
function combineClauses(entries) {
  if (entries.length === 0) return '';
  if (entries.length === 1) return entries[0].clause;

  const ops = entries.slice(0, -1).map((e) => e.joinAfter);
  if (ops.every((op) => op === ops[0])) {
    return entries.map((e) => e.clause).join(` ${ops[0]} `);
  }

  let acc = entries[0].clause;
  for (let i = 1; i < entries.length; i++) {
    const op = entries[i - 1].joinAfter;
    const isLast = i === entries.length - 1;
    acc = isLast ? `${acc} ${op} ${entries[i].clause}` : `(${acc} ${op} ${entries[i].clause})`;
  }
  return acc;
}

function resolveGeoUrns(locationValue) {
  const rawKey = String(locationValue || '')
    .trim()
    .toLowerCase();
  if (!rawKey) return [];
  const key = GEO_ALIASES[rawKey] || rawKey;
  return GEO_REGIONS[key]?.geoUrns || [];
}

function resolveCompanyIds(companyValue) {
  const key = String(companyValue || '')
    .trim()
    .toLowerCase();
  if (!key) return [];
  return COMPANY_ID_MAP[key] || [];
}

/**
 * Translates single-value `{ company, location, role }` fields and between-field
 * `companyLocationOp` / `locationRoleOp` (`AND` | `OR`) switches into a LinkedIn
 * People search URL plus a human-readable `queryPreview`.
 * Backward-compatible with flat `mode: 'AND' | 'OR'`.
 */
export function buildSearchQuery({
  company = '',
  location = '',
  role = '',
  mode = 'AND',
  companyLocationOp,
  locationRoleOp,
} = {}) {
  const legacyMode = mode === 'OR' ? 'OR' : 'AND';
  const clOp = normalizeOp(companyLocationOp, legacyMode);
  const lrOp = normalizeOp(locationRoleOp, legacyMode);

  const cleanCompany = String(company || '').trim();
  const cleanLocation = String(location || '').trim();
  const cleanRole = String(role || '').trim();

  const activeFields = [];
  if (cleanCompany) activeFields.push({ key: 'company', value: cleanCompany });
  if (cleanLocation) activeFields.push({ key: 'location', value: cleanLocation });
  if (cleanRole) activeFields.push({ key: 'role', value: cleanRole });

  for (let i = 0; i < activeFields.length - 1; i++) {
    const cur = activeFields[i];
    const next = activeFields[i + 1];
    if (cur.key === 'company' && next.key === 'location') {
      cur.joinAfter = clOp;
    } else if (cur.key === 'location' && next.key === 'role') {
      cur.joinAfter = lrOp;
    } else {
      // Company -> Role when Location is blank uses the first switch.
      cur.joinAfter = clOp;
    }
  }

  const activeOps = activeFields.slice(0, -1).map((f) => f.joinAfter);
  const allBetweenAnd = activeOps.every((op) => op === 'AND');
  const allBetweenOr = activeOps.length > 0 && activeOps.every((op) => op === 'OR');
  const derivedMode = activeFields.length <= 1 ? legacyMode : allBetweenAnd ? 'AND' : allBetweenOr ? 'OR' : 'CUSTOM';

  const queryPreview = combineClauses(
    activeFields.map((f) => ({ clause: quoteTerm(f.value), joinAfter: f.joinAfter }))
  );

  // Only push fields into LinkedIn native facets when all active between-field switches are AND.
  let geoUrns = [];
  let companyIds = [];
  const nativeFilters = [];
  const keywordEntries = [];

  for (const field of activeFields) {
    if (field.key === 'company' && allBetweenAnd) {
      const ids = resolveCompanyIds(field.value);
      if (ids.length > 0) {
        companyIds = ids;
        nativeFilters.push(`currentCompany=[${ids.join(', ')}]`);
        continue;
      }
    }
    if (field.key === 'location' && allBetweenAnd) {
      const ids = resolveGeoUrns(field.value);
      if (ids.length > 0) {
        geoUrns = ids;
        nativeFilters.push(`geoUrn=[${ids.join(', ')}]`);
        continue;
      }
    }
    keywordEntries.push({ clause: quoteTerm(field.value), joinAfter: field.joinAfter });
  }

  const keywords = combineClauses(keywordEntries);

  const url = new URL('https://www.linkedin.com/search/results/people/');
  url.searchParams.set('origin', 'FACETED_SEARCH');
  // Exclude 1st-degree connections already in your network.
  url.searchParams.set('network', '["S","O"]');
  if (keywords) url.searchParams.set('keywords', keywords);
  if (geoUrns.length > 0) {
    url.searchParams.set('geoUrn', `[${geoUrns.map((id) => `"${id}"`).join(',')}]`);
  }
  if (companyIds.length > 0) {
    url.searchParams.set('currentCompany', `[${companyIds.map((id) => `"${id}"`).join(',')}]`);
  }

  // Also provide a company-free base URL when applying LinkedIn's live "Current companies"
  // dropdown filter in AND mode so arbitrary companies aren't stuck in `keywords`.
  let companyFacetBaseUrl = null;
  let unmappedAndCompany = '';
  if (allBetweenAnd && cleanCompany && companyIds.length === 0) {
    unmappedAndCompany = cleanCompany;
    const roleAndUnmappedLoc = keywordEntries.filter((entry) => entry.clause !== quoteTerm(cleanCompany));
    const baseKeywords = combineClauses(roleAndUnmappedLoc);
    const baseUrl = new URL('https://www.linkedin.com/search/results/people/');
    baseUrl.searchParams.set('origin', 'FACETED_SEARCH');
    baseUrl.searchParams.set('network', '["S","O"]');
    if (baseKeywords) baseUrl.searchParams.set('keywords', baseKeywords);
    if (geoUrns.length > 0) {
      baseUrl.searchParams.set('geoUrn', `[${geoUrns.map((id) => `"${id}"`).join(',')}]`);
    }
    companyFacetBaseUrl = baseUrl.toString();
  }

  return {
    url: url.toString(),
    companyFacetBaseUrl,
    unmappedAndCompany,
    keywords,
    geoUrns,
    companyIds,
    queryPreview,
    nativeFilters,
    mode: derivedMode,
    companyLocationOp: clOp,
    locationRoleOp: lrOp,
  };
}

/**
 * Best-effort current company extraction from card snippet (`Current: ... at X`)
 * or headline (`... at X` / `... @ X`), ignoring obvious `Ex-` segments.
 */
export function extractCompanyFromCard(headline = '', snippet = '') {
  const cleanSnippet = String(snippet || '').trim();
  if (/^Current:/i.test(cleanSnippet)) {
    const match = cleanSnippet.match(/\bat\s+([^|•·—–]+)$/i);
    if (match) return match[1].trim();
  }

  const segments = String(headline || '')
    .split(/[|•·—–;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    if (/\b(ex[\s-]+|former(ly)?|prev(ious(ly)?)?|past)\b/i.test(seg)) continue;
    const match = seg.match(/(?:\bat\s+|@\s*)([^,()]{2,50})/i);
    if (match) return match[1].trim();
  }

  return '';
}

async function findResultCards(page) {
  for (const selector of SELECTORS.searchResultCards) {
    const loc = page.locator(selector);
    if ((await loc.count().catch(() => 0)) > 0) return loc;
  }
  return null;
}

async function scrapeCardsOnPage(page) {
  const cardsLocator = await findResultCards(page);
  if (!cardsLocator) return { rawCount: 0, profiles: [] };

  const count = await cardsLocator.count();
  const extracted = [];

  for (let i = 0; i < count; i++) {
    const card = cardsLocator.nth(i);
    const raw = await card
      .evaluate(
        (el, { linkSelectors, snippetSelectors, verifiedSelectors, mutualListSelectors }) => {
          const findEl = (selectors) => {
            for (const sel of selectors) {
              const node = el.querySelector(sel);
              if (node) return node;
            }
            return null;
          };

          const findProfileLink = (selectors) => {
            for (const sel of selectors) {
              const nodes = el.querySelectorAll(sel);
              for (const node of nodes) {
                if (node.closest('ul')) continue;
                const parentText = node.closest('p')?.innerText || '';
                if (/mutual connection/i.test(parentText)) continue;
                const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
                if (txt) return node;
              }
            }
            return null;
          };

          const nameLink = findProfileLink(linkSelectors);
          if (!nameLink) return null;

          const name = (nameLink.textContent || '').replace(/\s+/g, ' ').trim();
          if (!name || /^linkedin member$/i.test(name)) return null;

          const href = nameLink.getAttribute('href') || nameLink.href || '';
          const nameBlock = nameLink.closest('p');
          const column = nameBlock ? nameBlock.parentElement : el;
          const rows = column ? Array.from(column.querySelectorAll(':scope > div > p')) : [];
          const headline = rows[0] ? (rows[0].innerText || '').replace(/\s+/g, ' ').trim() : '';
          const location = rows[1] ? (rows[1].innerText || '').replace(/\s+/g, ' ').trim() : '';

          // Extract degree badge (• 2nd / • 3rd+ / • 1st) next to name link.
          const nameRowText = nameBlock ? (nameBlock.innerText || '').replace(/\s+/g, ' ').trim() : '';
          const degreeMatch = nameRowText.match(/(?:•|·)\s*(1st|2nd|3rd\+?|3rd)/i);
          const degree = degreeMatch ? degreeMatch[1].replace(/\s+/g, '') : '';

          // Skip 1st-degree connections and cards already showing a Pending invite button.
          if (/^1st$/i.test(degree)) return null;
          const hasPendingBtn = Array.from(el.querySelectorAll('button, a')).some((node) => {
            const txt = (node.innerText || '').replace(/\s+/g, ' ').trim();
            const aria = node.getAttribute('aria-label') || '';
            return /^pending$/i.test(txt) || /^pending\b/i.test(aria.trim());
          });
          if (hasPendingBtn) return null;

          // Extract Verified shield badge if present on the card.
          const isVerified = Boolean(findEl(verifiedSelectors));

          // Extract the person's avatar ONLY (never images inside mutual-connections <ul>).
          const isHttpImg = (src) => Boolean(src && /^https?:\/\//i.test(src));
          let avatarUrl = '';
          for (const img of el.querySelectorAll('figure img, img')) {
            if (img.closest('ul')) continue;
            const src = img.getAttribute('src') || img.currentSrc || '';
            if (isHttpImg(src) && !/company-logo/i.test(src)) {
              avatarUrl = src;
              break;
            }
          }

          // Extract mutual connections text and up to 3 tiny avatars.
          let mutualText = '';
          const mutualAvatars = [];
          const mutualList = findEl(mutualListSelectors);
          if (mutualList) {
            for (const img of mutualList.querySelectorAll('img')) {
              const src = img.getAttribute('src') || '';
              if (isHttpImg(src) && mutualAvatars.length < 3) mutualAvatars.push(src);
            }
            const mutualRow = mutualList.parentElement;
            const mutualPara = mutualRow ? mutualRow.querySelector('p') : null;
            if (mutualPara) {
              const candidate = (mutualPara.innerText || '').replace(/\s+/g, ' ').trim();
              if (/mutual/i.test(candidate)) mutualText = candidate;
            }
          }
          if (!mutualText) {
            for (const p of el.querySelectorAll('p')) {
              const t = (p.innerText || '').replace(/\s+/g, ' ').trim();
              if (/mutual connection/i.test(t)) {
                mutualText = t;
                break;
              }
            }
          }

          let snippet = '';
          const snippetNode = findEl(snippetSelectors);
          if (snippetNode) {
            snippet = (snippetNode.innerText || '').replace(/\s+/g, ' ').trim();
          } else {
            for (const p of el.querySelectorAll('p')) {
              const t = (p.innerText || '').replace(/\s+/g, ' ').trim();
              if (/^(Current|Past|Summary|Skills|Education):/i.test(t)) {
                snippet = t;
                break;
              }
            }
          }

          return {
            name,
            href,
            headline,
            location,
            snippet,
            avatarUrl,
            degree,
            isVerified,
            mutualText,
            mutualAvatars,
          };
        },
        {
          linkSelectors: SELECTORS.searchProfileLink,
          snippetSelectors: SELECTORS.searchSnippet,
          verifiedSelectors: SELECTORS.searchVerifiedBadge,
          mutualListSelectors: SELECTORS.searchMutualList,
        }
      )
      .catch(() => null);

    if (!raw) continue;

    const profileUrl = normalizeLinkedInUrl(raw.href);
    if (!profileUrl) continue;

    extracted.push({
      profileUrl,
      name: raw.name,
      headline: raw.headline || '',
      company: extractCompanyFromCard(raw.headline, raw.snippet),
      location: raw.location || '',
      avatarUrl: raw.avatarUrl || '',
      degree: raw.degree || '',
      isVerified: Boolean(raw.isVerified),
      snippet: raw.snippet || '',
      mutualText: raw.mutualText || '',
      mutualAvatars: Array.isArray(raw.mutualAvatars) ? raw.mutualAvatars.slice(0, 3) : [],
    });
  }

  return { rawCount: count, profiles: extracted };
}

function isResultsPage(rawUrl) {
  return new URL(rawUrl).pathname.startsWith('/search/results/people');
}

function resultsPageUrl(resultsUrl, pageNumber) {
  const url = new URL(resultsUrl);
  if (pageNumber > 1) url.searchParams.set('page', String(pageNumber));
  return url.toString();
}

/** Identifies the results on screen by the first few people linked, whether or not we collect them. */
async function readResultsFingerprint(page) {
  const cards = await findResultCards(page);
  if (!cards) return '';
  return cards
    .evaluateAll((els, linkSelector) => {
      const hrefs = els.map((el) => el.querySelector(linkSelector)?.getAttribute('href')?.split('?')[0]);
      return hrefs.filter(Boolean).slice(0, 3).join('|');
    }, SELECTORS.searchProfileLink.join(', '))
    .catch(() => '');
}

/** Waits for the next page's people, not just its URL, which can change before the cards do. */
async function waitForPageChange(page, prevUrl, prevFingerprint, signal, waitScale) {
  const deadline = Date.now() + 5000 * waitScale;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw createAbortError();
    if (!isResultsPage(page.url())) return true;

    const fingerprint = await readResultsFingerprint(page);
    if (fingerprint && fingerprint !== prevFingerprint) return true;

    await interruptibleDelay(1, signal, undefined, 1000 * waitScale);
  }
  return page.url() !== prevUrl;
}

async function scrollPageSmoothly(page, signal, waitScale) {
  for (let step = 0; step < 3; step++) {
    if (signal?.aborted) throw createAbortError();
    await page
      .evaluate((idx) => {
        const target = Math.floor((document.body.scrollHeight * (idx + 1)) / 3);
        window.scrollTo({ top: target, behavior: 'smooth' });
      }, step)
      .catch(() => {});
    await interruptibleDelay(1, signal, undefined, 1000 * waitScale);
  }
}

/** "Acme Pvt. Ltd." and "Acme" are one company; "Acme" and "Acme Labs" are not. */
function companyKey(name) {
  const words = name
    .toLowerCase()
    .replace(/[.,()]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  while (
    words.length > 1 &&
    /^(inc|incorporated|llc|llp|ltd|limited|pvt|private|plc|corp|corporation|gmbh)$/.test(words.at(-1))
  ) {
    words.pop();
  }
  return words.join(' ');
}

async function tryApplyCurrentCompanyFilter(page, companyName, signal, waitScale) {
  const pill = await findFirstVisible(page, SELECTORS.searchCompanyPill, 2500 * waitScale);
  if (!pill) return false;

  await pill.click({ timeout: 5000 }).catch(() => {});
  const input = await findFirstVisible(page, SELECTORS.searchCompanyInput, 2500 * waitScale);
  if (!input) {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }

  await input.fill(companyName, { timeout: 5000 }).catch(() => {});
  await interruptibleDelay(1, signal, undefined, 1000 * waitScale);

  // Only the company itself: a similar name would fill Review with another company's people,
  // while the caller's keyword search still finds the right ones.
  let picked = false;
  for (const selector of SELECTORS.searchTypeaheadOption) {
    const options = page.locator(selector);
    const count = await options.count().catch(() => 0);
    if (count === 0) continue;

    const target = companyKey(companyName);
    for (let i = 0; i < Math.min(count, 8); i++) {
      // The first line is the name; the rest is "Company • Industry".
      const [name] = (
        await options
          .nth(i)
          .innerText()
          .catch(() => '')
      )
        .trim()
        .split('\n');
      if (companyKey(name) !== target) continue;
      await options
        .nth(i)
        .click({ timeout: 5000 })
        .catch(() => {});
      picked = true;
      break;
    }
    if (picked) break;
  }

  if (!picked) {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }

  const applyBtn = await findFirstVisible(page, SELECTORS.searchApplyResults, 2500 * waitScale);
  if (!applyBtn) {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }

  await applyBtn.click({ timeout: 5000 }).catch(() => {});
  await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  await interruptibleDelay(1, signal, undefined, 1000 * waitScale);
  return page.url().includes('currentCompany=');
}

/** Reads result pages into `collectedMap` until a stop condition is met, and returns which one. */
async function collectResults(
  page,
  query,
  maxFetch,
  collectedMap,
  { signal, emit, requestManualAttention, waitScale }
) {
  const auth = { signal, requestManualAttention, waitScale };
  const maxPages = Math.min(40, Math.max(10, Math.ceil(maxFetch / 4) + 6));
  const maxEmptyPages = 5;
  let consecutiveEmptyPages = 0;

  const onResults = async () => !(await ensureAuthenticated(page, auth)) && isResultsPage(page.url());
  const openResults = async (url) => {
    for (let redirects = 0; redirects < 2; redirects++) {
      do {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      } while (await ensureAuthenticated(page, auth));
      if (isResultsPage(page.url())) return;
      log.debug('Redirected off search page, re-navigating', { currentUrl: page.url() });
    }
    throw new Error('LinkedIn did not open the search results page.');
  };

  let resultsUrl = query.companyFacetBaseUrl || query.url;
  log.info('Starting search fetch', {
    maxFetch,
    maxPages,
    mode: query.mode,
    keywords: query.keywords,
    geoUrns: query.geoUrns,
    companyIds: query.companyIds,
    unmappedAndCompany: query.unmappedAndCompany || undefined,
    initialUrl: resultsUrl,
  });
  await openResults(resultsUrl);

  // Dynamically apply LinkedIn's native "Current companies" filter for any unmapped company in AND mode.
  // Avoids dumping "Amazon" etc. into `keywords` (which pulls certifications & past mentions).
  if (query.unmappedAndCompany) {
    const applied = await tryApplyCurrentCompanyFilter(page, query.unmappedAndCompany, signal, waitScale);
    log.info('Dynamic Current companies filter result', {
      company: query.unmappedAndCompany,
      applied,
      finalUrl: page.url(),
    });
    resultsUrl = applied ? page.url() : query.url;
    if (!applied) await openResults(resultsUrl);
  }

  let resultsPage = 1;
  for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
    if (signal?.aborted) throw createAbortError();

    // Checked again once the cards have had time to load, because LinkedIn can redirect late.
    let ready = await onResults();
    for (let attempt = 1; ; attempt++) {
      if (!ready) await openResults(resultsPageUrl(resultsUrl, resultsPage));
      await page
        .waitForSelector(SELECTORS.searchResultCards.join(', '), { timeout: 15000 * waitScale })
        .catch(() => {});
      await scrollPageSmoothly(page, signal, waitScale);
      ready = await onResults();
      if (ready) break;
      if (attempt === 5) throw new Error('LinkedIn kept interrupting the search.');
    }
    resultsUrl = page.url();

    const { rawCount, profiles: cards } = await scrapeCardsOnPage(page);
    if (rawCount === 0) {
      log.debug('No search cards found on page', { pageNum, url: page.url() });
      return 'no_cards_found';
    }

    let addedOnPage = 0;
    for (const profile of cards) {
      if (collectedMap.has(profile.profileUrl)) continue;
      collectedMap.set(profile.profileUrl, profile);
      addedOnPage++;
      if (collectedMap.size >= maxFetch) break;
    }

    log.debug('Scraped search page', {
      pageNum,
      rawCount,
      validCards: cards.length,
      addedOnPage,
      collected: collectedMap.size,
      maxFetch,
      consecutiveEmptyPages,
      url: page.url(),
    });

    emit('fetch_progress', {
      collected: collectedMap.size,
      target: maxFetch,
      page: pageNum,
    });

    if (collectedMap.size >= maxFetch) return 'reached_max_fetch';

    if (addedOnPage === 0) {
      consecutiveEmptyPages++;
      // Keep advancing past pages full of 1st-degree / Pending / duplicate cards,
      // but stop after several empty pages so stuck pagination never loops forever.
      if (consecutiveEmptyPages >= maxEmptyPages) return 'max_empty_pages';
    } else {
      consecutiveEmptyPages = 0;
    }

    const nextBtn = await findFirstVisible(page, SELECTORS.searchNextButton, 2000 * waitScale);
    if (!nextBtn) return 'next_button_missing';

    const isDisabled =
      (await nextBtn.isDisabled().catch(() => true)) ||
      (await nextBtn.getAttribute('aria-disabled').catch(() => null)) === 'true';
    if (isDisabled) return 'next_button_disabled';

    const prevUrl = page.url();
    const fingerprint = await readResultsFingerprint(page);
    await nextBtn.click({ timeout: 8000 }).catch(() => null);
    const changed = await waitForPageChange(page, prevUrl, fingerprint, signal, waitScale);
    if (changed) resultsPage++;
    log.debug('Paginated to next page', { fromPage: pageNum, changed, url: page.url() });
    await interruptibleDelay(randomIntInclusive(1, 2), signal, undefined, 1000 * waitScale);
    await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  }

  return 'max_pages_reached';
}

/**
 * Step 1: Strictly read-only LinkedIn People search and pagination scraper.
 * An interrupted fetch still returns what it collected; it throws only if that is nothing.
 * @returns {Promise<{profiles: object[], query: object, stopReason: string}>}
 */
export async function runSearchFetch(
  page,
  params,
  // waitScale multiplies every wait; only tests lower it.
  { signal, emit, requestManualAttention, waitScale = 1 }
) {
  const maxFetch = Math.min(150, Math.max(1, Number.parseInt(String(params.maxFetch ?? 50), 10) || 50));
  const query = buildSearchQuery(params);
  const collectedMap = new Map();

  let stopReason;
  let failure = null;
  try {
    stopReason = await collectResults(page, query, maxFetch, collectedMap, {
      signal,
      emit,
      requestManualAttention,
      waitScale,
    });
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
  if (failure && collectedMap.size === 0) throw failure;
  if (failure) log.warn('Search fetch interrupted, keeping what was collected', { error: failure.message });

  log.info('Search fetch complete', { collected: collectedMap.size, maxFetch, stopReason });
  return {
    profiles: [...collectedMap.values()],
    query,
    stopReason,
  };
}
