import { COMPANY_IDS, GEO_URNS } from './knownFilters.js';

const isOperator = (value) => value === 'AND' || value === 'OR';
const trimmed = (value) => String(value || '').trim();
const quoteTerm = (term) => `"${term.replace(/"/g, '').trim()}"`;
const idList = (ids) => `[${ids.map((id) => `"${id}"`).join(',')}]`;

function knownIds(ids, name) {
  const key = name.toLowerCase();
  return Object.hasOwn(ids, key) ? ids[key] : [];
}

/** Joins the terms from left to right. Mixed AND and OR get brackets, so LinkedIn reads them as the preview shows. */
function combineTerms(fields) {
  const isMixed = fields.slice(0, -1).some(({ joinAfter }) => joinAfter !== fields[0].joinAfter);
  return fields.reduce((text, { value }, i) => {
    if (i === 0) return quoteTerm(value);
    const joined = `${text} ${fields[i - 1].joinAfter} ${quoteTerm(value)}`;
    return isMixed && i < fields.length - 1 ? `(${joined})` : joined;
  }, '');
}

function searchUrl({ keywords, geoUrns, companyIds = [] }) {
  const url = new URL('https://www.linkedin.com/search/results/people/');
  url.searchParams.set('origin', 'FACETED_SEARCH');
  url.searchParams.set('network', '["S","O"]'); // Second and third degree: nobody you are already connected to.
  if (keywords) url.searchParams.set('keywords', keywords);
  if (geoUrns.length > 0) url.searchParams.set('geoUrn', idList(geoUrns));
  if (companyIds.length > 0) url.searchParams.set('currentCompany', idList(companyIds));
  return url.toString();
}

function overallMode(operators, fallback) {
  if (operators.length === 0) return fallback;
  if (operators.every((operator) => operator === operators[0])) return operators[0];
  return 'CUSTOM';
}

/**
 * Turns a search into a LinkedIn People address and the text that shows it. Older callers only pass `mode`, which
 * then stands for both operators. `buildQueryPreview` in client/src/lib/queryPreview.js builds the same text.
 */
export function buildSearchQuery(search = {}) {
  const [company, location, role] = [search.company, search.location, search.role].map(trimmed);
  const legacyMode = search.mode === 'OR' ? 'OR' : 'AND';
  const companyLocationOp = isOperator(search.companyLocationOp) ? search.companyLocationOp : legacyMode;
  const locationRoleOp = isOperator(search.locationRoleOp) ? search.locationRoleOp : legacyMode;

  // Without a location, the first operator stands between company and role.
  const fields = [
    { key: 'company', value: company, joinAfter: companyLocationOp },
    { key: 'location', value: location, joinAfter: locationRoleOp },
    { key: 'role', value: role },
  ].filter(({ value }) => value);
  const operators = fields.slice(0, -1).map(({ joinAfter }) => joinAfter);

  // LinkedIn joins its own filters with AND, so they can only stand in for a search that has no OR.
  const canFilter = operators.every((operator) => operator === 'AND');
  const companyIds = canFilter ? knownIds(COMPANY_IDS, company) : [];
  const geoUrns = canFilter ? knownIds(GEO_URNS, location) : [];
  const isFiltered = { company: companyIds.length > 0, location: geoUrns.length > 0 };
  const asText = fields.filter(({ key }) => !isFiltered[key]);
  const keywords = combineTerms(asText);

  // An unknown company is chosen in LinkedIn's own filter, which starts from the results without its name.
  const unmappedAndCompany = canFilter && !isFiltered.company ? company : '';
  const withoutCompany = asText.filter(({ value }) => quoteTerm(value) !== quoteTerm(company));

  return {
    url: searchUrl({ keywords, geoUrns, companyIds }),
    companyFacetBaseUrl: unmappedAndCompany ? searchUrl({ keywords: combineTerms(withoutCompany), geoUrns }) : null,
    unmappedAndCompany,
    keywords,
    geoUrns,
    companyIds,
    queryPreview: combineTerms(fields),
    mode: overallMode(operators, legacyMode),
    companyLocationOp,
    locationRoleOp,
  };
}
