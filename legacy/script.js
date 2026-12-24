const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

// Resolve runtime files under data/ relative to the script directory so running from another cwd is safe.
const DATA_DIR = path.resolve(__dirname, 'data');
const STATE_PATH = path.join(DATA_DIR, 'state.json');
const LOG_FILE_PATH = path.join(DATA_DIR, 'profiles_log.md');
const ERROR_SCREENSHOT_PATH = path.join(DATA_DIR, 'error_screenshot.png');

const PLACEHOLDER_EMAIL = 'your_email@example.com';
const PLACEHOLDER_PASSWORD = 'your_password';
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

const MODAL_SELECTOR = 'div.artdeco-modal:visible, [role="dialog"]:visible, .send-invite:visible';
const CONNECT_BUTTON_SELECTOR = [
  'a[href*="invite"][aria-label*="connect" i]',
  'a[href*="invite"]:has(svg#connect-small)',
  'button[aria-label^="Invite " i][aria-label$=" to connect" i]',
].join(', ');
const SEND_WITHOUT_NOTE_SELECTOR = [
  'button[aria-label="Send without a note"]:visible',
  'button:has-text("Send without a note"):visible',
].join(', ');
const SEND_BUTTON_STRICT_SELECTOR = [
  'button[aria-label="Send now"]:visible',
  'button[aria-label="Send invitation"]:visible',
  'button[aria-label="Send"]:visible',
].join(', ');
const SEND_BUTTON_MODAL_SELECTOR = [
  SEND_BUTTON_STRICT_SELECTOR,
  'button:text-is("Send"):visible',
].join(', ');

const LIMIT_RE = /\b(weekly invitation limit|invitation limit|reached the [^.\n]{0,40}limit|too many invitations|limit reached)\b/i;
const PENDING_RE = /\b(invitation (is |has been )?pending|already pending|withdraw invitation)\b/i;
const SENT_CONFIRMATION_RE = /\b(invitation sent|your invitation has been sent|invitation is pending)\b/i;

// Keywords to target. A profile qualifies if its headline contains ANY of these (OR).
// If TARGET_COMPANY / TARGET_COMPANY_ID is set and TARGET_KEYWORDS is left blank,
// defaults to [] so all employees at that company qualify.
// Override via .env (comma-separated): TARGET_KEYWORDS="Senior Android Developer, Android Engineer"
const DEFAULT_KEYWORDS = ['Senior Android Developer'];

// Company filtering (optional).
// Set TARGET_COMPANY to company name(s), comma-separated (e.g. "Google"), OR set
// TARGET_COMPANY_ID directly to raw LinkedIn numeric company ID(s) (takes priority).
const TARGET_COMPANY = process.env.TARGET_COMPANY || '';
const TARGET_COMPANY_ID = process.env.TARGET_COMPANY_ID || '';
const TARGET_COMPANIES = parseCsvEnv(TARGET_COMPANY);
const HAS_COMPANY_FILTER = TARGET_COMPANIES.length > 0 || parseCsvEnv(TARGET_COMPANY_ID).length > 0;
const TARGET_KEYWORDS = resolveKeywords(process.env.TARGET_KEYWORDS, HAS_COMPANY_FILTER);

// Verified LinkedIn numeric company IDs (keys lowercased).
// Any company not listed here is resolved live via LinkedIn's "Current companies" filter UI.
const COMPANY_ID_MAP = {
  google: ['1441'],
};

// Geo-region filtering (optional).
// Set TARGET_LOCATION to a city name (e.g. "Bengaluru") in .env, OR set
// TARGET_GEO_URN directly to raw LinkedIn geoUrn ID(s) for full control.
const TARGET_LOCATION = process.env.TARGET_LOCATION || '';
const TARGET_GEO_URN = process.env.TARGET_GEO_URN || '';

// Single source of truth for built-in cities (all geoUrn IDs verified from live LinkedIn URLs).
// A region often spans multiple geoUrn IDs (city + metro area + district).
// To add another city: run a Locations-filtered People search on LinkedIn and copy
// every number inside geoUrn=["...","..."] from the resulting URL.
const GEO_REGIONS = {
  hyderabad: {
    geoUrns: ['102767464', '105556991', '90009650'],
    terms: ['hyderabad'],
  },
  bengaluru: {
    geoUrns: ['100811329', '105214831'],
    terms: ['bengaluru', 'bangalore'],
  },
  chennai: {
    geoUrns: ['106888327'],
    terms: ['chennai'],
  },
};

const GEO_ALIASES = {
  bangalore: 'bengaluru',
};

/**
 * Parses a non-negative integer env var without turning 0 into fallback.
 * @param {string|number|undefined} raw
 * @param {number} fallback
 * @returns {number}
 */
function parseNonNegativeInt(raw, fallback) {
  if (raw === undefined || raw === null) return fallback;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  return Number(trimmed);
}

/**
 * Returns true if email/password are configured and not placeholder values.
 * @param {string|undefined} email
 * @param {string|undefined} password
 * @returns {boolean}
 */
function hasUsableCredentials(email, password) {
  const e = (email || '').trim();
  const p = (password || '').trim();
  return Boolean(e && p && e !== PLACEHOLDER_EMAIL && p !== PLACEHOLDER_PASSWORD);
}

/**
 * Looks up a region entry by name or alias.
 * @param {string} locationName
 * @returns {{geoUrns: string[], terms: string[]}|null}
 */
function lookupGeoRegion(locationName) {
  const rawKey = (locationName || '').trim().toLowerCase();
  if (!rawKey) return null;
  const canonicalKey = GEO_ALIASES[rawKey] || rawKey;
  return GEO_REGIONS[canonicalKey] || null;
}

/**
 * Resolves location-text substrings used to double-check a profile is in-region.
 * @param {string} [targetLocation]
 * @returns {string[]} lowercase substrings, or [] if verification cannot be done.
 */
function resolveLocationTerms(targetLocation = TARGET_LOCATION) {
  const key = (targetLocation || '').trim().toLowerCase();
  if (!key) return [];
  const region = lookupGeoRegion(key);
  return region ? region.terms : [key];
}

/**
 * Resolves the configured location into an array of LinkedIn geoUrn IDs.
 * Priority: explicit TARGET_GEO_URN override > city-name lookup in GEO_REGIONS.
 * @param {string} [targetGeoUrn]
 * @param {string} [targetLocation]
 * @returns {string[]}
 */
function resolveGeoUrns(targetGeoUrn = TARGET_GEO_URN, targetLocation = TARGET_LOCATION) {
  if (targetGeoUrn && targetGeoUrn.trim()) {
    return targetGeoUrn.split(',').map(s => s.trim()).filter(Boolean);
  }
  const key = (targetLocation || '').trim();
  if (key) {
    const region = lookupGeoRegion(key);
    if (region) return region.geoUrns;
    console.log(
      `⚠️ No geoUrn mapping found for location "${key}". ` +
      'Add it to GEO_REGIONS or set TARGET_GEO_URN directly. Running WITHOUT geo filter.'
    );
  }
  return [];
}

/**
 * Splits a comma-separated env var into trimmed non-empty strings.
 * @param {string|undefined} raw
 * @returns {string[]}
 */
function parseCsvEnv(raw) {
  if (!raw) return [];
  return String(raw).split(',').map(s => s.trim()).filter(Boolean);
}

/**
 * Resolves effective keywords. When a company filter is set and TARGET_KEYWORDS is
 * blank/unset, returns [] so all employees at that company qualify.
 * @param {string|undefined} rawKeywords
 * @param {boolean} hasCompanyFilter
 * @returns {string[]}
 */
function resolveKeywords(rawKeywords, hasCompanyFilter) {
  const parsed = parseCsvEnv(rawKeywords);
  if (parsed.length > 0) return parsed;
  return hasCompanyFilter ? [] : DEFAULT_KEYWORDS;
}

/**
 * Resolves configured company IDs and names into known numeric LinkedIn IDs plus any
 * company names that still need dynamic resolution through LinkedIn's filter UI.
 * @param {string} [targetCompanyId]
 * @param {string[]} [targetCompanies]
 * @returns {{resolvedIds: string[], unresolvedNames: string[]}}
 */
function resolveCompanyIds(targetCompanyId = TARGET_COMPANY_ID, targetCompanies = TARGET_COMPANIES) {
  const explicitIds = parseCsvEnv(targetCompanyId);
  if (explicitIds.length > 0) {
    return { resolvedIds: explicitIds, unresolvedNames: [] };
  }
  const resolvedIds = [];
  const unresolvedNames = [];
  for (const name of targetCompanies) {
    const mapped = COMPANY_ID_MAP[name.trim().toLowerCase()];
    if (mapped && mapped.length > 0) {
      for (const id of mapped) {
        if (!resolvedIds.includes(id)) resolvedIds.push(id);
      }
    } else {
      unresolvedNames.push(name.trim());
    }
  }
  return { resolvedIds, unresolvedNames };
}

/**
 * Extracts numeric IDs from a LinkedIn search URL's `currentCompany` query parameter.
 * @param {string} rawUrl
 * @returns {string[]}
 */
function parseCompanyIdsFromUrl(rawUrl) {
  try {
    const param = new URL(rawUrl).searchParams.get('currentCompany');
    if (!param) return [];
    const parsed = JSON.parse(param);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/**
 * Builds the LinkedIn `keywords` query string from zero or more keywords.
 * Single keyword is used as-is; multiple are combined with boolean OR.
 * @param {string[]} keywords
 * @returns {string}
 */
function buildKeywordQuery(keywords) {
  if (!keywords || keywords.length === 0) return '';
  if (keywords.length === 1) return keywords[0];
  return '(' + keywords.map(k => `"${k}"`).join(' OR ') + ')';
}

/**
 * Builds the People search URL for optional keywords, geoUrns, and currentCompany IDs.
 * @param {string} keywordQuery
 * @param {string[]} geoUrns
 * @param {string[]} [companyIds]
 * @returns {string}
 */
function buildSearchUrl(keywordQuery, geoUrns, companyIds = []) {
  const url = new URL('https://www.linkedin.com/search/results/people/');
  if (keywordQuery) {
    url.searchParams.set('keywords', keywordQuery);
  }
  url.searchParams.set('origin', 'FACETED_SEARCH');
  if (geoUrns && geoUrns.length > 0) {
    const jsonArray = '[' + geoUrns.map(id => `"${id}"`).join(',') + ']';
    url.searchParams.set('geoUrn', jsonArray);
  }
  if (companyIds && companyIds.length > 0) {
    const jsonArray = '[' + companyIds.map(id => `"${id}"`).join(',') + ']';
    url.searchParams.set('currentCompany', jsonArray);
  }
  return url.toString();
}

/**
 * Generates the search URL for a specific page number.
 * @param {string} baseUrl
 * @param {number} pageNumber
 * @returns {string}
 */
function getPageUrl(baseUrl, pageNumber) {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('page', pageNumber.toString());
    return url.toString();
  } catch {
    if (baseUrl.includes('page=')) {
      return baseUrl.replace(/page=\d+/, `page=${pageNumber}`);
    }
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}page=${pageNumber}`;
  }
}

/**
 * Strips query/hash and trailing slash from a profile URL so deduplication stays consistent.
 * @param {string} href
 * @returns {string}
 */
function cleanProfileUrl(href) {
  if (!href || href === 'N/A') return 'N/A';
  try {
    const u = new URL(href);
    const normalizedPath = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
    return u.origin + normalizedPath;
  } catch {
    return String(href).trim();
  }
}

/**
 * Case-insensitive word-boundary check for a term (handles non-word chars like "C++", ".NET").
 * @param {string} text
 * @param {string} term
 * @returns {boolean}
 */
function containsTermWordBoundary(text, term) {
  const trimmed = (term || '').trim();
  if (!trimmed) return false;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefix = /^\w/.test(trimmed) ? '\\b' : '';
  const suffix = /\w$/.test(trimmed) ? '\\b' : '';
  return new RegExp(`${prefix}${escaped}${suffix}`, 'i').test(text || '');
}

/**
 * Matches headline text against any target keyword using word-boundary awareness.
 * Keywords starting/ending with non-word characters (e.g. "C++", ".NET") still match cleanly.
 * @param {string} text
 * @param {string[]} keywords
 * @returns {string|undefined} the first matched keyword, or undefined.
 */
function matchesAnyKeyword(text, keywords) {
  return (keywords || []).find(keyword => containsTermWordBoundary(text, keyword));
}

/**
 * Checks whether a profile card appears to show CURRENT employment at any target company.
 * Used as a fallback when LinkedIn's `currentCompany` URL filter could not be applied.
 * Rejects former-employment phrasing ("Ex-Google", "Former Google", "Past: ... at Google").
 * @param {{headline?: string, snippet?: string}} profile
 * @param {string[]} targetCompanies
 * @returns {string|undefined} matched company name, or undefined.
 */
function matchesCurrentCompany({ headline = '', snippet = '' }, targetCompanies) {
  if (!targetCompanies || targetCompanies.length === 0) return undefined;
  const formerMarkerRe = /\b(ex[\s-]+|former(ly)?|prev(ious(ly)?)?|past)\b/i;
  const segments = String(headline).split(/[|•·—–;]+/).map(s => s.trim()).filter(Boolean);
  const snippetTrimmed = String(snippet).trim();
  const currentSnippet = /^Current:/i.test(snippetTrimmed) ? snippetTrimmed : '';

  return targetCompanies.find((company) => {
    if (!company || !company.trim()) return false;
    if (currentSnippet && containsTermWordBoundary(currentSnippet, company)) {
      return true;
    }
    const escaped = company.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const certifiedRe = new RegExp(`\\b(certified|gde|developer expert)\\b.{0,20}\\b${escaped}\\b|\\b${escaped}\\b.{0,20}\\b(certified|gde|developer expert)\\b`, 'i');
    return segments.some((seg) => {
      if (!containsTermWordBoundary(seg, company)) return false;
      if (formerMarkerRe.test(seg)) return false;
      if (certifiedRe.test(seg)) return false;
      return true;
    });
  });
}

/**
 * Checks whether a profile's location text matches any resolved target location term.
 * @param {string} locationText
 * @param {string[]} terms
 * @returns {boolean}
 */
function matchesLocation(locationText, terms) {
  if (!terms || terms.length === 0) return true;
  const lower = (locationText || '').toLowerCase();
  return terms.some(term => lower.includes(term.toLowerCase()));
}

/**
 * Returns true if the URL points to LinkedIn's home feed (with or without trailing slash).
 * @param {string} rawUrl
 * @returns {boolean}
 */
function isFeedUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.hostname.endsWith('linkedin.com') && (u.pathname === '/feed' || u.pathname.startsWith('/feed/'));
  } catch {
    return false;
  }
}

/**
 * Returns true if LinkedIn redirected to login or a security checkpoint.
 * @param {string} rawUrl
 * @returns {boolean}
 */
function isAuthGateUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (
      u.pathname.startsWith('/login') ||
      u.pathname.startsWith('/uas/login') ||
      u.pathname.startsWith('/checkpoint')
    );
  } catch {
    return false;
  }
}

/**
 * Sanitizes a value for a Markdown table cell (strips newlines/tabs, escapes pipes).
 * @param {unknown} value
 * @returns {string}
 */
function sanitizeMarkdownCell(value) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');
}

/**
 * Sanitizes a URL for a Markdown inline link so parentheses/spaces cannot break syntax.
 * @param {string} url
 * @returns {string}
 */
function sanitizeMarkdownUrl(url) {
  return String(url ?? '')
    .replace(/[\r\n\t\s]+/g, '')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}

/**
 * Formats a single profile record as a Markdown table row.
 * @param {object} profile
 * @returns {string}
 */
function formatMarkdownRow(profile) {
  const nameEscaped = sanitizeMarkdownCell(profile.name || 'N/A');
  const headlineEscaped = sanitizeMarkdownCell(profile.headline);
  const locationEscaped = sanitizeMarkdownCell(profile.location || 'N/A');
  const cleanedUrl = cleanProfileUrl(profile.profileUrl);
  const profileCell = cleanedUrl && cleanedUrl !== 'N/A'
    ? `[Profile](${sanitizeMarkdownUrl(cleanedUrl)})`
    : 'N/A';
  const statusEscaped = sanitizeMarkdownCell(profile.status || 'SKIPPED');
  const timestampEscaped = sanitizeMarkdownCell(profile.timestamp || new Date().toISOString());
  return `| ${nameEscaped} | ${headlineEscaped} | ${locationEscaped} | ${profileCell} | ${statusEscaped} | ${timestampEscaped} |`;
}

/**
 * Returns true for statuses that should remain eligible in future runs.
 * @param {string} status
 * @returns {boolean}
 */
function isRetryableStatus(status) {
  return /^TEST_MATCH/i.test(status || '') || /^(Limit Reached|Session Expired)$/i.test(status || '');
}

/**
 * Parses profiles_log.md into normalized processed URLs and live-send timestamps.
 * Tolerates previously merged (`Z || `) or split multiline rows.
 * Excludes dry-run (`TEST_MATCH`), `Limit Reached`, and `Session Expired` rows from `sentUrls`.
 * @param {string} content
 * @returns {{sentUrls: Set<string>, liveTimestamps: number[]}}
 */
function parseLogEntries(content) {
  const sentUrls = new Set();
  const liveTimestamps = [];
  if (!content) return { sentUrls, liveTimestamps };

  // Repair accidental missing newlines between adjacent table rows when reading.
  const normalized = content
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s*\|\s*\|\s+/g, '$1 |\n| ');

  const rawLines = normalized.split('\n');
  const rows = [];
  let pendingRow = '';

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (pendingRow) {
      pendingRow += ' ' + trimmed;
      if (trimmed.endsWith('|')) {
        rows.push(pendingRow);
        pendingRow = '';
      }
      continue;
    }

    if (!trimmed.startsWith('|')) continue;
    if (/^\|\s*Name\s*\|/i.test(trimmed)) continue;
    if (/^\|\s*---/.test(trimmed)) continue;

    if (trimmed.endsWith('|')) {
      rows.push(trimmed);
    } else {
      pendingRow = trimmed;
    }
  }
  if (pendingRow) rows.push(pendingRow);

  for (const row of rows) {
    const cols = row.split(/(?<!\\)\|/).slice(1, -1).map(c => c.trim());
    const status = cols.length >= 6 ? cols[4] : '';
    const timestampStr = cols.length >= 6 ? cols[5] : '';
    const profileCell = cols.length >= 6 ? cols[3] : row;

    const isRetryable = isRetryableStatus(status);
    if (!isRetryable) {
      const matches = profileCell.matchAll(/\[Profile\]\((https:\/\/[^\s)]+)\)/g);
      for (const match of matches) {
        const cleaned = cleanProfileUrl(match[1]);
        if (cleaned && cleaned !== 'N/A') sentUrls.add(cleaned);
      }
    }

    if (/^Live Request Sent$/i.test(status) && timestampStr) {
      const ts = Date.parse(timestampStr);
      if (Number.isFinite(ts)) liveTimestamps.push(ts);
    }
  }

  return { sentUrls, liveTimestamps };
}

/**
 * Counts live connection requests within the rolling 24h and 7d windows.
 * @param {number[]} liveTimestamps
 * @param {number} [nowMs]
 * @returns {{last24h: number, last7d: number}}
 */
function countRecentLiveSends(liveTimestamps, nowMs = Date.now()) {
  let last24h = 0;
  let last7d = 0;
  for (const ts of liveTimestamps) {
    const age = nowMs - ts;
    if (age < 0) continue;
    if (age < DAY_MS) last24h++;
    if (age < WEEK_MS) last7d++;
  }
  return { last24h, last7d };
}

/**
 * Loads processed profile URLs and live-send timestamps from the log file.
 * @param {string} [logFilePath]
 * @returns {{sentUrls: Set<string>, liveTimestamps: number[]}}
 */
function loadLogState(logFilePath = LOG_FILE_PATH) {
  if (!fs.existsSync(logFilePath)) {
    return { sentUrls: new Set(), liveTimestamps: [] };
  }
  try {
    const content = fs.readFileSync(logFilePath, 'utf8');
    return parseLogEntries(content);
  } catch (err) {
    console.error(`Failed to parse ${logFilePath}:`, err);
    return { sentUrls: new Set(), liveTimestamps: [] };
  }
}

/**
 * Ensures the Markdown log file exists with table headers and ends with a newline.
 * @param {string} logFilePath
 */
function ensureLogFileReady(logFilePath) {
  fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
  if (!fs.existsSync(logFilePath) || fs.statSync(logFilePath).size === 0) {
    const header = [
      '# LinkedIn Automation Log',
      '',
      '| Name | Headline | Location | Profile Link | Action Status | Timestamp |',
      '| --- | --- | --- | --- | --- | --- |',
      '',
    ].join('\n');
    fs.writeFileSync(logFilePath, header, 'utf8');
    return;
  }

  const stat = fs.statSync(logFilePath);
  const fd = fs.openSync(logFilePath, 'r');
  try {
    const buf = Buffer.alloc(1);
    fs.readSync(fd, buf, 0, 1, stat.size - 1);
    if (buf[0] !== 0x0a) {
      fs.appendFileSync(logFilePath, '\n', 'utf8');
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Immediately appends a single profile record to profiles_log.md.
 * Writing per-profile prevents lost records if the script is interrupted mid-run.
 * @param {object} profile
 * @param {string} [logFilePath]
 */
function appendProfileToMarkdown(profile, logFilePath = LOG_FILE_PATH) {
  ensureLogFileReady(logFilePath);
  fs.appendFileSync(logFilePath, formatMarkdownRow(profile) + '\n', 'utf8');
}

/**
 * Validates that state.json is readable JSON containing cookies or origins.
 * @param {string} statePath
 * @returns {string|null}
 */
function loadValidStorageStatePath(statePath) {
  if (!fs.existsSync(statePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (parsed && (Array.isArray(parsed.cookies) || Array.isArray(parsed.origins))) {
      return statePath;
    }
    console.log(`⚠️ ${path.basename(statePath)} is missing cookies/origins. Ignoring saved session.`);
    return null;
  } catch (err) {
    console.log(`⚠️ ${path.basename(statePath)} is corrupted (${err.message}). Ignoring saved session.`);
    return null;
  }
}

/**
 * Decides what to do on the invite page, given the observed button/page state.
 * Pure function (no I/O) so it can be unit-tested without a browser.
 *
 * @param {object} s
 * @param {boolean} s.enabledSendWithoutNote
 * @param {boolean} s.enabledSend
 * @param {boolean} s.disabledSendPresent
 * @param {string}  s.bodyText
 * @returns {{decision: 'send_without_note'|'send'|'skip'|'stop', status?: string}}
 */
function classifyInviteState({ enabledSendWithoutNote, enabledSend, disabledSendPresent, bodyText }) {
  const text = bodyText || '';
  if (enabledSendWithoutNote) return { decision: 'send_without_note' };
  if (enabledSend) return { decision: 'send' };
  if (LIMIT_RE.test(text)) {
    return { decision: 'stop', status: 'Limit Reached' };
  }
  if (PENDING_RE.test(text)) {
    return { decision: 'skip', status: 'Already Pending' };
  }
  if (disabledSendPresent) {
    return { decision: 'skip', status: 'Send Disabled (Verification Required)' };
  }
  return { decision: 'skip', status: 'Send Button Not Found' };
}

/**
 * Checks whether the current page has an active authenticated LinkedIn session.
 * @param {import('playwright').Page} page
 * @returns {Promise<boolean>}
 */
async function hasActiveSession(page) {
  if (isFeedUrl(page.url())) return true;
  return page.locator('#global-nav').isVisible().catch(() => false);
}

/**
 * Ensures the browser context is authenticated and saves state.json only after verifying login.
 * Falls back to manual login in the visible browser if credentials are not configured.
 * @param {import('playwright').Page} page
 * @param {import('playwright').BrowserContext} context
 * @param {{validStatePath: string|null, email: string|undefined, password: string|undefined, statePath: string}} opts
 */
async function ensureLoggedIn(page, context, { validStatePath, email, password, statePath }) {
  if (validStatePath) {
    console.log('Checking if loaded session is active...');
    await page.goto('https://www.linkedin.com/feed', { waitUntil: 'load', timeout: 60000 });
    if (await hasActiveSession(page)) {
      console.log('Session is active! Skipping login sequence.');
      return;
    }
    console.log('Session has expired or is invalid. Re-authenticating...');
  }

  console.log('Navigating to LinkedIn Login...');
  await page.goto('https://www.linkedin.com/login', { waitUntil: 'load', timeout: 60000 });

  if (!hasUsableCredentials(email, password)) {
    console.log('\n🔑 No valid LINKEDIN_EMAIL / LINKEDIN_PASSWORD configured in .env.');
    console.log('Please log in manually in the open browser window (up to 5 minutes)...\n');
    await page.waitForFunction(() => {
      const p = window.location.pathname;
      return p === '/feed' || p.startsWith('/feed/') || !!document.querySelector('#global-nav');
    }, { timeout: 300000 });
  } else {
    const usernameSelector = '#username:visible, input[type="email"]:visible, input[autocomplete*="username"]:visible';
    const passwordSelector = '#password:visible, input[type="password"]:visible, input[autocomplete*="password"]:visible';
    const submitButtonSelector = 'button[type="submit"]:visible, button:has-text("Sign in"):not(:has-text("with")):visible';

    console.log('Filling login credentials...');
    await page.locator(usernameSelector).first().fill(email.trim());
    await page.locator(passwordSelector).first().fill(password);
    await page.locator(submitButtonSelector).first().click();

    console.log('Waiting for login session to settle or checkpoint to load...');
    try {
      await page.waitForFunction(() => {
        const p = window.location.pathname;
        return (
          p === '/feed' ||
          p.startsWith('/feed/') ||
          p.startsWith('/search') ||
          p.startsWith('/checkpoint') ||
          !!document.querySelector('#global-nav')
        );
      }, { timeout: 30000 });
    } catch {
      // Verified immediately below; we deliberately do not save state.json on failure.
    }

    if (page.url().includes('/checkpoint')) {
      console.log('\n⚠️ SECURITY CHECKPOINT / CAPTCHA DETECTED!');
      console.log('Please complete verification (CAPTCHA / 2FA) in the open browser window.');
      console.log('Waiting up to 5 minutes for redirect to the home feed...\n');
      await page.waitForFunction(() => {
        const p = window.location.pathname;
        return p === '/feed' || p.startsWith('/feed/') || !!document.querySelector('#global-nav');
      }, { timeout: 300000 });
      console.log('Checkpoint cleared!');
    }
  }

  if (!(await hasActiveSession(page))) {
    throw new Error('Login failed or timed out. Refusing to overwrite state.json with an unauthenticated session.');
  }

  console.log(`Saving verified session state to ${path.relative(__dirname, statePath) || path.basename(statePath)}...`);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  await context.storageState({ path: statePath });
}

/**
 * Extracts structured profile data from a search result card using structure-based selectors.
 * @param {import('playwright').Locator} profileLocator
 * @returns {Promise<{name: string, headline: string, location: string, profileUrl: string}|{error: string}>}
 */
async function scrapeProfileCard(profileLocator) {
  const raw = await profileLocator.evaluate((el) => {
    try {
      // Scope to `p a[href*="/in/"]` so we skip the card-wide wrapper link.
      const nameLink = el.querySelector('p a[href*="/in/"]');
      if (!nameLink) return { error: 'No profile name link found (p a[href*="/in/"])' };

      const name = nameLink.textContent.replace(/\s+/g, ' ').trim();
      const profileUrl = nameLink.href;

      const column = nameLink.closest('p') ? nameLink.closest('p').parentElement : el;
      const rows = column ? Array.from(column.querySelectorAll(':scope > div > p')) : [];
      const headline = rows[0] ? rows[0].innerText.replace(/\s+/g, ' ').trim() : '';
      const location = rows[1] ? rows[1].innerText.replace(/\s+/g, ' ').trim() : '';

      // Grab the "Current: ..." / "Past: ..." / "Summary: ..." snippet line if present.
      let snippet = '';
      const snippetEl = el.querySelector('[componentkey^="SearchResultssnippet_"] p');
      if (snippetEl) {
        snippet = snippetEl.innerText.replace(/\s+/g, ' ').trim();
      } else {
        for (const p of el.querySelectorAll('p')) {
          const t = p.innerText.replace(/\s+/g, ' ').trim();
          if (/^(Current|Past|Summary):/i.test(t)) {
            snippet = t;
            break;
          }
        }
      }

      return { name, headline, location, snippet, profileUrl };
    } catch (err) {
      return { error: err.message };
    }
  }).catch((err) => ({ error: err.message }));

  if (!raw || raw.error || !raw.name) {
    return { error: raw ? raw.error || 'Missing profile name' : 'Profile card returned null' };
  }

  return {
    name: raw.name,
    headline: raw.headline || '',
    location: raw.location || '',
    snippet: raw.snippet || '',
    profileUrl: cleanProfileUrl(raw.profileUrl),
  };
}

/**
 * Waits briefly after clicking Send to confirm the invite succeeded or hit a limit.
 * @param {import('playwright').Page} invitePage
 * @param {import('playwright').Locator|null} dialogLocator
 * @param {import('playwright').Locator} clickedButton
 * @returns {Promise<{status: string, sent: boolean, stop: boolean, stopReason?: string}>}
 */
async function verifyInviteOutcome(invitePage, dialogLocator, clickedButton) {
  const deadline = Date.now() + 5000;
  let uiDismissed = false;

  while (Date.now() < deadline) {
    if (invitePage.isClosed()) {
      return { status: 'Send Unconfirmed', sent: false, stop: false };
    }

    const pageText = await invitePage.locator('body').innerText().catch(() => '');
    if (LIMIT_RE.test(pageText)) {
      return { status: 'Limit Reached', sent: false, stop: true, stopReason: 'Limit Reached' };
    }

    if (dialogLocator) {
      const stillVisible = await dialogLocator.isVisible().catch(() => false);
      if (!stillVisible) {
        uiDismissed = true;
        break;
      }
    } else {
      if (SENT_CONFIRMATION_RE.test(pageText)) {
        return { status: 'Live Request Sent', sent: true, stop: false };
      }
      const btnStillVisible = await clickedButton.isVisible().catch(() => false);
      if (!btnStillVisible) {
        uiDismissed = true;
        break;
      }
    }

    await invitePage.waitForTimeout(400);
  }

  if (uiDismissed) {
    // One final check for a limit toast that rendered right as the modal closed.
    const finalText = await invitePage.locator('body').innerText().catch(() => '');
    if (LIMIT_RE.test(finalText)) {
      return { status: 'Limit Reached', sent: false, stop: true, stopReason: 'Limit Reached' };
    }
    return { status: 'Live Request Sent', sent: true, stop: false };
  }

  const finalText = await invitePage.locator('body').innerText().catch(() => '');
  if (SENT_CONFIRMATION_RE.test(finalText)) {
    return { status: 'Live Request Sent', sent: true, stop: false };
  }
  return { status: 'Send Unconfirmed', sent: false, stop: false };
}

/**
 * Checks whether a locator exists and is currently enabled without stalling on absent elements.
 * @param {import('playwright').Locator} locator
 * @returns {Promise<{present: boolean, enabled: boolean}>}
 */
async function probeButton(locator) {
  const count = await locator.count().catch(() => 0);
  if (count === 0) return { present: false, enabled: false };
  const enabled = await locator.isEnabled({ timeout: 2000 }).catch(() => false);
  return { present: true, enabled };
}

/**
 * Opens an invite URL in a new tab, sends without a note if allowed, and verifies the result.
 * @param {import('playwright').BrowserContext} context
 * @param {string} fullInviteUrl
 * @param {string} cleanName
 * @returns {Promise<{status: string, sent: boolean, stop: boolean, stopReason?: string}>}
 */
async function processInvite(context, fullInviteUrl, cleanName) {
  const invitePage = await context.newPage();
  try {
    console.log(`Opening invite tab: ${fullInviteUrl}`);
    await invitePage.goto(fullInviteUrl, { waitUntil: 'load', timeout: 20000 });

    if (isAuthGateUrl(invitePage.url())) {
      return {
        status: 'Session Expired',
        sent: false,
        stop: true,
        stopReason: 'Session expired or security checkpoint triggered during invite flow',
      };
    }

    let dialogLocator = invitePage.locator(MODAL_SELECTOR).first();
    let dialogVisible = false;
    try {
      await dialogLocator.waitFor({ state: 'visible', timeout: 5000 });
      dialogVisible = true;
      console.log('Invitation dialog appeared.');
    } catch {
      dialogLocator = null;
      console.log('No invitation dialog found. Checking strict page-level invite buttons...');
    }

    const scope = dialogLocator || invitePage;
    const sendWithoutNoteLocator = scope.locator(SEND_WITHOUT_NOTE_SELECTOR).first();
    const sendLocator = scope
      .locator(dialogVisible ? SEND_BUTTON_MODAL_SELECTOR : SEND_BUTTON_STRICT_SELECTOR)
      .first();

    const swn = await probeButton(sendWithoutNoteLocator);
    // Avoid waiting on the fallback button when "Send without a note" is already enabled.
    const snd = swn.enabled ? { present: false, enabled: false } : await probeButton(sendLocator);
    const bodyText = await scope
      .innerText()
      .catch(() => invitePage.locator('body').innerText().catch(() => ''));

    const outcome = classifyInviteState({
      enabledSendWithoutNote: swn.enabled,
      enabledSend: snd.enabled,
      disabledSendPresent: swn.present || snd.present,
      bodyText,
    });

    if (outcome.decision === 'send_without_note') {
      console.log('"Send without a note" button enabled. Clicking...');
      await sendWithoutNoteLocator.click({ timeout: 8000 });
      const result = await verifyInviteOutcome(invitePage, dialogLocator, sendWithoutNoteLocator);
      console.log(result.sent
        ? `✅ Connection request confirmed for ${cleanName}.`
        : `⚠️ Post-click status for ${cleanName}: ${result.status}`);
      return result;
    }

    if (outcome.decision === 'send') {
      console.log('"Send" button enabled. Clicking...');
      await sendLocator.click({ timeout: 8000 });
      const result = await verifyInviteOutcome(invitePage, dialogLocator, sendLocator);
      console.log(result.sent
        ? `✅ Connection request confirmed for ${cleanName}.`
        : `⚠️ Post-click status for ${cleanName}: ${result.status}`);
      return result;
    }

    const snippet = bodyText.substring(0, 200).replace(/\s+/g, ' ').trim();
    console.log(`⏭️ Skipping ${cleanName}: ${outcome.status}.${snippet ? ` Text: "${snippet}"` : ''}`);
    return {
      status: outcome.status,
      sent: false,
      stop: outcome.decision === 'stop',
      stopReason: outcome.decision === 'stop' ? outcome.status : undefined,
    };
  } catch (inviteErr) {
    console.log(`⚠️ Error during invite for ${cleanName} (skipping): ${inviteErr.message.split('\n')[0]}`);
    return { status: 'Invite Error', sent: false, stop: false };
  } finally {
    await invitePage.close().catch(() => {});
  }
}

/**
 * Sleeps for a random duration in [minMs, maxMs] inclusive.
 * @param {import('playwright').Page} page
 * @param {number} minMs
 * @param {number} maxMs
 */
async function randomDelay(page, minMs, maxMs) {
  const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  await page.waitForTimeout(ms);
}

/**
 * Applies LinkedIn's "Current companies" facet dropdown dynamically so arbitrary company
 * names resolve to real `currentCompany` IDs without hardcoding a large lookup table.
 * @param {import('playwright').Page} page
 * @param {string} baseUrl
 * @param {string[]} companyNames
 * @returns {Promise<{applied: boolean, companyIds: string[], url: string}>}
 */
async function applyCurrentCompaniesFilter(page, baseUrl, companyNames) {
  try {
    console.log(`🏢 Resolving company filter on LinkedIn UI for: ${companyNames.join(', ')}...`);
    await page.goto(baseUrl, { waitUntil: 'load', timeout: 60000 });
    await page.waitForTimeout(2000);

    const filterBtn = page
      .locator('button:has-text("Current companies"):visible, button[aria-label*="Current companies" i]:visible, button:has-text("Current company"):visible')
      .first();
    await filterBtn.waitFor({ state: 'visible', timeout: 10000 });
    await filterBtn.click();

    const input = page
      .locator('input[placeholder*="company" i]:visible, input[aria-label*="company" i]:visible')
      .first();
    await input.waitFor({ state: 'visible', timeout: 5000 });

    let selectedCount = 0;
    for (const companyName of companyNames) {
      await input.fill('');
      await input.fill(companyName);
      await page.waitForTimeout(1500);

      const options = page.locator('[role="listbox"] [role="option"]:visible, [role="option"]:visible');
      const count = await options.count().catch(() => 0);
      let chosen = null;
      const targetLower = companyName.trim().toLowerCase();

      for (let i = 0; i < count; i++) {
        const opt = options.nth(i);
        const text = (await opt.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        const lower = text.toLowerCase();
        if (lower === targetLower) {
          chosen = opt;
          break;
        }
        if (!chosen && lower.startsWith(targetLower)) {
          chosen = opt;
        }
      }

      if (!chosen) {
        console.log(`⚠️ No exact/prefix suggestion found in "Current companies" for "${companyName}".`);
        continue;
      }
      await chosen.click();
      selectedCount++;
      await page.waitForTimeout(500);
    }

    if (selectedCount === 0) {
      await page.keyboard.press('Escape').catch(() => {});
      return { applied: false, companyIds: [], url: baseUrl };
    }

    const showResultsBtn = page
      .locator('button:has-text("Show results"):visible, button[aria-label*="Apply current filter" i]:visible')
      .first();
    await showResultsBtn.click({ timeout: 5000 });
    await page.waitForFunction(() => window.location.search.includes('currentCompany='), { timeout: 15000 });

    const updatedUrl = page.url();
    const companyIds = parseCompanyIdsFromUrl(updatedUrl);
    if (companyIds.length === 0) {
      return { applied: false, companyIds: [], url: baseUrl };
    }
    console.log(`💡 Resolved ${companyNames.join(', ')} -> currentCompany=[${companyIds.join(', ')}].`);
    console.log(`   Tip: set TARGET_COMPANY_ID=${companyIds.join(',')} in .env to skip UI lookup on future runs.`);
    return { applied: true, companyIds, url: updatedUrl };
  } catch (err) {
    console.log(`⚠️ Could not apply "Current companies" dropdown automatically (${err.message.split('\n')[0]}). Falling back to client-side verification.`);
    await page.keyboard.press('Escape').catch(() => {});
    return { applied: false, companyIds: [], url: baseUrl };
  }
}

// Compute default search configuration from .env.
const RESOLVED_GEO_URNS = resolveGeoUrns();
const LOCATION_TERMS = resolveLocationTerms();
const COMPANY_FILTER = resolveCompanyIds();
const LINKEDIN_SEARCH_URL = buildSearchUrl(
  buildKeywordQuery(TARGET_KEYWORDS),
  RESOLVED_GEO_URNS,
  COMPANY_FILTER.resolvedIds
);

/**
 * Automates sending connection requests or dry-run logging on a LinkedIn People search.
 * @param {object} [options]
 */
async function automateLinkedInConnections({
  searchUrl = LINKEDIN_SEARCH_URL,
  maxActions = 10,
  maxPages = 20,
  maxEmptyPages = 3,
  dailyLimit = 20,
  weeklyLimit = 80,
  testMode = true,
  keywords = TARGET_KEYWORDS,
  locationTerms = LOCATION_TERMS,
  targetCompanies = TARGET_COMPANIES,
  unresolvedCompanies = COMPANY_FILTER.unresolvedNames,
  logFilePath = LOG_FILE_PATH,
  statePath = STATE_PATH,
  screenshotPath = ERROR_SCREENSHOT_PATH,
} = {}) {
  const { sentUrls: sentProfiles, liveTimestamps } = loadLogState(logFilePath);
  const recent = countRecentLiveSends(liveTimestamps);
  console.log(`Loaded ${sentProfiles.size} already processed profiles from ${path.relative(__dirname, logFilePath) || path.basename(logFilePath)}.`);
  console.log(`Rolling live sends: ${recent.last24h}/${dailyLimit} (24h) | ${recent.last7d}/${weeklyLimit} (7d).`);

  let effectiveMaxActions = maxActions;
  if (!testMode) {
    const remainingDaily = Math.max(0, dailyLimit - recent.last24h);
    const remainingWeekly = Math.max(0, weeklyLimit - recent.last7d);
    effectiveMaxActions = Math.min(maxActions, remainingDaily, remainingWeekly);
    if (effectiveMaxActions === 0) {
      const reason = remainingDaily === 0
        ? `Daily limit reached (${recent.last24h}/${dailyLimit} in last 24h)`
        : remainingWeekly === 0
          ? `Weekly limit reached (${recent.last7d}/${weeklyLimit} in last 7d)`
          : 'MAX_ACTIONS is 0';
      console.log(`🛑 ${reason}. Exiting without opening browser.`);
      return { actionsTaken: 0, testMode, stoppedEarly: true, stopReason: reason, completedAt: new Date().toISOString() };
    }
    if (effectiveMaxActions < maxActions) {
      console.log(`ℹ️ Clamping maxActions from ${maxActions} to ${effectiveMaxActions} due to rolling caps.`);
    }
  } else if (effectiveMaxActions === 0) {
    console.log('ℹ️ MAX_ACTIONS is 0. Nothing to do.');
    return { actionsTaken: 0, testMode, stoppedEarly: true, stopReason: 'MAX_ACTIONS is 0', completedAt: new Date().toISOString() };
  }

  let stopRequested = false;
  const onSignal = (signal) => {
    console.log(`\nReceived ${signal}. Stopping cleanly after the current step...`);
    stopRequested = true;
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  // Launching headed with Chromium's native User-Agent avoids UA/Client Hints mismatch.
  const browser = await chromium.launch({ headless: false });
  const contextOptions = {
    viewport: { width: 1280, height: 800 },
  };

  const validStatePath = loadValidStorageStatePath(statePath);
  if (validStatePath) {
    console.log('Found valid saved login session. Loading state...');
    contextOptions.storageState = validStatePath;
  }

  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();

  let actionsTaken = 0;
  let stoppedEarly = false;
  let stopReason = '';

  try {
    console.log(`\n⚙️ INITIALIZING | Mode: ${testMode ? 'DRY RUN (TEST_MODE=true)' : 'LIVE (Sending Requests)'}`);
    console.log(
      keywords.length > 0
        ? `🔎 Target keywords (match ANY): ${keywords.map(k => `"${k}"`).join(', ')}`
        : '🔎 Target keywords: none (matching all roles)'
    );
    if (RESOLVED_GEO_URNS.length > 0) {
      const locLabel = TARGET_LOCATION ? `${TARGET_LOCATION} ` : '';
      console.log(`📍 Geo filter: ${locLabel}(geoUrn: [${RESOLVED_GEO_URNS.join(', ')}])`);
      if (locationTerms.length === 0) {
        console.log('⚠️ TARGET_GEO_URN is set without TARGET_LOCATION — client-side location double-check is disabled.');
      }
    } else {
      console.log('📍 Geo filter: none (searching all locations)');
    }
    const existingCompanyIds = parseCompanyIdsFromUrl(searchUrl);
    if (targetCompanies.length > 0 || existingCompanyIds.length > 0) {
      console.log(
        `🏢 Company filter: ${targetCompanies.length > 0 ? targetCompanies.join(', ') : '(by ID)'}` +
        (existingCompanyIds.length > 0 ? ` (currentCompany: [${existingCompanyIds.join(', ')}])` : ' (will resolve on LinkedIn UI)')
      );
    } else {
      console.log('🏢 Company filter: none');
    }
    console.log(`📏 Limits: maxActions=${effectiveMaxActions}, maxPages=${maxPages}, maxEmptyPages=${maxEmptyPages}`);

    await ensureLoggedIn(page, context, {
      validStatePath,
      email: process.env.LINKEDIN_EMAIL,
      password: process.env.LINKEDIN_PASSWORD,
      statePath,
    });

    // If company names aren't in COMPANY_ID_MAP / TARGET_COMPANY_ID, try LinkedIn's dropdown filter.
    let activeSearchUrl = searchUrl;
    let companyFilterInUrl = existingCompanyIds.length > 0;
    if (unresolvedCompanies.length > 0) {
      const resolved = await applyCurrentCompaniesFilter(page, activeSearchUrl, unresolvedCompanies);
      if (resolved.applied) {
        const mergedIds = [...new Set([...existingCompanyIds, ...resolved.companyIds])];
        activeSearchUrl = buildSearchUrl(buildKeywordQuery(keywords), RESOLVED_GEO_URNS, mergedIds);
        companyFilterInUrl = true;
      } else if (keywords.length === 0) {
        // Without currentCompany OR keywords, LinkedIn returns an unfiltered People search.
        activeSearchUrl = buildSearchUrl(buildKeywordQuery(targetCompanies), RESOLVED_GEO_URNS, existingCompanyIds);
        console.log(`ℹ️ Added company name(s) as search keywords for fallback: ${activeSearchUrl}`);
      }
    }
    const requireClientCompanyCheck = targetCompanies.length > 0 && !companyFilterInUrl;

    let currentPage = 1;
    try {
      const pageParam = new URL(activeSearchUrl).searchParams.get('page');
      if (pageParam) currentPage = parseInt(pageParam, 10) || 1;
    } catch {
      const match = activeSearchUrl.match(/[?&]page=(\d+)/);
      if (match) currentPage = parseInt(match[1], 10) || 1;
    }

    let pagesVisited = 0;
    let consecutiveEmptyMatchPages = 0;

    while (actionsTaken < effectiveMaxActions && pagesVisited < maxPages && !stopRequested) {
      const pageUrl = getPageUrl(activeSearchUrl, currentPage);
      console.log(`\n=============================================`);
      console.log(`PAGE ${currentPage} (${pagesVisited + 1}/${maxPages}) | Progress: ${actionsTaken}/${effectiveMaxActions}`);
      console.log(`Navigating to: ${pageUrl}`);
      console.log(`=============================================`);

      await page.goto(pageUrl, { waitUntil: 'load', timeout: 60000 });
      pagesVisited++;

      if (isAuthGateUrl(page.url())) {
        stoppedEarly = true;
        stopReason = 'Session expired or security checkpoint triggered on search page';
        console.log(`🛑 ${stopReason}. Stopping.`);
        break;
      }

      const resultSelector = '[role="listitem"]';
      try {
        await page.waitForSelector(resultSelector, { state: 'attached', timeout: 30000 });
        await page.waitForSelector('p a[href*="/in/"]', { state: 'attached', timeout: 5000 }).catch(() => {});
        await randomDelay(page, 1500, 3000);
      } catch {
        console.log(`⚠️ Search results container not found on Page ${currentPage}. Stopping pagination.`);
        break;
      }

      const profilesCount = await page.locator(resultSelector).count();
      console.log(`Found ${profilesCount} potential profiles on Page ${currentPage}.\n`);

      if (profilesCount === 0) {
        console.log(`No profile cards found on Page ${currentPage}. Stopping pagination.`);
        break;
      }

      let matchesOnPage = 0;

      for (let i = 0; i < profilesCount; i++) {
        if (stopRequested) break;
        if (actionsTaken >= effectiveMaxActions) {
          console.log(`Reached max action cap of ${effectiveMaxActions}. Stopping.`);
          break;
        }

        const profileLocator = page.locator(resultSelector).nth(i);
        const details = await scrapeProfileCard(profileLocator);

        if (details.error) {
          console.log(`⚠️ Could not extract details for card ${i + 1}: ${details.error}`);
          continue;
        }

        const { name: cleanName, headline: subtitleText, location, snippet, profileUrl } = details;

        if (profileUrl !== 'N/A' && sentProfiles.has(profileUrl)) {
          console.log(`⏭️ Skipping (Already Processed): "${cleanName}" | URL: ${profileUrl}`);
          continue;
        }

        console.log(`Inspecting: "${cleanName}" | Headline: "${subtitleText}" | Location: "${location}"`);

        const matchedKeyword = keywords.length === 0 ? '(any role)' : matchesAnyKeyword(subtitleText, keywords);
        if (!matchedKeyword) continue;

        if (!matchesLocation(location, locationTerms)) {
          console.log(`⏭️ Skipping (out-of-region "${location}"): "${cleanName}"`);
          continue;
        }

        if (requireClientCompanyCheck) {
          const matchedCompany = matchesCurrentCompany({ headline: subtitleText, snippet }, targetCompanies);
          if (!matchedCompany) {
            console.log(`⏭️ Skipping (not verified at ${targetCompanies.join('/')}): "${cleanName}"`);
            continue;
          }
        }

        matchesOnPage++;
        let actionStatus = 'SKIPPED';
        let shouldStop = false;
        let attemptedInvite = false;

        if (testMode) {
          console.log(`🧪 [TEST MATCH] "${cleanName}" (keyword: "${matchedKeyword}")`);
          console.log(`   ├─ Role: ${subtitleText}`);
          console.log(`   └─ Location: ${location}`);
          actionStatus = 'TEST_MATCH (Dry Run)';
          actionsTaken++;
        } else {
          const connectLocator = profileLocator.locator(CONNECT_BUTTON_SELECTOR).first();
          const connectExists = await connectLocator.count().then(c => c > 0).catch(() => false);

          if (!connectExists) {
            console.log(`ℹ️ "Connect" button not accessible for ${cleanName}.`);
            actionStatus = 'Connect Button Not Accessible';
          } else {
            const inviteHref = await connectLocator.evaluate(el => el.getAttribute('href')).catch(() => null);
            if (!inviteHref) {
              console.log(`⚠️ Could not extract invite URL for ${cleanName}.`);
              actionStatus = 'Invite URL Not Found';
            } else {
              attemptedInvite = true;
              const fullInviteUrl = new URL(inviteHref, 'https://www.linkedin.com').href;
              const inviteResult = await processInvite(context, fullInviteUrl, cleanName);
              actionStatus = inviteResult.status;
              if (inviteResult.sent) {
                actionsTaken++;
                console.log(`Total confirmed live requests this run: ${actionsTaken}/${effectiveMaxActions}`);
              }
              if (inviteResult.stop) {
                shouldStop = true;
                stoppedEarly = true;
                stopReason = inviteResult.stopReason || inviteResult.status;
              }
            }
          }
        }

        // Persist immediately so a crash or Ctrl+C never loses processed records.
        const entry = {
          name: cleanName,
          headline: subtitleText,
          location: location || 'N/A',
          profileUrl: profileUrl || 'N/A',
          status: actionStatus,
          timestamp: new Date().toISOString(),
        };
        appendProfileToMarkdown(entry, logFilePath);

        // Track in-memory so pagination shifts cannot process the same profile twice in one run.
        if (profileUrl !== 'N/A' && !isRetryableStatus(actionStatus)) {
          sentProfiles.add(profileUrl);
        }

        if (shouldStop) {
          console.log(`🛑 Stopping run: ${stopReason}`);
          break;
        }

        if (!testMode && attemptedInvite && actionsTaken < effectiveMaxActions && !stopRequested) {
          await randomDelay(page, 3000, 7000);
        }
      }

      if (stoppedEarly || stopRequested) break;

      if (matchesOnPage === 0) {
        consecutiveEmptyMatchPages++;
        console.log(`No new matches on Page ${currentPage} (${consecutiveEmptyMatchPages}/${maxEmptyPages} empty pages).`);
        if (consecutiveEmptyMatchPages >= maxEmptyPages) {
          stoppedEarly = true;
          stopReason = `Reached ${maxEmptyPages} consecutive pages with no new matching profiles`;
          console.log(`🛑 ${stopReason}. Stopping.`);
          break;
        }
      } else {
        consecutiveEmptyMatchPages = 0;
      }

      currentPage++;
      if (actionsTaken < effectiveMaxActions && pagesVisited < maxPages && !stopRequested) {
        console.log(`Waiting before navigating to Page ${currentPage}...`);
        await randomDelay(page, 4000, 9000);
      }
    }

    if (!stoppedEarly && !stopRequested && pagesVisited >= maxPages && actionsTaken < effectiveMaxActions) {
      stoppedEarly = true;
      stopReason = `Reached maxPages limit (${maxPages})`;
      console.log(`🛑 ${stopReason}.`);
    }
    if (stopRequested && !stopReason) {
      stoppedEarly = true;
      stopReason = 'Interrupted by signal';
    }

    return {
      actionsTaken,
      testMode,
      stoppedEarly,
      stopReason: stopReason || undefined,
      completedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error(`Taking error screenshot: ${path.relative(__dirname, screenshotPath) || path.basename(screenshotPath)}`);
    fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
    await page.screenshot({ path: screenshotPath }).catch(err => console.error('Failed to take screenshot:', err));
    throw error;
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await browser.close().catch(() => {});
  }
}

// Main CLI runner — only runs when executed directly so helpers can be imported by tests.
if (require.main === module) {
  (async () => {
    try {
      console.log('Starting targeted LinkedIn automation runner...');

      // Safe default: dry run unless TEST_MODE is explicitly set to "false".
      const testMode = String(process.env.TEST_MODE).trim().toLowerCase() !== 'false';
      const maxActions = parseNonNegativeInt(process.env.MAX_ACTIONS, 20);
      const maxPages = parseNonNegativeInt(process.env.MAX_PAGES, 20);
      const maxEmptyPages = parseNonNegativeInt(process.env.MAX_EMPTY_PAGES, 3);
      const dailyLimit = parseNonNegativeInt(process.env.DAILY_LIMIT, 20);
      const weeklyLimit = parseNonNegativeInt(process.env.WEEKLY_LIMIT, 80);

      if (testMode) {
        console.log('ℹ️ Running in DRY RUN mode. Set TEST_MODE=false in .env to send live requests.');
      }

      const runSummary = await automateLinkedInConnections({
        maxActions,
        maxPages,
        maxEmptyPages,
        dailyLimit,
        weeklyLimit,
        testMode,
      });

      console.log('\n=============================================');
      console.log('Sequence finished');
      console.log(`Run Type: ${runSummary.testMode ? 'TEST (Dry Run)' : 'LIVE (Requests Sent)'}`);
      console.log(`Total Actions Processed: ${runSummary.actionsTaken}`);
      if (runSummary.stoppedEarly) console.log(`Stopped Early: ${runSummary.stopReason}`);
      console.log(`Timestamp: ${runSummary.completedAt}`);
      console.log('=============================================');
    } catch (err) {
      console.error('Critical automation sequence failure:', err);
      process.exitCode = 1;
    }
  })();
}

module.exports = {
  classifyInviteState,
  buildKeywordQuery,
  buildSearchUrl,
  resolveKeywords,
  resolveCompanyIds,
  parseCompanyIdsFromUrl,
  resolveGeoUrns,
  resolveLocationTerms,
  getPageUrl,
  cleanProfileUrl,
  sanitizeMarkdownCell,
  sanitizeMarkdownUrl,
  formatMarkdownRow,
  parseLogEntries,
  countRecentLiveSends,
  matchesAnyKeyword,
  matchesCurrentCompany,
  matchesLocation,
  parseNonNegativeInt,
  hasUsableCredentials,
  isFeedUrl,
  isAuthGateUrl,
  isRetryableStatus,
  DAY_MS,
  WEEK_MS,
};
