import express from 'express';
import { Settings, getOrCreateSettings, validateSettingsUpdate } from '../models/Settings.js';
import { requireDb } from './requireDb.js';

export function createSettingsRouter() {
  const router = express.Router();

  router.use(requireDb);

  router.get('/', async (_req, res, next) => {
    try {
      const settings = await getOrCreateSettings();
      res.json(settings);
    } catch (err) {
      next(err);
    }
  });

  router.put('/', async (req, res, next) => {
    try {
      const current = await getOrCreateSettings();
      const result = validateSettingsUpdate(req.body, current);
      if (!result.valid) {
        return res.status(400).json({ error: result.error, code: 'INVALID_SETTINGS' });
      }

      const updated = await Settings.findOneAndUpdate(
        { key: 'global' },
        { $set: result.value },
        { upsert: true, returnDocument: 'after' }
      );

      res.json({
        defaultMaxFetch: updated.defaultMaxFetch,
        minDelaySec: updated.minDelaySec,
        maxDelaySec: updated.maxDelaySec,
        dailySoftLimit: updated.dailySoftLimit,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
