import express from 'express';
import mongoose from 'mongoose';
import { Profile } from '../models/Profile.js';
import { upsertLaterProfiles, upsertSkippedProfiles } from '../services/profileDecisions.js';
import { escapeRegex } from '../utils/escapeRegex.js';
import { createLogger } from '../utils/logger.js';
import { requireDb } from './requireDb.js';

const log = createLogger('route:profiles');

const ACTIONABLE_STATUSES = ['later', 'failed', 'skipped'];
const MAX_PAGE = 1_000_000; // Keeps skip() within what MongoDB accepts.

const NO_COMPANY = { $or: [{ company: '' }, { company: null }, { company: { $exists: false } }] };
const NO_LOCATION = { $or: [{ location: '' }, { location: null }, { location: { $exists: false } }] };

/** The date History shows for a row; keep it the same as getItemDate() in client/src/pages/HistoryPage.jsx. */
const SHOWN_DATE = {
  $switch: {
    branches: [
      { case: { $eq: ['$status', 'accepted'] }, then: { $ifNull: ['$acceptedAt', '$updatedAt'] } },
      { case: { $eq: ['$status', 'sent'] }, then: { $ifNull: ['$sentAt', '$updatedAt'] } },
    ],
    default: '$updatedAt',
  },
};

function parseValidObjectIds(rawIds) {
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return { error: 'ids must be a non-empty array.' };
  }
  if (rawIds.length > 500) {
    return { error: 'Cannot update more than 500 profiles at once.' };
  }
  const unique = [];
  const seen = new Set();
  for (const raw of rawIds) {
    const str = String(raw || '').trim();
    if (!mongoose.isValidObjectId(str)) {
      return { error: `Invalid profile ID: ${str || '(empty)'}.` };
    }
    if (!seen.has(str)) {
      seen.add(str);
      unique.push(new mongoose.Types.ObjectId(str));
    }
  }
  return { ids: unique };
}

/** Answers a status change or removal that matched no actionable row. */
async function rejectUnmatched(id, res) {
  if (!(await Profile.exists({ _id: id }))) {
    return res.status(404).json({ error: 'Profile not found.', code: 'NOT_FOUND' });
  }
  return res.status(409).json({
    error: 'This person has already been invited or is connected, so this row cannot be moved or removed.',
    code: 'STATUS_LOCKED',
  });
}

export function createProfilesRouter() {
  const router = express.Router();

  router.use(requireDb);

  router.post('/save-decisions', async (req, res, next) => {
    try {
      const { laterProfiles = [], skippedProfiles = [], searchContext = {} } = req.body || {};
      const hasLater = Array.isArray(laterProfiles) && laterProfiles.length > 0;
      const hasSkipped = Array.isArray(skippedProfiles) && skippedProfiles.length > 0;
      if (!hasLater && !hasSkipped) {
        return res.status(400).json({
          error: 'Provide at least one profile in laterProfiles or skippedProfiles.',
          code: 'EMPTY_DECISIONS',
        });
      }
      const [savedLaterCount, savedSkippedCount] = await Promise.all([
        hasLater ? upsertLaterProfiles(laterProfiles, searchContext) : Promise.resolve(0),
        hasSkipped ? upsertSkippedProfiles(skippedProfiles, searchContext) : Promise.resolve(0),
      ]);
      res.json({ savedLaterCount, savedSkippedCount });
    } catch (err) {
      next(err);
    }
  });

  router.post('/skip-batch', async (req, res, next) => {
    try {
      const { skippedProfiles = [], searchContext = {} } = req.body || {};
      if (!Array.isArray(skippedProfiles) || skippedProfiles.length === 0) {
        return res.status(400).json({ error: 'skippedProfiles must be a non-empty array.', code: 'EMPTY_SKIPS' });
      }
      const savedCount = await upsertSkippedProfiles(skippedProfiles, searchContext);
      res.json({ savedCount });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (req, res, next) => {
    try {
      const statusParam = String(req.query.status || 'all').toLowerCase();
      const allowedStatuses = new Set(['all', 'sent', 'later', 'skipped', 'failed', 'accepted']);
      const status = allowedStatuses.has(statusParam) ? statusParam : 'all';

      const q = String(req.query.q || '').trim();
      const company = String(req.query.company || '').trim();
      const location = String(req.query.location || '').trim();
      const range = String(req.query.range || 'all').toLowerCase();
      const sortParam = String(req.query.sort || 'newest').toLowerCase();
      const page = Math.min(MAX_PAGE, Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1));
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));

      const clauses = {}; // One per filter, so that each count can leave out its own.
      if (status !== 'all') clauses.status = { status };

      if (company === '__none__') {
        clauses.company = NO_COMPANY;
      } else if (company) {
        clauses.company = { company: new RegExp(`^${escapeRegex(company)}$`, 'i') };
      }

      if (location === '__none__') {
        clauses.location = NO_LOCATION;
      } else if (location) {
        clauses.location = { location: new RegExp(`^${escapeRegex(location)}$`, 'i') };
      }

      if (range === 'today' || range === '7d' || range === '30d') {
        const now = new Date();
        let since;
        if (range === 'today') {
          since = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        } else {
          const days = range === '7d' ? 7 : 30;
          since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        }
        clauses.range = { $expr: { $gte: [SHOWN_DATE, since] } };
      }

      if (q) {
        const re = new RegExp(escapeRegex(q), 'i');
        clauses.q = {
          $or: [{ name: re }, { headline: re }, { company: re }, { location: re }, { skipNote: re }],
        };
      }

      const matching = ({ except } = {}) => {
        const active = Object.keys(clauses).filter((name) => name !== except);
        return active.length > 0 ? { $and: active.map((name) => clauses[name]) } : {};
      };
      const filter = matching();

      // Bulk actions give many rows the same date; without _id, pages could repeat or drop them.
      const sortMap = {
        newest: { shownDate: -1, _id: -1 },
        oldest: { shownDate: 1, _id: 1 },
        name_asc: { name: 1, shownDate: -1, _id: -1 },
        company_asc: { company: 1, name: 1, _id: 1 },
      };
      const sortSpec = Object.hasOwn(sortMap, sortParam) ? sortMap[sortParam] : sortMap.newest;

      // Every count follows the other filters, and ignores upper and lower case as they do. A number beside a choice is how many people that choice would list, so
      // "All 221" can never stand above 15 people because a location is still chosen.
      const [items, total, groupedCounts, companyFacet, locationFacet, blankCompanyCount, blankLocationCount] =
        await Promise.all([
          Profile.aggregate([
            { $match: filter },
            { $addFields: { shownDate: SHOWN_DATE } },
            { $sort: sortSpec },
            { $skip: (page - 1) * limit },
            { $limit: limit },
            { $unset: 'shownDate' },
          ]),
          Profile.countDocuments(filter),
          Profile.aggregate([
            { $match: matching({ except: 'status' }) },
            { $group: { _id: '$status', count: { $sum: 1 } } },
          ]),
          Profile.aggregate([
            { $match: { $and: [matching({ except: 'company' }), { company: { $nin: ['', null] } }] } },
            { $group: { _id: { $toLower: '$company' }, value: { $max: '$company' }, count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
            { $limit: 50 },
          ]),
          Profile.aggregate([
            { $match: { $and: [matching({ except: 'location' }), { location: { $nin: ['', null] } }] } },
            { $group: { _id: { $toLower: '$location' }, value: { $max: '$location' }, count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
            { $limit: 50 },
          ]),
          Profile.countDocuments({ $and: [matching({ except: 'company' }), NO_COMPANY] }),
          Profile.countDocuments({ $and: [matching({ except: 'location' }), NO_LOCATION] }),
        ]);

      const counts = { all: 0, sent: 0, later: 0, skipped: 0, failed: 0, accepted: 0 };
      for (const row of groupedCounts) {
        if (row._id in counts) {
          counts[row._id] = row.count;
          counts.all += row.count;
        }
      }

      res.json({
        items,
        total,
        page,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        counts,
        facets: {
          companies: companyFacet.map(({ value, count }) => ({ value, count })),
          locations: locationFacet.map(({ value, count }) => ({ value, count })),
          blankCompanyCount,
          blankLocationCount,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/bulk-update', async (req, res, next) => {
    try {
      const body = req.body || {};
      const parsed = parseValidObjectIds(body.ids);
      if (parsed.error) {
        return res.status(400).json({ error: parsed.error, code: 'INVALID_IDS' });
      }
      if (body.status !== 'later' && body.status !== 'skipped') {
        return res.status(400).json({
          error: 'status must be "later" or "skipped".',
          code: 'INVALID_STATUS',
        });
      }

      const setFields = {
        status: body.status,
        errorReason: null,
      };
      if (body.status === 'later') {
        setFields.skipNote = '';
      } else if (body.skipNote !== undefined) {
        const note = String(body.skipNote ?? '').trim();
        if (note.length > 500) {
          return res.status(400).json({ error: 'skipNote cannot exceed 500 characters.', code: 'NOTE_TOO_LONG' });
        }
        setFields.skipNote = note;
      }

      const result = await Profile.updateMany(
        { _id: { $in: parsed.ids }, status: { $in: ACTIONABLE_STATUSES } },
        { $set: setFields }
      );
      log.info('Bulk updated profiles', {
        status: body.status,
        requested: parsed.ids.length,
        updatedCount: result.modifiedCount ?? 0,
      });
      res.json({
        matchedCount: result.matchedCount ?? 0,
        updatedCount: result.modifiedCount ?? 0,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/bulk-delete', async (req, res, next) => {
    try {
      const body = req.body || {};
      const parsed = parseValidObjectIds(body.ids);
      if (parsed.error) {
        return res.status(400).json({ error: parsed.error, code: 'INVALID_IDS' });
      }

      const result = await Profile.deleteMany({
        _id: { $in: parsed.ids },
        status: { $in: ACTIONABLE_STATUSES },
      });
      log.info('Bulk deleted profiles', { requested: parsed.ids.length, deletedCount: result.deletedCount ?? 0 });
      res.json({ deletedCount: result.deletedCount ?? 0 });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ error: 'Invalid profile ID.', code: 'INVALID_ID' });
      }

      const body = req.body || {};
      const update = {};
      if (body.skipNote !== undefined) {
        const note = String(body.skipNote ?? '').trim();
        if (note.length > 500) {
          return res.status(400).json({ error: 'skipNote cannot exceed 500 characters.', code: 'NOTE_TOO_LONG' });
        }
        update.skipNote = note;
      }
      const filter = { _id: id };
      if (body.status !== undefined) {
        if (body.status !== 'later' && body.status !== 'skipped') {
          return res.status(400).json({ error: 'status must be "later" or "skipped".', code: 'INVALID_STATUS' });
        }
        filter.status = { $in: ACTIONABLE_STATUSES };
        update.status = body.status;
        update.errorReason = null;
        if (body.status === 'later') {
          update.skipNote = '';
        }
      }
      if (Object.keys(update).length === 0) {
        return res.status(400).json({ error: 'Provide a skipNote or a status to update.', code: 'EMPTY_UPDATE' });
      }

      const updated = await Profile.findOneAndUpdate(filter, { $set: update }, { returnDocument: 'after' }).lean();
      if (!updated) return rejectUnmatched(id, res);
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const { id } = req.params;
      if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ error: 'Invalid profile ID.', code: 'INVALID_ID' });
      }
      const deleted = await Profile.findOneAndDelete({ _id: id, status: { $in: ACTIONABLE_STATUSES } }).lean();
      if (!deleted) return rejectUnmatched(id, res);
      res.json({ deleted: true, id: String(deleted._id) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
