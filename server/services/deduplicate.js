import { Profile } from '../models/Profile.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';
import { INVITED_STATUSES, extractProfileMeta } from './profileDecisions.js';

/** Splits the people a search found by what the app already knows about them. Each person counts once. */
export async function deduplicateProfiles(scrapedProfiles = []) {
  const people = new Map();
  for (const raw of scrapedProfiles) {
    const profileUrl = normalizeLinkedInUrl(raw.profileUrl);
    if (!profileUrl || people.has(profileUrl)) continue;
    people.set(profileUrl, { profileUrl, ...extractProfileMeta(raw) });
  }

  const found = {
    freshProfiles: [],
    previouslyLater: [],
    previouslySkipped: [],
    alreadySentCount: 0,
    totalScraped: people.size,
  };
  if (people.size === 0) return found;

  const saved = await Profile.find({ profileUrl: { $in: [...people.keys()] } }).lean();
  const savedByUrl = new Map(saved.map((row) => [row.profileUrl, row]));

  for (const person of people.values()) {
    const { _id, status, updatedAt, skipNote, errorReason } = savedByUrl.get(person.profileUrl) ?? {};
    if (INVITED_STATUSES.includes(status)) {
      found.alreadySentCount++;
    } else if (status === 'later') {
      found.previouslyLater.push({ ...person, _id, updatedAt });
    } else if (status === 'skipped') {
      found.previouslySkipped.push({ ...person, _id, skipNote: skipNote || '', updatedAt });
    } else if (status === 'failed') {
      found.freshProfiles.push({ ...person, previousError: errorReason || 'Previous attempt failed' });
    } else {
      found.freshProfiles.push(person);
    }
  }
  return found;
}
