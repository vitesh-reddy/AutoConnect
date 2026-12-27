import express from 'express';
import { asyncRoute } from '../middleware/asyncRoute.js';
import { requireDb } from '../middleware/requireDb.js';
import { listConnections } from '../services/connectionList.js';
import { readLimit, readPage } from '../utils/paging.js';

async function getConnections({ query }, res) {
  const page = await listConnections({
    state: String(query.state || 'all').toLowerCase(),
    q: String(query.q || '').trim(),
    page: readPage(query),
    limit: readLimit(query),
  });
  res.json(page);
}

export function createConnectionsRouter() {
  const router = express.Router();
  router.use(requireDb);
  router.get('/', asyncRoute(getConnections));
  return router;
}
