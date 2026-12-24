import express from 'express';
import mongoose from 'mongoose';
import { getDbState } from '../config/db.js';
import { Profile } from '../models/Profile.js';
import { upsertLaterProfiles, upsertSkippedProfiles } from './automation.js';

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createProfilesRouter() {
  const router = express.Router();

  router.use((_req, res, next) => {
    if (getDbState() !== 'connected') {
      return res.status(503).json({
        error: 'MongoDB Atlas is disconnected. Check MONGODB_URI and restart the server.',
        code: 'DB_DISCONNECTED',
      });
    }
    next();
  });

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
      const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25));

      const filter = {};
      if (status !== 'all') filter.status = status;
      if (q) {
        const re = new RegExp(escapeRegex(q), 'i');
        filter.$or = [
          { name: re },
          { headline: re },
          { company: re },
          { location: re },
          { skipNote: re },
        ];
      }

      const [items, total, groupedCounts] = await Promise.all([
        Profile.find(filter)
          .sort({ updatedAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Profile.countDocuments(filter),
        Profile.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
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
      });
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

      const update = {};
      if (req.body.skipNote !== undefined) {
        const note = String(req.body.skipNote).trim();
        if (note.length > 500) {
          return res.status(400).json({ error: 'skipNote cannot exceed 500 characters.', code: 'NOTE_TOO_LONG' });
        }
        update.skipNote = note;
      }
      if (req.body.status === 'skipped' || req.body.status === 'later') {
        update.status = req.body.status;
        update.errorReason = null;
        if (req.body.status === 'later') {
          update.skipNote = '';
        }
      }

      const updated = await Profile.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
      if (!updated) {
        return res.status(404).json({ error: 'Profile not found.', code: 'NOT_FOUND' });
      }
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
      const deleted = await Profile.findByIdAndDelete(id).lean();
      if (!deleted) {
        return res.status(404).json({ error: 'Profile not found.', code: 'NOT_FOUND' });
      }
      res.json({ deleted: true, id: String(deleted._id) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
