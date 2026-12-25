import { Profile } from '../models/Profile.js';
import { buildSearchQuery } from '../automation/search.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';

export function normalizeSearchContext(ctx = {}) {
  const company = String(ctx.company || '').trim();
  const location = String(ctx.location || '').trim();
  const role = String(ctx.role || '').trim();
  const legacyOp = ctx.mode === 'OR' ? 'OR' : 'AND';
  const companyLocationOp =
    ctx.companyLocationOp === 'OR' || ctx.companyLocationOp === 'AND' ? ctx.companyLocationOp : legacyOp;
  const locationRoleOp =
    ctx.locationRoleOp === 'OR' || ctx.locationRoleOp === 'AND' ? ctx.locationRoleOp : legacyOp;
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
    mutualAvatars: Array.isArray(raw.mutualAvatars) ? raw.mutualAvatars.slice(0, 3) : [],
  };
}

export async function upsertLaterProfiles(laterProfiles = [], searchContext = {}) {
  let savedCount = 0;
  const cleanCtx = normalizeSearchContext(searchContext);
  for (const raw of laterProfiles) {
    const profileUrl = normalizeLinkedInUrl(raw.profileUrl);
    if (!profileUrl) continue;

    await Profile.updateOne(
      { profileUrl },
      {
        $set: {
          ...extractProfileMeta(raw),
          status: 'later',
          skipNote: '',
          searchContext: cleanCtx,
          errorReason: null,
        },
      },
      { upsert: true }
    );
    savedCount++;
  }
  return savedCount;
}

export async function upsertSkippedProfiles(skippedProfiles = [], searchContext = {}) {
  let savedCount = 0;
  const cleanCtx = normalizeSearchContext(searchContext);
  for (const raw of skippedProfiles) {
    const profileUrl = normalizeLinkedInUrl(raw.profileUrl);
    if (!profileUrl) continue;
    const skipNote = String(raw.skipNote || '').trim().slice(0, 500);

    await Profile.updateOne(
      { profileUrl },
      {
        $set: {
          ...extractProfileMeta(raw),
          status: 'skipped',
          skipNote,
          searchContext: cleanCtx,
          errorReason: null,
        },
      },
      { upsert: true }
    );
    savedCount++;
  }
  return savedCount;
}
