import express from 'express';
import { getDbState } from '../config/db.js';
import { Profile } from '../models/Profile.js';
import { Run } from '../models/Run.js';
import { getOrCreateSettings } from '../models/Settings.js';
import { jobManager } from '../services/jobManager.js';
import { deduplicateProfiles } from '../services/deduplicate.js';
import { getBrowserPage, getBrowserStatus, closeBrowser } from '../automation/browser.js';
import { runSearchFetch, buildSearchQuery } from '../automation/search.js';
import { runConnectBatch } from '../automation/connect.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';

const DAY_MS = 24 * 60 * 60 * 1000;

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

function normalizeSearchContext(ctx = {}) {
  const company = String(ctx.company || '').trim();
  const location = String(ctx.location || '').trim();
  const role = String(ctx.role || '').trim();
  const legacyOp = ctx.mode === 'OR' ? 'OR' : 'AND';
  const companyLocationOp = ctx.companyLocationOp === 'OR' || ctx.companyLocationOp === 'AND' ? ctx.companyLocationOp : legacyOp;
  const locationRoleOp = ctx.locationRoleOp === 'OR' || ctx.locationRoleOp === 'AND' ? ctx.locationRoleOp : legacyOp;
  const built = buildSearchQuery({
    company,
    location,
    role,
    mode: legacyOp,
    companyLocationOp,
    locationRoleOp,
  });
  return {
    company,
    location,
    role,
    mode: built.mode,
    companyLocationOp: built.companyLocationOp,
    locationRoleOp: built.locationRoleOp,
    queryPreview: built.queryPreview,
  };
}

function extractProfileMeta(raw = {}) {
  return {
    name: String(raw.name || 'Unknown').trim() || 'Unknown',
    headline: String(raw.headline || '').trim(),
    company: String(raw.company || '').trim(),
    location: String(raw.location || '').trim(),
    avatarUrl: String(raw.avatarUrl || '').trim(),
    degree: String(raw.degree || '').trim(),
    isVerified: Boolean(raw.isVerified),
    snippet: String(raw.snippet || '').trim(),
    mutualText: String(raw.mutualText || '').trim(),
    mutualAvatars: Array.isArray(raw.mutualAvatars) ? raw.mutualAvatars.slice(0, 3) : [],
  };
}

export async function upsertLaterProfiles(laterProfiles = [], searchContext = {}) {
  let savedCount = 0;
  const cleanCtx = normalizeSearchContext(searchContext);
  for (const raw of laterProfiles) {
    const profileUrl = normalizeLinkedInUrl(raw.profileUrl);
    if (!profileUrl) continue;

    await Profile.updateOne(
      { profileUrl },
      {
        $set: {
          ...extractProfileMeta(raw),
          status: 'later',
          skipNote: '',
          searchContext: cleanCtx,
          errorReason: null,
        },
      },
      { upsert: true }
    );
    savedCount++;
  }
  return savedCount;
}

export async function upsertSkippedProfiles(skippedProfiles = [], searchContext = {}) {
  let savedCount = 0;
  const cleanCtx = normalizeSearchContext(searchContext);
  for (const raw of skippedProfiles) {
    const profileUrl = normalizeLinkedInUrl(raw.profileUrl);
    if (!profileUrl) continue;
    const skipNote = String(raw.skipNote || '').trim().slice(0, 500);

    await Profile.updateOne(
      { profileUrl },
      {
        $set: {
          ...extractProfileMeta(raw),
          status: 'skipped',
          skipNote,
          searchContext: cleanCtx,
          errorReason: null,
        },
      },
      { upsert: true }
    );
    savedCount++;
  }
  return savedCount;
}

export function createAutomationRouter() {
  const router = express.Router();

  const requireDb = (_req, res, next) => {
    if (getDbState() !== 'connected') {
      return res.status(503).json({
        error: 'MongoDB Atlas is disconnected. Check MONGODB_URI and restart the server.',
        code: 'DB_DISCONNECTED',
      });
    }
    next();
  };

  router.get('/daily-count', requireDb, async (_req, res, next) => {
    try {
      const settings = await getOrCreateSettings();
      const since = new Date(Date.now() - DAY_MS);
      const sentLast24h = await Profile.countDocuments({
        status: 'sent',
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

      const { jobId } = jobManager.startJob({
        type: 'fetch',
        runner: async ({ signal, emit, requestManualAttention }) => {
          let fetchCompleted = false;
          try {
            emit('fetch_progress', { collected: 0, target: searchParams.maxFetch, page: 0 });
            const { page } = await getBrowserPage();
            const { profiles } = await runSearchFetch(page, searchParams, {
              signal,
              emit,
              requestManualAttention,
            });
            fetchCompleted = !signal.aborted;
            const deduped = await deduplicateProfiles(profiles);
            await closeBrowser();
            emit('fetch_complete', deduped);
            emit('job_done', {
              type: 'fetch',
              status: signal.aborted ? 'aborted' : 'completed',
              summary: {
                freshCount: deduped.freshProfiles.length,
                previouslyLaterCount: deduped.previouslyLater.length,
                previouslySkippedCount: deduped.previouslySkipped.length,
                alreadySentCount: deduped.alreadySentCount,
                totalScraped: deduped.totalScraped,
              },
              message: `Fetched ${deduped.totalScraped} profiles (${deduped.freshProfiles.length} new).`,
            });
          } finally {
            if (fetchCompleted) {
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
        const profileUrl = normalizeLinkedInUrl(raw.profileUrl);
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

      // Check concurrency lock before mutating DB or creating a Run document.
      if (jobManager.getActiveJobSummary()) {
        return res.status(409).json({
          error: 'Another browser run is already active. Wait for it to finish or click Stop Run.',
          code: 'JOB_CONFLICT',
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

      const [laterCount, skippedCount] = await Promise.all([
        upsertLaterProfiles(dedupeAgainstSelected(laterProfiles), searchContext),
        upsertSkippedProfiles(dedupeAgainstSelected(skippedProfiles), searchContext),
      ]);
      const settings = await getOrCreateSettings();

      const cleanContext = normalizeSearchContext(searchContext);

      const browserStatus = getBrowserStatus();
      if (!browserStatus.ready) {
        return res.status(500).json({
          error: 'Playwright Chromium is not installed. Run "npm run ensure:browser" from the repo root.',
          code: 'BROWSER_NOT_INSTALLED',
        });
      }

      const run = await Run.create({
        startedAt: new Date(),
        searchParams: {
          ...cleanContext,
          maxFetch: Number.isInteger(Number(searchContext.maxFetch)) ? Number(searchContext.maxFetch) : 50,
        },
        fetchedCount: Number.isInteger(Number(fetchedCount)) ? Number(fetchedCount) : 0,
        targetCount: normalizedSelected.length,
        laterCount,
        skippedCount,
        status: 'running',
      });

      let startedJob;
      try {
        startedJob = jobManager.startJob({
          type: 'send',
          runner: async ({ signal, emit, requestManualAttention }) => {
            let result = { status: 'failed', abortReason: 'Unexpected exit', sentCount: 0, failedCount: 0 };
            try {
              const { page } = await getBrowserPage();
              result = await runConnectBatch(
                page,
                {
                  profiles: normalizedSelected,
                  minDelaySec: settings.minDelaySec,
                  maxDelaySec: settings.maxDelaySec,
                },
                {
                  signal,
                  emit,
                  requestManualAttention,
                  onProfileComplete: async ({ profile, state, errorReason }) => {
                    const now = new Date();
                    const updateFields = {
                      ...extractProfileMeta(profile),
                      searchContext: cleanContext,
                      skipNote: '',
                    };
                    const setOnInsert = {};
                    const runInc = {};

                    if (state === 'sent') {
                      updateFields.status = 'sent';
                      updateFields.sentAt = now;
                      updateFields.errorReason = null;
                      runInc.sentCount = 1;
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
                      runInc.failedCount = 1;
                    }

                    const updateDoc = { $set: updateFields };
                    if (Object.keys(setOnInsert).length > 0) {
                      updateDoc.$setOnInsert = setOnInsert;
                    }

                    await Profile.updateOne(
                      { profileUrl: profile.profileUrl },
                      updateDoc,
                      { upsert: true }
                    );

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
                sentCount: result.sentCount,
                failedCount: result.failedCount,
              };
            } finally {
              await Run.updateOne(
                { _id: run._id },
                {
                  $set: {
                    completedAt: new Date(),
                    status: result.status,
                    abortReason: result.abortReason || null,
                  },
                }
              ).catch(() => {});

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
                targetCount: normalizedSelected.length,
              },
              message: result.abortReason || `Run finished — ${result.sentCount} sent, ${result.failedCount} failed.`,
            });
          },
        });
      } catch (startErr) {
        await Run.deleteOne({ _id: run._id }).catch(() => {});
        throw startErr;
      }

      const { jobId } = startedJob;
      res.status(202).json({ jobId, runId: String(run._id) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/stream/:jobId', (req, res) => {
    jobManager.subscribe(req.params.jobId, req, res);
  });

  router.post('/resume/:jobId', (req, res, next) => {
    try {
      res.json(jobManager.resumeJob(req.params.jobId));
    } catch (err) {
      next(err);
    }
  });

  router.post('/abort/:jobId', (req, res, next) => {
    try {
      res.json(jobManager.abortJob(req.params.jobId));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
