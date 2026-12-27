import { Profile } from '../models/Profile.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';
import { searchContextFields } from './searchContext.js';

export const MAX_NOTE_LENGTH = 500;

/** People who already have an invitation or are connected. Losing one of these rows means inviting them twice. */
export const INVITED_STATUSES = ['sent', 'accepted'];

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

async function saveDecisions(status, people, searchContext) {
  const contextFields = searchContextFields(searchContext);
  let savedCount = 0;
  for (const raw of people) {
    const profileUrl = normalizeLinkedInUrl(raw?.profileUrl);
    if (!profileUrl) continue;
    const isSaved = await saveUnlessInvited(profileUrl, {
      ...extractProfileMeta(raw),
      status,
      skipNote:
        status === 'skipped'
          ? String(raw.skipNote || '')
              .trim()
              .slice(0, MAX_NOTE_LENGTH)
          : '',
      ...contextFields,
      errorReason: null,
    });
    if (isSaved) savedCount++;
  }
  return savedCount;
}

/** Both return how many people were saved. Somebody already invited is left as they are. */
export const saveForLater = (people, searchContext) => saveDecisions('later', people, searchContext);
export const saveAsSkipped = (people, searchContext) => saveDecisions('skipped', people, searchContext);
