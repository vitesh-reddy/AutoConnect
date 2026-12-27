import { countOf } from './format.js';

export const DEFAULT_DRAFT_SEARCH = {
  company: '',
  companyLocationOp: 'AND',
  location: '',
  locationRoleOp: 'AND',
  role: '',
};

/** The lists of a search result: new people, and those saved for later or skipped after an earlier search. */
const BUCKETS = ['freshProfiles', 'previouslyLater', 'previouslySkipped'];
const DECISIONS = ['send', 'later', 'skip'];

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : '');
const op = (value) => (value === 'OR' ? 'OR' : 'AND');

export function readJson(raw) {
  try {
    const parsed = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function toActiveQuery(search) {
  if (!isRecord(search)) return null;
  return {
    company: text(search.company),
    companyLocationOp: op(search.companyLocationOp),
    location: text(search.location),
    locationRoleOp: op(search.locationRoleOp),
    role: text(search.role),
    maxFetch: Number(search.maxFetch) || undefined,
    queryPreview: text(search.queryPreview),
  };
}

export function toSearchDraft(search) {
  const query = toActiveQuery(search);
  if (!query) return DEFAULT_DRAFT_SEARCH;
  const { company, companyLocationOp, location, locationRoleOp, role } = query;
  return { company, companyLocationOp, location, locationRoleOp, role };
}

/** Reads the queue saved in sessionStorage, dropping anything the Review page could not render. */
export function parseStagedQueue(raw) {
  const saved = readJson(raw);
  if (!isRecord(saved?.reviewData)) return null;

  const reviewData = { ...saved.reviewData };
  for (const bucket of BUCKETS) {
    const rows = Array.isArray(reviewData[bucket]) ? reviewData[bucket] : [];
    reviewData[bucket] = rows.filter((p) => isRecord(p) && text(p.profileUrl) && text(p.name));
  }

  // A row without a decision counts as Send, so a queue with unreadable decisions is not safe to restore.
  if (!isRecord(saved.decisions)) return null;
  const decisions = {};
  for (const [url, d] of Object.entries(saved.decisions)) {
    if (!DECISIONS.includes(d?.status)) return null;
    decisions[url] = { status: d.status, note: text(d.note), saved: d.saved === true };
  }

  return {
    reviewData,
    decisions,
    activeQuery: toActiveQuery(saved.activeQuery),
    savedNotice: text(saved.savedNotice),
  };
}

/** Everyone starts on Send, until it is decided otherwise. */
const UNDECIDED = { status: 'send', note: '', saved: false };

export const decisionFor = (decisions, profileUrl) => decisions[profileUrl] || UNDECIDED;

/** New people start on Send. People from earlier searches keep what was saved about them. */
export function initialDecisions({ freshProfiles, previouslyLater, previouslySkipped }) {
  const decide = (profiles, decision) => (profiles || []).map((p) => [p.profileUrl, decision(p)]);
  return Object.fromEntries([
    ...decide(freshProfiles, () => UNDECIDED),
    ...decide(previouslyLater, () => ({ status: 'later', note: '', saved: true })),
    ...decide(previouslySkipped, (p) => ({ status: 'skip', note: p.skipNote || '', saved: true })),
  ]);
}

export function hasUnsavedChoices(decisions) {
  return Object.values(decisions).some((d) => d.status !== 'send' && !d.saved);
}

export function hasStagedRows(reviewData) {
  return BUCKETS.some((bucket) => reviewData?.[bucket]?.length > 0);
}

export const allStagedRows = (reviewData) => BUCKETS.flatMap((bucket) => reviewData?.[bucket] ?? []);

/** "3 people". Review can hold only people from earlier searches, who are not in the count. */
export function stagedPeople(reviewData) {
  const count = reviewData?.freshProfiles?.length ?? 0;
  return count > 0 ? countOf(count, 'person', 'people') : 'Your last search';
}

export function waitingInReview(reviewData) {
  return `${stagedPeople(reviewData)} ${reviewData?.freshProfiles?.length > 1 ? 'are' : 'is'} waiting in Review.`;
}

/** What emptying Review costs. `aboutSearch` is a sentence on what becomes of the search. */
export function leavesReview(people, hasUnsavedDecisions, aboutSearch = '') {
  const choices = hasUnsavedDecisions ? ', with the choices you have not saved' : '';
  return [`${people} will leave Review${choices}.`, aboutSearch, 'Anything already saved is still in History.']
    .filter(Boolean)
    .join(' ');
}

export function dropFromReview(reviewData, urls) {
  if (!reviewData) return null;
  const next = { ...reviewData };
  for (const bucket of BUCKETS) {
    next[bucket] = (reviewData[bucket] || []).filter((p) => !urls.has(p.profileUrl));
  }
  return hasStagedRows(next) ? next : null;
}
