import { Profile } from '../models/Profile.js';
import { Settings } from '../models/Settings.js';
import { escapeRegex } from '../utils/escapeRegex.js';
import { countPages } from '../utils/paging.js';

const STATES = ['accepted', 'pending', 'not_pending', 'unchecked'];

/** Accepted people with neither date were already connected when the app met them, so it never invited them. */
const INVITED_BY_APP = {
  $or: [
    { status: 'sent' },
    { status: 'accepted', sentAt: { $ne: null } },
    { status: 'accepted', inviteCheckedAt: { $ne: null } },
  ],
};

const SHOWN_STATE = {
  $cond: [{ $eq: ['$status', 'accepted'] }, 'accepted', { $ifNull: ['$inviteState', 'unchecked'] }],
};

/** One page of the people this app invited, with counts per state and the last sync's result. */
export async function listConnections({ state, q, page, limit }) {
  const view = STATES.includes(state) ? state : 'all';
  const match = [INVITED_BY_APP];
  if (q) {
    const re = new RegExp(escapeRegex(q), 'i');
    match.push({ $or: [{ name: re }, { headline: re }, { company: re }] });
  }
  const people = [{ $match: { $and: match } }, { $addFields: { state: SHOWN_STATE } }];

  const [items, groupedCounts, settings] = await Promise.all([
    Profile.aggregate([
      ...people,
      ...(view === 'all' ? [] : [{ $match: { state: view } }]),
      { $sort: view === 'accepted' ? { acceptedAt: -1, _id: -1 } : { sentAt: -1, _id: -1 } },
      { $skip: (page - 1) * limit },
      { $limit: limit },
      {
        $project: {
          profileUrl: 1,
          name: 1,
          headline: 1,
          company: 1,
          location: 1,
          avatarUrl: 1,
          state: 1,
          // Rows saved before syncing existed lack some of these.
          sentAt: { $ifNull: ['$sentAt', null] },
          acceptedAt: { $ifNull: ['$acceptedAt', null] },
          inviteCheckedAt: { $ifNull: ['$inviteCheckedAt', null] },
        },
      },
    ]),
    Profile.aggregate([...people, { $group: { _id: '$state', count: { $sum: 1 } } }]),
    Settings.findOne({ key: 'global' }).select('lastSync').lean(),
  ]);

  const counts = { all: 0, accepted: 0, pending: 0, not_pending: 0, unchecked: 0 };
  for (const { _id, count } of groupedCounts) {
    counts[_id] = count;
    counts.all += count;
  }
  const total = counts[view];
  return {
    items,
    total,
    page,
    totalPages: countPages(total, limit),
    counts,
    lastSync: settings?.lastSync ?? null,
  };
}
