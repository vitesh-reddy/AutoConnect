import { SELECTORS } from '../selectors.js';
import { normalizeLinkedInUrl } from '../../utils/normalizeUrl.js';

/** The current company, from "Current: … at X" in the snippet or "… at X" in the headline. Empty when neither says. */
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

/** Runs inside the page, so it can only use its arguments. Null for a card that is not about somebody to invite. */
function readCard(el, { linkSelectors, snippetSelectors, verifiedSelectors, mutualListSelectors }) {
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

  const nameRowText = nameBlock ? (nameBlock.innerText || '').replace(/\s+/g, ' ').trim() : '';
  const degreeMatch = nameRowText.match(/(?:•|·)\s*(1st|2nd|3rd\+?|3rd)/i);
  const degree = degreeMatch ? degreeMatch[1].replace(/\s+/g, '') : '';

  // Nobody who is already connected or already has an invitation.
  if (/^1st$/i.test(degree)) return null;
  const hasPendingBtn = Array.from(el.querySelectorAll('button, a')).some((node) => {
    const txt = (node.innerText || '').replace(/\s+/g, ' ').trim();
    const aria = node.getAttribute('aria-label') || '';
    return /^pending$/i.test(txt) || /^pending\b/i.test(aria.trim());
  });
  if (hasPendingBtn) return null;

  const isVerified = Boolean(findEl(verifiedSelectors));

  // The photos inside a list are of mutual connections.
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
}

/** `rawCount` counts every card, also those that are left out. */
export async function scrapeCardsOnPage(page) {
  const cards = await findResultCards(page);
  if (!cards) return { rawCount: 0, profiles: [] };

  const rawCount = await cards.count();
  const profiles = [];
  for (let i = 0; i < rawCount; i++) {
    const card = await cards
      .nth(i)
      .evaluate(readCard, {
        linkSelectors: SELECTORS.searchProfileLink,
        snippetSelectors: SELECTORS.searchSnippet,
        verifiedSelectors: SELECTORS.searchVerifiedBadge,
        mutualListSelectors: SELECTORS.searchMutualList,
      })
      .catch(() => null);
    const profileUrl = normalizeLinkedInUrl(card?.href);
    if (!profileUrl) continue;
    const { href: _href, ...person } = card;
    profiles.push({ profileUrl, ...person, company: extractCompanyFromCard(card.headline, card.snippet) });
  }
  return { rawCount, profiles };
}

/** Identifies the results on screen by the first few people linked, whether or not we collect them. */
export async function readResultsFingerprint(page) {
  const cards = await findResultCards(page);
  if (!cards) return '';
  return cards
    .evaluateAll((els, linkSelector) => {
      const hrefs = els.map((el) => el.querySelector(linkSelector)?.getAttribute('href')?.split('?')[0]);
      return hrefs.filter(Boolean).slice(0, 3).join('|');
    }, SELECTORS.searchProfileLink.join(', '))
    .catch(() => '');
}
