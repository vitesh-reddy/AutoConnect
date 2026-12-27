import { Profile } from '../models/Profile.js';
import { Run } from '../models/Run.js';
import { getOrCreateSettings } from '../models/Settings.js';
import { httpError } from '../utils/httpError.js';
import { createLogger } from '../utils/logger.js';
import { normalizeLinkedInUrl } from '../utils/normalizeUrl.js';
import {
  INVITED_STATUSES,
  extractProfileMeta,
  saveAsSkipped,
  saveForLater,
  saveUnlessInvited,
} from './profileDecisions.js';
import { normalizeSearchContext, searchContextFields } from './searchContext.js';

const log = createLogger('send');

const integerOr = (value, fallback) => (Number.isInteger(Number(value)) ? Number(value) : fallback);

/** The people to invite, each of them once. */
export function parseSelection(selectedProfiles) {
  if (!Array.isArray(selectedProfiles) || selectedProfiles.length === 0) {
    throw httpError(400, 'EMPTY_SELECTION', 'Select at least one profile before starting a send run.');
  }
  const people = new Map();
  for (const raw of selectedProfiles) {
    const profileUrl = normalizeLinkedInUrl(raw?.profileUrl);
    if (!profileUrl || people.has(profileUrl)) continue;
    people.set(profileUrl, { profileUrl, ...extractProfileMeta(raw) });
  }
  if (people.size === 0) {
    throw httpError(400, 'INVALID_SELECTION', 'No valid LinkedIn profile URLs in selectedProfiles.');
  }
  return [...people.values()];
}

/** An old Review tab can still list people who were invited since. They must never be visited again. */
export async function leaveOutInvited(people) {
  const invitedUrls = new Set(
    await Profile.distinct('profileUrl', {
      profileUrl: { $in: people.map(({ profileUrl }) => profileUrl) },
      status: { $in: INVITED_STATUSES },
    })
  );
  const targets = people.filter(({ profileUrl }) => !invitedUrls.has(profileUrl));
  if (targets.length === 0) {
    throw httpError(400, 'ALREADY_SENT', 'Everyone you selected has already been invited or is already connected.');
  }
  return { targets, alreadySentCount: invitedUrls.size };
}

/** Saves the Later and Skip choices that came with the send, and creates its run. */
export async function createSendRun({ people, targets, body }) {
  const { laterProfiles = [], skippedProfiles = [], searchContext = {}, fetchedCount = 0 } = body;
  const selectedUrls = new Set(people.map(({ profileUrl }) => profileUrl));
  const notSelected = (list) =>
    (Array.isArray(list) ? list : []).filter((raw) => {
      const profileUrl = normalizeLinkedInUrl(raw?.profileUrl);
      return profileUrl && !selectedUrls.has(profileUrl);
    });

  const [laterCount, skippedCount] = await Promise.all([
    saveForLater(notSelected(laterProfiles), searchContext),
    saveAsSkipped(notSelected(skippedProfiles), searchContext),
  ]);
  const settings = await getOrCreateSettings();
  const run = await Run.create({
    startedAt: new Date(),
    searchParams: { ...normalizeSearchContext(searchContext), maxFetch: integerOr(searchContext?.maxFetch, 50) },
    fetchedCount: integerOr(fetchedCount, 0),
    targetCount: targets.length,
    laterCount,
    skippedCount,
    status: 'running',
  });
  log.info('Created send run', { runId: String(run._id), targetCount: targets.length, laterCount, skippedCount });
  return { run, settings, laterCount, skippedCount };
}

/** What is stored for a person after the visit. Only `sentAt` counts toward the 24-hour limit. */
function outcomeFields({ state, errorReason, mayBeSent }, now) {
  switch (state) {
    case 'sent':
      return { status: 'sent', sentAt: now, errorReason: null };
    case 'already_pending':
      return { status: 'sent', errorReason: errorReason || 'Already pending on LinkedIn' };
    case 'already_connected':
      return { status: 'accepted', acceptedAt: now, errorReason: null };
    default:
      // If a retry finds an invitation that may have been sent Pending, it keeps the day it really went out.
      return { status: 'failed', errorReason: errorReason || 'Send failed', ...(mayBeSent && { sentAt: now }) };
  }
}

async function saveOutcome({ profile, ...outcome }, { runId, contextFields, counts }) {
  const { profileUrl } = profile;
  const fields = {
    ...extractProfileMeta(profile),
    ...contextFields,
    skipNote: '',
    ...outcomeFields(outcome, new Date()),
  };
  const counter = outcome.state === 'sent' ? 'sentCount' : fields.status === 'failed' ? 'failedCount' : null;
  if (counter) counts[counter]++;

  if (fields.status === 'failed') {
    await saveUnlessInvited(profileUrl, fields);
  } else {
    const isOlderInvite = outcome.state === 'already_pending';
    await Profile.updateOne(
      { profileUrl },
      { $set: fields, ...(isOlderInvite && { $setOnInsert: { sentAt: null } }) },
      { upsert: true }
    );
  }
  if (counter) await Run.updateOne({ _id: runId }, { $inc: { [counter]: 1 } });
}

/** Invites `targets` one by one, saves each result as it happens and announces how the run ended. */
export async function runSend(
  { run, settings, laterCount, skippedCount },
  { targets, searchContext },
  job,
  automation
) {
  const { signal, emit, requestManualAttention } = job;
  const runId = run._id;
  // Kept here as well, because a batch that throws never returns its own counts.
  const counts = { sentCount: 0, failedCount: 0 };
  const contextFields = searchContextFields(searchContext);

  let result;
  try {
    const { page } = await automation.getBrowserPage();
    result = await automation.runConnectBatch(
      page,
      { profiles: targets, minDelaySec: settings.minDelaySec, maxDelaySec: settings.maxDelaySec },
      {
        signal,
        emit,
        requestManualAttention,
        onProfileComplete: (outcome) => saveOutcome(outcome, { runId, contextFields, counts }),
      }
    );
  } catch (err) {
    result = {
      status: err.name === 'AbortError' || signal.aborted ? 'aborted' : 'failed',
      abortReason: err.message || 'Send run failed',
      ...counts,
    };
  }

  const { status, abortReason, sentCount, failedCount } = result;
  await Run.updateOne(
    { _id: runId },
    { $set: { completedAt: new Date(), status, abortReason: abortReason || null, sentCount, failedCount } }
  ).catch((err) => log.error('Could not save the final run result', { runId: String(runId), error: err }));
  if (status === 'completed') await automation.closeBrowser();

  emit('job_done', {
    type: 'send',
    status,
    runId: String(runId),
    summary: { sentCount, failedCount, laterCount, skippedCount, targetCount: targets.length },
    message: abortReason || `Run finished — ${sentCount} sent, ${failedCount} failed.`,
  });
}
