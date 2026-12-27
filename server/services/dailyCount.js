import { Profile } from '../models/Profile.js';
import { getOrCreateSettings } from '../models/Settings.js';
import { INVITED_STATUSES } from './profileDecisions.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Someone who accepted within the day still used up one of the day's invitations. */
export async function getDailyCount() {
  const { dailySoftLimit } = await getOrCreateSettings();
  const sentLast24h = await Profile.countDocuments({
    status: { $in: INVITED_STATUSES },
    sentAt: { $gte: new Date(Date.now() - DAY_MS) },
  });
  return { sentLast24h, dailySoftLimit };
}
