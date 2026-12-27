import express from 'express';
import { getDbState } from '../config/db.js';
import { listConnections } from '../services/connectionSync.js';

const MAX_PAGE = 1_000_000; // Keeps skip() within what MongoDB accepts.

export function createConnectionsRouter() {
  const router = express.Router();

  router.get('/', async (req, res, next) => {
    try {
      if (getDbState() !== 'connected') {
        return res.status(503).json({
          error: 'MongoDB Atlas is disconnected. Check MONGODB_URI and restart the server.',
          code: 'DB_DISCONNECTED',
        });
      }
      res.json(
        await listConnections({
          state: String(req.query.state || 'all').toLowerCase(),
          q: String(req.query.q || '').trim(),
          page: Math.min(MAX_PAGE, Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1)),
          limit: Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '25'), 10) || 25)),
        })
      );
    } catch (err) {
      next(err);
    }
  });

  return router;
}
