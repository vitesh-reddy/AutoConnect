import { Profile } from '../models/Profile.js';
import { Settings } from '../models/Settings.js';
import { escapeRegex } from '../utils/escapeRegex.js';
import { createLogger } from '../utils/logger.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';

const log = createLogger('connections');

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
    totalPages: Math.max(1, Math.ceil(total / limit)),
    counts,
    lastSync: settings?.lastSync ?? null,
  };
}

/** Everyone whose invitation was still open at the last look, in the form runConnectionSync() takes. */
export async function loadSyncCandidates() {
  const invited = await Profile.find({ status: 'sent' }).select('profileUrl name sentAt inviteState').lean();
  return invited.map(({ _id, profileUrl, name, sentAt, inviteState }) => ({
    id: String(_id),
    name,
    slug: normalizeLinkedInUrl(profileUrl)?.split('/in/')[1] ?? '',
    sentAt,
    settled: inviteState === 'not_pending',
  }));
}

/** Ways a sync can end early. `save_failed` is set here, the others are the reader's `stopReason`. */
const EARLY_ENDS = {
  aborted: { status: 'aborted', reason: 'Sync stopped.' },
  window_closed: { status: 'aborted', reason: 'The browser window was closed before the sync finished.' },
  interrupted: {
    status: 'failed',
    reason: 'The sync stopped early because of a problem on LinkedIn. Please try again.',
  },
  save_failed: {
    status: 'failed',
    reason:
      "The sync stopped because results couldn't be saved to the database. Check your internet connection, then try again.",
  },
  layout_not_recognised: {
    status: 'failed',
    code: 'LAYOUT_NOT_RECOGNISED',
    reason:
      "LinkedIn's Sent invitations and Connections pages couldn't be read. Check that LinkedIn is set to English and that both pages open normally, then try again.",
  },
};

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** `newlyNotPending` leaves out people an earlier sync had already marked. */
function describeSync(summary, earlyEnd, newlyNotPending) {
  const { acceptedCount, pendingCount, notPendingCount, uncheckedCount } = summary;
  const saved = `${acceptedCount} newly accepted, ${pendingCount} still pending`;
  if (earlyEnd) {
    if (acceptedCount + pendingCount + newlyNotPending === 0) return `${earlyEnd.reason} Nothing was changed.`;
    const gone = newlyNotPending > 0 ? `, ${newlyNotPending} no longer pending` : '';
    return `${earlyEnd.reason} Saved so far: ${saved}${gone}.`;
  }

  const pages = [
    {
      name: 'Connections',
      status: summary.connectionsList,
      read: plural(summary.connectionsRead, 'connection', 'connections'),
    },
    {
      name: 'Sent invitations',
      status: summary.invitationsList,
      read: plural(summary.invitationsRead, 'sent invitation', 'sent invitations'),
    },
  ];
  const read = pages.filter(({ status }) => status === 'complete' || status === 'partial').map((page) => page.read);
  const unreadable = pages.find(({ status }) => status === 'unreadable');
  return [
    `Sync finished. ${saved}, ${notPendingCount} no longer pending.`,
    `Read ${read.join(' and ')}.`,
    unreadable &&
      `LinkedIn's ${unreadable.name} page couldn't be read. Check that LinkedIn is set to English, then sync again.`,
    uncheckedCount > 0 &&
      `${plural(uncheckedCount, 'person', 'people')} couldn't be checked, so nothing was changed for them.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Stores what one sync finds and announces it. `onPending` and `onAccepted` go to
 * runConnectionSync(); `finish` takes what it returned.
 */
export function recordSync(candidates, emit) {
  const states = new Map(); // Candidate id -> state this sync gave them
  let saveFailed = false;

  /** Returns false when the record is no longer an open invitation, for example removed meanwhile. */
  const save = async (id, state, fields, options) => {
    let profile;
    try {
      profile = await Profile.findOneAndUpdate(
        { _id: id, status: 'sent' },
        { $set: { inviteCheckedAt: new Date(), ...fields } },
        { returnDocument: 'after', ...options }
      ).lean();
    } catch (err) {
      if (!saveFailed) log.error('Could not save a sync result', { error: err });
      saveFailed = true;
      throw err;
    }
    states.set(id, profile ? state : 'unchecked');
    if (!profile) return false;
    emit('sync_result', {
      profileId: id,
      profileUrl: profile.profileUrl,
      name: profile.name,
      state,
      acceptedAt: profile.acceptedAt ?? null,
    });
    return true;
  };

  // History sorts by `updatedAt`, and only an acceptance is news there.
  const saveInviteState = (id, inviteState) => save(id, inviteState, { inviteState }, { timestamps: false });

  return {
    onPending: ({ id }) => saveInviteState(id, 'pending'),
    onAccepted: ({ id }, acceptedAt) =>
      save(id, 'accepted', { status: 'accepted', acceptedAt, inviteState: null, errorReason: null }),

    /** Writes "no longer pending" where it was proven, stores the summary and returns the `job_done` payload. */
    async finish({ invitations, connections, notPendingIds, stopReason }) {
      if (!stopReason) await Promise.allSettled(notPendingIds.map((id) => saveInviteState(id, 'not_pending')));

      const counts = { accepted: 0, pending: 0, not_pending: 0, unchecked: 0 };
      for (const { id, settled } of candidates) {
        // Someone already marked "no longer pending" and not seen this time keeps that mark, so they
        // count under it. That way the four counts always add up to the total.
        counts[states.get(id) ?? (settled ? 'not_pending' : 'unchecked')]++;
      }
      const summary = {
        totalCount: candidates.length,
        acceptedCount: counts.accepted,
        pendingCount: counts.pending,
        notPendingCount: counts.not_pending,
        uncheckedCount: counts.unchecked,
        invitationsRead: invitations.read,
        connectionsRead: connections.read,
        invitationsList: invitations.status,
        connectionsList: connections.status,
      };

      const newlyNotPending = [...states.values()].filter((state) => state === 'not_pending').length;
      // To the reader a failed save looks like a problem on LinkedIn.
      const earlyEnd = EARLY_ENDS[saveFailed && stopReason !== 'aborted' ? 'save_failed' : stopReason];
      const status = earlyEnd?.status ?? 'completed';
      const message = describeSync(summary, earlyEnd, newlyNotPending);
      try {
        await Settings.updateOne(
          { key: 'global' },
          { $set: { lastSync: { finishedAt: new Date(), status, message, ...summary } } },
          { upsert: true }
        );
      } catch (err) {
        log.error('Could not store the sync summary', { error: err });
      }
      return {
        type: 'sync',
        status,
        ...(earlyEnd?.code && { code: earlyEnd.code }),
        summary,
        message,
      };
    },
  };
}
