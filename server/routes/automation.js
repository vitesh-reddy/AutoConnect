import express from 'express';
import { closeBrowser, getBrowserPage, getBrowserStatus } from '../automation/browser.js';
import { runConnectBatch } from '../automation/connect/connect.js';
import { runSearchFetch } from '../automation/search/search.js';
import { runConnectionSync } from '../automation/sync/sync.js';
import { asyncRoute } from '../middleware/asyncRoute.js';
import { requireDb } from '../middleware/requireDb.js';
import { getDailyCount } from '../services/dailyCount.js';
import { jobConflict, jobManager } from '../services/jobManager.js';
import { parseSearchParams, runSearch } from '../services/searchRun.js';
import { createSendRun, leaveOutInvited, parseSelection, runSend } from '../services/sendRun.js';
import { loadSyncCandidates, runSync } from '../services/syncRun.js';
import { httpError } from '../utils/httpError.js';

const REAL_AUTOMATION = {
  getBrowserStatus,
  getBrowserPage,
  closeBrowser,
  runSearchFetch,
  runConnectBatch,
  runConnectionSync,
};

/** Searches, sends and syncs. Tests pass their own `jobs` and `automation`, so no browser opens. */
export function createAutomationRouter({ jobs = jobManager, automation: replaced = {} } = {}) {
  const automation = { ...REAL_AUTOMATION, ...replaced };
  const router = express.Router();

  const requireNoRun = () => {
    if (jobs.getActiveJobSummary()) throw jobConflict();
  };
  const requireBrowser = () => {
    if (automation.getBrowserStatus().ready) return;
    throw httpError(
      500,
      'BROWSER_NOT_INSTALLED',
      'Playwright Chromium is not installed. Run "npm run ensure:browser" from the repo root.'
    );
  };

  async function dailyCount(_req, res) {
    res.json(await getDailyCount());
  }

  function startSearch(req, res) {
    const searchParams = parseSearchParams(req.body);
    requireBrowser();
    const { jobId } = jobs.startJob({
      type: 'fetch',
      runner: (job) => runSearch(searchParams, job, automation),
    });
    res.status(202).json({ jobId });
  }

  async function startSend(req, res) {
    const body = req.body || {};
    const people = parseSelection(body.selectedProfiles);
    requireNoRun();
    requireBrowser();
    const { targets, alreadySentCount } = await leaveOutInvited(people);

    // startJob takes the lock and calls the runner in the same tick, so only the request that won the lock
    // writes anything. If the choices were saved first, two quick clicks would both store them.
    let preparation;
    const { jobId } = jobs.startJob({
      type: 'send',
      runner: async (job) => {
        preparation = createSendRun({ people, targets, body });
        await runSend(await preparation, { targets, searchContext: body.searchContext }, job, automation);
      },
    });
    const { run } = await preparation;
    res.status(202).json({ jobId, runId: String(run._id), alreadySentCount });
  }

  async function startSync(_req, res) {
    const candidates = await loadSyncCandidates();
    requireNoRun();
    if (candidates.length === 0) {
      throw httpError(400, 'NOTHING_TO_SYNC', 'There are no sent invitations to check. Send some invitations first.');
    }
    requireBrowser();
    const { jobId } = jobs.startJob({
      type: 'sync',
      runner: (job) => runSync(candidates, job, automation),
    });
    res.status(202).json({ jobId });
  }

  router.get('/daily-count', requireDb, asyncRoute(dailyCount));
  router.post('/fetch', requireDb, asyncRoute(startSearch));
  router.post('/send', requireDb, asyncRoute(startSend));
  router.post('/sync', requireDb, asyncRoute(startSync));
  router.get('/stream/:jobId', (req, res) => jobs.subscribe(req.params.jobId, req, res));
  router.post('/resume/:jobId', (req, res) => res.json(jobs.resumeJob(req.params.jobId)));
  router.post('/abort/:jobId', (req, res) => res.json(jobs.abortJob(req.params.jobId)));

  return router;
}
