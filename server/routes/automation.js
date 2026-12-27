import express from 'express';
import { Profile } from '../models/Profile.js';
import { Run } from '../models/Run.js';
import { getOrCreateSettings } from '../models/Settings.js';
import { loadSyncCandidates, recordSync } from '../services/connectionSync.js';
import { createJobConflict, jobManager } from '../services/jobManager.js';
import { deduplicateProfiles } from '../services/deduplicate.js';
import {
  INVITED_STATUSES,
  extractProfileMeta,
  normalizeSearchContext,
  saveUnlessInvited,
  searchContextFields,
  upsertLaterProfiles,
  upsertSkippedProfiles,
} from '../services/profileDecisions.js';
import { getBrowserPage, getBrowserStatus, closeBrowser } from '../automation/browser.js';
import { runSearchFetch, buildSearchQuery } from '../automation/search.js';
import { runConnectBatch } from '../automation/connect.js';
import { runConnectionSync } from '../automation/sync.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';
import { createLogger } from '../utils/logger.js';
import { requireDb } from './requireDb.js';

const log = createLogger('route:automation');

const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_AUTOMATION = {
  getBrowserStatus,
  getBrowserPage,
  closeBrowser,
  runSearchFetch,
  runConnectBatch,
  runConnectionSync,
};

/** `stopReason` values of a search that was cut short but still returned the profiles it had found. */
const EARLY_STOPS = {
  aborted: { status: 'aborted', reason: 'Stopped before the search finished. ' },
  window_closed: { status: 'aborted', reason: 'The browser window was closed before the search finished. ' },
  interrupted: { status: 'failed', reason: 'The search stopped early because of a problem on LinkedIn. ' },
};

/** How many people LinkedIn showed, and how many of them the app does not have yet. */
function foundMessage({ totalScraped, freshProfiles }, isCutShort) {
  if (totalScraped === 0) return isCutShort ? 'Nobody had been found yet.' : 'LinkedIn showed nobody for this search.';
  const fresh = freshProfiles.length;
  if (totalScraped === 1) return `LinkedIn showed 1 person, who is ${fresh ? '' : 'not '}new.`;
  const newPart = fresh === totalScraped ? 'all of them' : fresh === 0 ? 'none of them' : `${fresh} of them`;
  return `LinkedIn showed ${totalScraped} people, ${newPart} new.`;
}

function parseOp(value, fallback) {
  if (value === undefined) return fallback;
  if (value === 'AND' || value === 'OR') return value;
  return null;
}

function sanitizeSearchParams(body = {}) {
  const company = String(body.company || '').trim();
  const location = String(body.location || '').trim();
  const role = String(body.role || '').trim();
  const mode = body.mode === undefined ? 'AND' : ['AND', 'OR', 'CUSTOM'].includes(body.mode) ? body.mode : null;
  const maxFetch = body.maxFetch === undefined ? 50 : Number(body.maxFetch);

  if (!company && !location && !role) {
    return { error: 'Enter at least one of Company, Location, or Role.' };
  }
  if (!mode) {
    return { error: 'Mode must be "AND", "OR", or "CUSTOM".' };
  }
  const legacyOp = mode === 'OR' ? 'OR' : 'AND';
  const companyLocationOp = parseOp(body.companyLocationOp, legacyOp);
  const locationRoleOp = parseOp(body.locationRoleOp, legacyOp);

  if (!companyLocationOp || !locationRoleOp) {
    return { error: 'Operators must be "AND" or "OR".' };
  }
  if (!Number.isInteger(maxFetch) || maxFetch < 1 || maxFetch > 150) {
    return { error: 'maxFetch must be an integer between 1 and 150.' };
  }

  const built = buildSearchQuery({
    company,
    location,
    role,
    mode: legacyOp,
    companyLocationOp,
    locationRoleOp,
  });

  return {
    value: {
      company,
      location,
      role,
      mode: built.mode,
      companyLocationOp: built.companyLocationOp,
      locationRoleOp: built.locationRoleOp,
      queryPreview: built.queryPreview,
      maxFetch,
    },
  };
}

/** `jobs` and `automation` are replaceable so tests can run the real routes without Chromium. */
export function createAutomationRouter({ jobs = jobManager, automation = {} } = {}) {
  const { getBrowserStatus, getBrowserPage, closeBrowser, runSearchFetch, runConnectBatch, runConnectionSync } = {
    ...DEFAULT_AUTOMATION,
    ...automation,
  };
  const router = express.Router();

  router.get('/daily-count', requireDb, async (_req, res, next) => {
    try {
      const settings = await getOrCreateSettings();
      const since = new Date(Date.now() - DAY_MS);
      const sentLast24h = await Profile.countDocuments({
        // Someone who accepted within the day still used up one of the day's invitations.
        status: { $in: INVITED_STATUSES },
        sentAt: { $gte: since },
      });
      res.json({ sentLast24h, dailySoftLimit: settings.dailySoftLimit });
    } catch (err) {
      next(err);
    }
  });

  router.post('/fetch', requireDb, (req, res, next) => {
    try {
      const parsed = sanitizeSearchParams(req.body);
      if (parsed.error) {
        return res.status(400).json({ error: parsed.error, code: 'INVALID_SEARCH' });
      }
      const searchParams = parsed.value;

      const browserStatus = getBrowserStatus();
      if (!browserStatus.ready) {
        return res.status(500).json({
          error: 'Playwright Chromium is not installed. Run "npm run ensure:browser" from the repo root.',
          code: 'BROWSER_NOT_INSTALLED',
        });
      }

      const { jobId } = jobs.startJob({
        type: 'fetch',
        runner: async ({ signal, emit, requestManualAttention }) => {
          let fetchCompleted = false;
          let browserClosed = false;
          try {
            emit('fetch_progress', { collected: 0, target: searchParams.maxFetch, page: 0 });
            const { page } = await getBrowserPage();
            const { profiles, stopReason } = await runSearchFetch(page, searchParams, {
              signal,
              emit,
              requestManualAttention,
            });
            const earlyStop = EARLY_STOPS[signal.aborted ? 'aborted' : stopReason];
            fetchCompleted = !earlyStop;
            const deduped = await deduplicateProfiles(profiles);
            if (fetchCompleted) {
              browserClosed = true;
              await closeBrowser();
            }
            emit('fetch_complete', deduped);
            emit('job_done', {
              type: 'fetch',
              status: earlyStop?.status ?? 'completed',
              summary: {
                freshCount: deduped.freshProfiles.length,
                previouslyLaterCount: deduped.previouslyLater.length,
                previouslySkippedCount: deduped.previouslySkipped.length,
                alreadySentCount: deduped.alreadySentCount,
                totalScraped: deduped.totalScraped,
              },
              message: `${earlyStop?.reason ?? ''}${foundMessage(deduped, Boolean(earlyStop))}`,
            });
          } finally {
            if (fetchCompleted && !browserClosed) {
              await closeBrowser();
            }
          }
        },
      });

      res.status(202).json({ jobId });
    } catch (err) {
      next(err);
    }
  });

  router.post('/send', requireDb, async (req, res, next) => {
    try {
      const {
        selectedProfiles = [],
        laterProfiles = [],
        skippedProfiles = [],
        searchContext = {},
        fetchedCount = 0,
      } = req.body || {};

      if (!Array.isArray(selectedProfiles) || selectedProfiles.length === 0) {
        return res.status(400).json({
          error: 'Select at least one profile before starting a send run.',
          code: 'EMPTY_SELECTION',
        });
      }

      const normalizedSelected = [];
      const seen = new Set();
      for (const raw of selectedProfiles) {
        const profileUrl = normalizeLinkedInUrl(raw?.profileUrl);
        if (!profileUrl || seen.has(profileUrl)) continue;
        seen.add(profileUrl);
        normalizedSelected.push({
          profileUrl,
          ...extractProfileMeta(raw),
        });
      }

      if (normalizedSelected.length === 0) {
        return res.status(400).json({
          error: 'No valid LinkedIn profile URLs in selectedProfiles.',
          code: 'INVALID_SELECTION',
        });
      }

      // Check concurrency lock and browser availability BEFORE mutating MongoDB or creating a Run.
      if (jobs.getActiveJobSummary()) throw createJobConflict();

      const browserStatus = getBrowserStatus();
      if (!browserStatus.ready) {
        return res.status(500).json({
          error: 'Playwright Chromium is not installed. Run "npm run ensure:browser" from the repo root.',
          code: 'BROWSER_NOT_INSTALLED',
        });
      }

      // Prevent any overlapping URL in later/skipped arrays from overwriting a profile being sent.
      const dedupeAgainstSelected = (arr) =>
        Array.isArray(arr)
          ? arr.filter((raw) => {
              const u = normalizeLinkedInUrl(raw?.profileUrl);
              return u && !seen.has(u);
            })
          : [];

      // An old Review tab can still list people who were invited since. Never visit them again.
      const invitedUrls = new Set(
        await Profile.distinct('profileUrl', { profileUrl: { $in: [...seen] }, status: { $in: INVITED_STATUSES } })
      );
      const targets = normalizedSelected.filter((p) => !invitedUrls.has(p.profileUrl));
      if (targets.length === 0) {
        return res.status(400).json({
          error: 'Everyone you selected has already been invited or is already connected.',
          code: 'ALREADY_SENT',
        });
      }

      const cleanContext = normalizeSearchContext(searchContext);
      const contextFields = searchContextFields(searchContext);

      const prepareRun = async () => {
        const [laterCount, skippedCount] = await Promise.all([
          upsertLaterProfiles(dedupeAgainstSelected(laterProfiles), searchContext),
          upsertSkippedProfiles(dedupeAgainstSelected(skippedProfiles), searchContext),
        ]);
        const settings = await getOrCreateSettings();
        const run = await Run.create({
          startedAt: new Date(),
          searchParams: {
            ...cleanContext,
            maxFetch: Number.isInteger(Number(searchContext?.maxFetch)) ? Number(searchContext.maxFetch) : 50,
          },
          fetchedCount: Number.isInteger(Number(fetchedCount)) ? Number(fetchedCount) : 0,
          targetCount: targets.length,
          laterCount,
          skippedCount,
          status: 'running',
        });
        log.info('Created send run', { runId: String(run._id), targetCount: targets.length, laterCount, skippedCount });
        return { run, settings, laterCount, skippedCount };
      };

      // startJob takes the lock and calls the runner in the same tick, so only the request that won
      // the lock writes anything. Saving first let two quick clicks both store their decisions.
      let preparation;
      const { jobId } = jobs.startJob({
        type: 'send',
        runner: async ({ signal, emit, requestManualAttention }) => {
          preparation = prepareRun();
          const { run, settings, laterCount, skippedCount } = await preparation;

          // Kept here as well, because a batch that throws never returns its own counts.
          const settled = { sentCount: 0, failedCount: 0 };
          let result = { status: 'failed', abortReason: 'Unexpected exit', ...settled };
          try {
            const { page } = await getBrowserPage();
            result = await runConnectBatch(
              page,
              {
                profiles: targets,
                minDelaySec: settings.minDelaySec,
                maxDelaySec: settings.maxDelaySec,
              },
              {
                signal,
                emit,
                requestManualAttention,
                onProfileComplete: async ({ profile, state, errorReason, mayBeSent }) => {
                  const now = new Date();
                  const updateFields = {
                    ...extractProfileMeta(profile),
                    ...contextFields,
                    skipNote: '',
                  };
                  const setOnInsert = {};
                  const runInc = {};

                  if (state === 'sent') {
                    updateFields.status = 'sent';
                    updateFields.sentAt = now;
                    updateFields.errorReason = null;
                    runInc.sentCount = 1;
                    settled.sentCount++;
                  } else if (state === 'already_pending') {
                    // Preserve existing sentAt if present; otherwise keep null so historical pending invites don't inflate 24h cap.
                    updateFields.status = 'sent';
                    updateFields.errorReason = errorReason || 'Already pending on LinkedIn';
                    setOnInsert.sentAt = null;
                  } else if (state === 'already_connected') {
                    updateFields.status = 'accepted';
                    updateFields.acceptedAt = now;
                    updateFields.errorReason = null;
                  } else {
                    updateFields.status = 'failed';
                    updateFields.errorReason = errorReason || 'Send failed';
                    // If a retry finds this invitation Pending, it keeps the day it really went out.
                    if (mayBeSent) updateFields.sentAt = now;
                    runInc.failedCount = 1;
                    settled.failedCount++;
                  }

                  if (updateFields.status === 'failed') {
                    await saveUnlessInvited(profile.profileUrl, updateFields);
                  } else {
                    const updateDoc = { $set: updateFields };
                    if (Object.keys(setOnInsert).length > 0) {
                      updateDoc.$setOnInsert = setOnInsert;
                    }
                    await Profile.updateOne({ profileUrl: profile.profileUrl }, updateDoc, { upsert: true });
                  }

                  if (Object.keys(runInc).length > 0) {
                    await Run.updateOne({ _id: run._id }, { $inc: runInc });
                  }
                },
              }
            );
          } catch (err) {
            result = {
              status: err.name === 'AbortError' || signal.aborted ? 'aborted' : 'failed',
              abortReason: err.message || 'Send run failed',
              ...settled,
            };
          } finally {
            await Run.updateOne(
              { _id: run._id },
              {
                $set: {
                  completedAt: new Date(),
                  status: result.status,
                  abortReason: result.abortReason || null,
                  sentCount: result.sentCount,
                  failedCount: result.failedCount,
                },
              }
            ).catch((err) => log.error('Could not save the final run result', { runId: String(run._id), error: err }));

            if (result.status === 'completed') {
              await closeBrowser();
            }
          }

          emit('job_done', {
            type: 'send',
            status: result.status,
            runId: String(run._id),
            summary: {
              sentCount: result.sentCount,
              failedCount: result.failedCount,
              laterCount,
              skippedCount,
              targetCount: targets.length,
            },
            message: result.abortReason || `Run finished — ${result.sentCount} sent, ${result.failedCount} failed.`,
          });
        },
      });

      const { run } = await preparation;
      res.status(202).json({ jobId, runId: String(run._id), alreadySentCount: invitedUrls.size });
    } catch (err) {
      next(err);
    }
  });

  router.post('/sync', requireDb, async (_req, res, next) => {
    try {
      const candidates = await loadSyncCandidates();
      if (jobs.getActiveJobSummary()) throw createJobConflict();
      if (candidates.length === 0) {
        return res.status(400).json({
          error: 'There are no sent invitations to check. Send some invitations first.',
          code: 'NOTHING_TO_SYNC',
        });
      }
      if (!getBrowserStatus().ready) {
        return res.status(500).json({
          error: 'Playwright Chromium is not installed. Run "npm run ensure:browser" from the repo root.',
          code: 'BROWSER_NOT_INSTALLED',
        });
      }

      const { jobId } = jobs.startJob({
        type: 'sync',
        runner: async ({ signal, emit, requestManualAttention }) => {
          emit('sync_progress', { stage: 'invitations', read: 0, settled: 0, total: candidates.length });
          const { page } = await getBrowserPage();
          const { onPending, onAccepted, finish } = recordSync(candidates, emit);
          const result = await finish(
            await runConnectionSync(
              page,
              { candidates },
              { signal, emit, requestManualAttention, onPending, onAccepted }
            )
          );
          if (result.status === 'completed') await closeBrowser();
          emit('job_done', result);
        },
      });

      res.status(202).json({ jobId });
    } catch (err) {
      next(err);
    }
  });

  router.get('/stream/:jobId', (req, res) => {
    jobs.subscribe(req.params.jobId, req, res);
  });

  router.post('/resume/:jobId', (req, res, next) => {
    try {
      res.json(jobs.resumeJob(req.params.jobId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/abort/:jobId', (req, res, next) => {
    try {
      res.json(jobs.abortJob(req.params.jobId));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
