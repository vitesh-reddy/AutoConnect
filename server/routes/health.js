import express from 'express';
import { getDbState, retryFirstConnection } from '../config/db.js';
import { getBrowserStatus } from '../automation/browser.js';

export function createHealthRouter({ getActiveJob = () => null, browserStatus = getBrowserStatus } = {}) {
  const router = express.Router();

  router.get('/', async (_req, res) => {
    await retryFirstConnection();
    const browser = browserStatus();
    res.json({
      status: 'ok',
      db: getDbState(),
      browserReady: browser.ready,
      browserExecutablePath: browser.executablePath,
      activeJob: getActiveJob(),
    });
  });

  return router;
}
