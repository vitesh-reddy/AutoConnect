import express from 'express';
import { asyncRoute } from '../middleware/asyncRoute.js';
import { requireDb } from '../middleware/requireDb.js';
import { Run } from '../models/Run.js';
import { readLimit } from '../utils/paging.js';

async function getRuns({ query }, res) {
  const items = await Run.find().sort({ startedAt: -1 }).limit(readLimit(query, 20)).lean();
  res.json({ items });
}

export function createRunsRouter() {
  const router = express.Router();
  router.use(requireDb);
  router.get('/', asyncRoute(getRuns));
  return router;
}
