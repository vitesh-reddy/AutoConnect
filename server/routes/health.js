import express from 'express';
import { getBrowserStatus } from '../automation/browser.js';
import { getDbState, retryFirstConnection } from '../config/db.js';
import { asyncRoute } from '../middleware/asyncRoute.js';

export function createHealthRouter({ getActiveJob = () => null, browserStatus = getBrowserStatus } = {}) {
  const router = express.Router();

  router.get(
    '/',
    asyncRoute(async (_req, res) => {
      await retryFirstConnection();
      const { ready, executablePath } = browserStatus();
      res.json({
        status: 'ok',
        db: getDbState(),
        browserReady: ready,
        browserExecutablePath: executablePath,
        activeJob: getActiveJob(),
      });
    })
  );

  return router;
}
