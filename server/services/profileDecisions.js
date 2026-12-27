import { Profile } from '../models/Profile.js';
import { buildSearchQuery } from '../automation/search.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';

/** People who already have an invitation or are connected. Losing one of these rows means inviting them twice. */
export const INVITED_STATUSES = ['sent', 'accepted'];

export function normalizeSearchContext(rawContext) {
  const ctx = rawContext ?? {};
  const company = String(ctx.company || '').trim();
  const location = String(ctx.location || '').trim();
  const role = String(ctx.role || '').trim();
  const legacyOp = ctx.mode === 'OR' ? 'OR' : 'AND';
  const companyLocationOp =
    ctx.companyLocationOp === 'OR' || ctx.companyLocationOp === 'AND' ? ctx.companyLocationOp : legacyOp;
  const locationRoleOp = ctx.locationRoleOp === 'OR' || ctx.locationRoleOp === 'AND' ? ctx.locationRoleOp : legacyOp;
  const built = buildSearchQuery({
    company,
    location,
    role,
    mode: legacyOp,
    companyLocationOp,
    locationRoleOp,
  });
  return {
    company,
    location,
    role,
    mode: built.mode,
    companyLocationOp: built.companyLocationOp,
    locationRoleOp: built.locationRoleOp,
    queryPreview: built.queryPreview,
  };
}

/** The `searchContext` field to store, or nothing: a request without a search must not erase the one on record. */
export function searchContextFields(rawContext) {
  const searchContext = normalizeSearchContext(rawContext);
  return searchContext.queryPreview ? { searchContext } : {};
}

export function extractProfileMeta(raw = {}) {
  return {
    name: String(raw.name || 'Unknown').trim() || 'Unknown',
    headline: String(raw.headline || '').trim(),
    company: String(raw.company || '').trim(),
    location: String(raw.location || '').trim(),
    avatarUrl: String(raw.avatarUrl || '').trim(),
    degree: String(raw.degree || '').trim(),
    isVerified: Boolean(raw.isVerified),
    snippet: String(raw.snippet || '').trim(),
    mutualText: String(raw.mutualText || '').trim(),
    mutualAvatars: Array.isArray(raw.mutualAvatars)
      ? raw.mutualAvatars.filter((src) => typeof src === 'string').slice(0, 3)
      : [],
  };
}

/** Creates or updates a row, unless that person is already invited. Returns whether it was saved. */
export async function saveUnlessInvited(profileUrl, fields) {
  const filter = { profileUrl, status: { $nin: INVITED_STATUSES } };
  try {
    await Profile.updateOne(filter, { $set: fields }, { upsert: true });
    return true;
  } catch (err) {
    if (err.code !== 11000) throw err;
    // The URL exists but did not match: it is invited, or a parallel request has just inserted it.
    const { matchedCount } = await Profile.updateOne(filter, { $set: fields });
    return matchedCount > 0;
  }
}

export async function upsertLaterProfiles(laterProfiles = [], searchContext = {}) {
  let savedCount = 0;
  const contextFields = searchContextFields(searchContext);
  for (const raw of laterProfiles) {
    const profileUrl = normalizeLinkedInUrl(raw?.profileUrl);
    if (!profileUrl) continue;

    const saved = await saveUnlessInvited(profileUrl, {
      ...extractProfileMeta(raw),
      status: 'later',
      skipNote: '',
      ...contextFields,
      errorReason: null,
    });
    if (saved) savedCount++;
  }
  return savedCount;
}

export async function upsertSkippedProfiles(skippedProfiles = [], searchContext = {}) {
  let savedCount = 0;
  const contextFields = searchContextFields(searchContext);
  for (const raw of skippedProfiles) {
    const profileUrl = normalizeLinkedInUrl(raw?.profileUrl);
    if (!profileUrl) continue;
    const skipNote = String(raw.skipNote || '')
      .trim()
      .slice(0, 500);

    const saved = await saveUnlessInvited(profileUrl, {
      ...extractProfileMeta(raw),
      status: 'skipped',
      skipNote,
      ...contextFields,
      errorReason: null,
    });
    if (saved) savedCount++;
  }
  return savedCount;
}
