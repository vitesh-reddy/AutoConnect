import { SELECTORS, GEO_REGIONS, GEO_ALIASES, COMPANY_ID_MAP, findFirstVisible } from './selectors.js';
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
  const rawKey = String(locationValue || '').trim().toLowerCase();
  if (!rawKey) return [];
  const key = GEO_ALIASES[rawKey] || rawKey;
  return GEO_REGIONS[key]?.geoUrns || [];
}

function resolveCompanyIds(companyValue) {
  const key = String(companyValue || '').trim().toLowerCase();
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
  const derivedMode =
    activeFields.length <= 1
      ? legacyMode
      : allBetweenAnd
        ? 'AND'
        : allBetweenOr
          ? 'OR'
          : 'CUSTOM';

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

async function scrapeCardsOnPage(page) {
  let cardsLocator = null;
  for (const selector of SELECTORS.searchResultCards) {
    const loc = page.locator(selector);
    if ((await loc.count().catch(() => 0)) > 0) {
      cardsLocator = loc;
      break;
    }
  }
  if (!cardsLocator) return { rawCount: 0, profiles: [], fingerprint: '' };

  const count = await cardsLocator.count();
  const extracted = [];
  let fingerprint = '';

  for (let i = 0; i < count; i++) {
    const card = cardsLocator.nth(i);
    const raw = await card.evaluate(
      (el, { linkSelectors, snippetSelectors }) => {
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
          // Fallback for mock DOMs where evaluate stubs querySelector.
          for (const sel of selectors) {
            const node = el.querySelector(sel);
            if (node) return node;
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
        const isVerified = Boolean(
          el.querySelector('[aria-label="Verified"], svg#verified-small, svg#verified-medium')
        );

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
        const mutualList = el.querySelector('ul[role="presentation"], ul');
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
      }
    ).catch(() => null);

    if (!raw) continue;

    if (!fingerprint && raw.href) {
      fingerprint = String(raw.href);
    }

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

  return { rawCount: count, profiles: extracted, fingerprint };
}

async function waitForPageChange(page, prevUrl, prevFingerprint, signal) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw createAbortError();
    if (page.url() !== prevUrl) return true;

    for (const selector of SELECTORS.searchResultCards) {
      const loc = page.locator(selector);
      const count = await loc.count().catch(() => 0);
      if (count === 0) continue;
      for (let i = 0; i < Math.min(count, 3); i++) {
        const res = await loc
          .nth(i)
          .evaluate((el) => {
            const a = el.querySelector('p a[href*="/in/"], a[href*="/in/"]');
            return a ? a.getAttribute('href') || a.href || '' : '';
          })
          .catch(() => '');
        const key = typeof res === 'string' ? res : res?.href || '';
        if (key) {
          if (key !== prevFingerprint) return true;
          break;
        }
      }
      break;
    }

    await interruptibleDelay(1, signal);
  }
  return false;
}

async function scrollPageSmoothly(page, signal) {
  for (let step = 0; step < 3; step++) {
    if (signal?.aborted) throw createAbortError();
    await page.evaluate((idx) => {
      const target = Math.floor((document.body.scrollHeight * (idx + 1)) / 3);
      window.scrollTo({ top: target, behavior: 'smooth' });
    }, step).catch(() => {});
    await interruptibleDelay(1, signal);
  }
}

async function tryApplyCurrentCompanyFilter(page, companyName, signal) {
  const pill = await findFirstVisible(page, SELECTORS.searchCompanyPill, 2500);
  if (!pill) return false;

  await pill.click({ timeout: 5000 }).catch(() => {});
  const input = await findFirstVisible(page, SELECTORS.searchCompanyInput, 2500);
  if (!input) {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }

  await input.fill(companyName, { timeout: 5000 }).catch(() => {});
  await interruptibleDelay(1, signal);

  // Pick exact case-insensitive company match first, then starts-with, then first matching option.
  let picked = false;
  for (const selector of SELECTORS.searchTypeaheadOption) {
    const options = page.locator(selector);
    const count = await options.count().catch(() => 0);
    if (count === 0) continue;

    const target = companyName.trim().toLowerCase();
    let bestIdx = -1;
    let bestRank = 99;
    for (let i = 0; i < Math.min(count, 8); i++) {
      const txt = (await options.nth(i).innerText().catch(() => '')).replace(/\s+/g, ' ').trim().toLowerCase();
      if (!txt) continue;
      if (txt === target) {
        bestIdx = i;
        bestRank = 0;
        break;
      }
      if (txt.startsWith(target) && bestRank > 1) {
        bestIdx = i;
        bestRank = 1;
      } else if (txt.includes(target) && bestRank > 2) {
        bestIdx = i;
        bestRank = 2;
      }
    }
    if (bestIdx >= 0) {
      await options.nth(bestIdx).click({ timeout: 5000 }).catch(() => {});
      picked = true;
      break;
    }
  }

  if (!picked) {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }

  const applyBtn = await findFirstVisible(page, SELECTORS.searchApplyResults, 2500);
  if (!applyBtn) {
    await page.keyboard.press('Escape').catch(() => {});
    return false;
  }

  await applyBtn.click({ timeout: 5000 }).catch(() => {});
  await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  await interruptibleDelay(1, signal);
  return page.url().includes('currentCompany=');
}

/**
 * Step 1: Strictly read-only LinkedIn People search and pagination scraper.
 */
export async function runSearchFetch(
  page,
  params,
  { signal, emit, requestManualAttention }
) {
  const maxFetch = Math.min(150, Math.max(1, Number.parseInt(String(params.maxFetch ?? 50), 10) || 50));
  const query = buildSearchQuery(params);
  const collectedMap = new Map();
  const maxPages = Math.min(40, Math.max(10, Math.ceil(maxFetch / 4) + 6));
  const maxEmptyPages = 5;
  let consecutiveEmptyPages = 0;

  const initialUrl = query.companyFacetBaseUrl || query.url;
  log.info('Starting search fetch', {
    maxFetch,
    maxPages,
    mode: query.mode,
    keywords: query.keywords,
    geoUrns: query.geoUrns,
    companyIds: query.companyIds,
    unmappedAndCompany: query.unmappedAndCompany || undefined,
    initialUrl,
  });
  await page.goto(initialUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await ensureAuthenticated(page, { signal, requestManualAttention });

  // If auth redirect took us away from search results, navigate back once authenticated.
  if (!page.url().includes('/search/results/people')) {
    log.debug('Redirected off search page after auth, re-navigating', { currentUrl: page.url() });
    await page.goto(initialUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }

  // Dynamically apply LinkedIn's native "Current companies" filter for any unmapped company in AND mode.
  // Avoids dumping "Amazon" etc. into `keywords` (which pulls certifications & past mentions).
  if (query.unmappedAndCompany) {
    const applied = await tryApplyCurrentCompanyFilter(page, query.unmappedAndCompany, signal);
    log.info('Dynamic Current companies filter result', {
      company: query.unmappedAndCompany,
      applied,
      finalUrl: page.url(),
    });
    if (!applied) {
      await page.goto(query.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
  }

  let stopReason = 'max_pages_reached';
  for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
    if (signal?.aborted) {
      stopReason = 'aborted';
      throw createAbortError();
    }
    await ensureAuthenticated(page, { signal, requestManualAttention });

    // Wait briefly for search cards to appear.
    await page.waitForSelector(SELECTORS.searchResultCards.join(', '), { timeout: 15000 }).catch(() => {});
    await scrollPageSmoothly(page, signal);

    const { rawCount, profiles: cards, fingerprint } = await scrapeCardsOnPage(page);
    if (rawCount === 0) {
      stopReason = 'no_cards_found';
      log.debug('No search cards found on page', { pageNum, url: page.url() });
      break;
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

    if (collectedMap.size >= maxFetch) {
      stopReason = 'reached_max_fetch';
      break;
    }

    if (addedOnPage === 0) {
      consecutiveEmptyPages++;
      // Keep advancing past pages full of 1st-degree / Pending / duplicate cards,
      // but stop after several empty pages so stuck pagination never loops forever.
      if (consecutiveEmptyPages >= maxEmptyPages) {
        stopReason = 'max_empty_pages';
        break;
      }
    } else {
      consecutiveEmptyPages = 0;
    }

    const nextBtn = await findFirstVisible(page, SELECTORS.searchNextButton, 2000);
    if (!nextBtn) {
      stopReason = 'next_button_missing';
      break;
    }

    const isDisabled =
      (await nextBtn.isDisabled().catch(() => true)) ||
      (await nextBtn.getAttribute('aria-disabled').catch(() => null)) === 'true';
    if (isDisabled) {
      stopReason = 'next_button_disabled';
      break;
    }

    const prevUrl = page.url();
    await nextBtn.click({ timeout: 8000 }).catch(() => null);
    const changed = await waitForPageChange(page, prevUrl, fingerprint, signal);
    log.debug('Paginated to next page', { fromPage: pageNum, changed, url: page.url() });
    await interruptibleDelay(randomIntInclusive(1, 2), signal);
    await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  }

  log.info('Search fetch complete', { collected: collectedMap.size, maxFetch, stopReason });
  return {
    profiles: [...collectedMap.values()],
    query,
  };
}
