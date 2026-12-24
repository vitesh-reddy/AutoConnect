import express from 'express';
import { getDbState } from '../config/db.js';
import { Run } from '../models/Run.js';

export function createRunsRouter() {
  const router = express.Router();

  router.get('/', async (req, res, next) => {
    try {
      if (getDbState() !== 'connected') {
        return res.status(503).json({
          error: 'MongoDB Atlas is disconnected. Check MONGODB_URI and restart the server.',
          code: 'DB_DISCONNECTED',
        });
      }
      const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));
      const items = await Run.find().sort({ startedAt: -1 }).limit(limit).lean();
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
