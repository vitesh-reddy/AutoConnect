import express from 'express';
import { Run } from '../models/Run.js';
import { requireDb } from './requireDb.js';

export function createRunsRouter() {
  const router = express.Router();

  router.use(requireDb);

  router.get('/', async (req, res, next) => {
    try {
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));
      const items = await Run.find().sort({ startedAt: -1 }).limit(limit).lean();
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
