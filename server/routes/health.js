import express from 'express';
import { getDbState } from '../config/db.js';
import { getBrowserStatus } from '../automation/browser.js';

export function createHealthRouter({ getActiveJob = () => null } = {}) {
  const router = express.Router();

  router.get('/', (_req, res) => {
    const browser = getBrowserStatus();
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
