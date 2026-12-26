export const DEFAULT_DRAFT_SEARCH = {
  company: '',
  companyLocationOp: 'AND',
  location: '',
  locationRoleOp: 'AND',
  role: '',
};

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

export function hasUnsavedChoices(decisions) {
  return Object.values(decisions).some((d) => d.status !== 'send' && !d.saved);
}

export function hasStagedRows(reviewData) {
  return BUCKETS.some((bucket) => reviewData?.[bucket]?.length > 0);
}

export function dropFromReview(reviewData, urls) {
  if (!reviewData) return null;
  const next = { ...reviewData };
  for (const bucket of BUCKETS) {
    next[bucket] = (reviewData[bucket] || []).filter((p) => !urls.has(p.profileUrl));
  }
  return hasStagedRows(next) ? next : null;
}
