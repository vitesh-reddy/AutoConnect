import { Profile } from '../models/Profile.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';

/**
 * Normalizes, deduplicates within-batch, and cross-checks scraped profiles against
 * MongoDB Atlas into freshProfiles, previouslyLater, previouslySkipped, and alreadySentCount.
 */
export async function deduplicateProfiles(scrapedProfiles = []) {
  const uniqueMap = new Map();
  for (const p of scrapedProfiles) {
    const profileUrl = normalizeLinkedInUrl(p.profileUrl);
    if (!profileUrl || uniqueMap.has(profileUrl)) continue;
    uniqueMap.set(profileUrl, {
      profileUrl,
      name: (p.name || '').trim() || 'Unknown',
      headline: (p.headline || '').trim(),
      company: (p.company || '').trim(),
      location: (p.location || '').trim(),
      avatarUrl: (p.avatarUrl || '').trim(),
      degree: (p.degree || '').trim(),
      isVerified: Boolean(p.isVerified),
      snippet: (p.snippet || '').trim(),
      mutualText: (p.mutualText || '').trim(),
      mutualAvatars: Array.isArray(p.mutualAvatars) ? p.mutualAvatars.slice(0, 3) : [],
    });
  }

  const urls = [...uniqueMap.keys()];
  if (urls.length === 0) {
    return {
      freshProfiles: [],
      previouslyLater: [],
      previouslySkipped: [],
      alreadySentCount: 0,
      totalScraped: 0,
    };
  }

  const existingDocs = await Profile.find({ profileUrl: { $in: urls } }).lean();
  const byUrl = new Map(existingDocs.map((doc) => [doc.profileUrl, doc]));

  const freshProfiles = [];
  const previouslyLater = [];
  const previouslySkipped = [];
  let alreadySentCount = 0;

  for (const profile of uniqueMap.values()) {
    const existing = byUrl.get(profile.profileUrl);
    if (!existing) {
      freshProfiles.push(profile);
    } else if (existing.status === 'sent' || existing.status === 'accepted') {
      alreadySentCount++;
    } else if (existing.status === 'later') {
      previouslyLater.push({
        ...profile,
        _id: existing._id,
        updatedAt: existing.updatedAt,
      });
    } else if (existing.status === 'skipped') {
      previouslySkipped.push({
        ...profile,
        _id: existing._id,
        skipNote: existing.skipNote || '',
        updatedAt: existing.updatedAt,
      });
    } else if (existing.status === 'failed') {
      freshProfiles.push({
        ...profile,
        previousError: existing.errorReason || 'Previous attempt failed',
      });
    } else {
      freshProfiles.push(profile);
    }
  }

  return {
    freshProfiles,
    previouslyLater,
    previouslySkipped,
    alreadySentCount,
    totalScraped: urls.length,
  };
}
