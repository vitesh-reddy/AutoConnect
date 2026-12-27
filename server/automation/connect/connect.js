import { createLogger } from '../../utils/logger.js';
import { interruptibleDelay, randomIntInclusive } from '../delay.js';
import { isWindowGone } from '../page.js';
import { UNCONFIRMED_OUTCOME, failed } from './outcomes.js';
import { visitProfile } from './visitProfile.js';

const log = createLogger('connect');

const STOPPED_REASON = 'Stopped by user';
const WINDOW_CLOSED_REASON = 'The browser window was closed before the run finished';

const shortMessage = (err) => err.message.split('\n')[0].slice(0, 200);

/**
 * Visits one person. `endReason` is set when the run cannot go on. Without an `outcome` that person was not tried,
 * and must not be saved as failed.
 */
async function tryVisit(page, profile, { signal, requestManualAttention, waitScale }) {
  const visit = {
    signal,
    requestManualAttention,
    waitScale,
    names: [],
    inviteTriggered: false,
    isUnconfirmed: false,
  };
  try {
    return { outcome: await visitProfile(page, profile, visit) };
  } catch (err) {
    let endReason = null;
    if (err.name === 'AbortError' || signal?.aborted) endReason = STOPPED_REASON;
    else if (await isWindowGone(page, err)) endReason = WINDOW_CLOSED_REASON;
    const { isUnconfirmed } = visit;
    if (endReason && !isUnconfirmed) return { endReason };

    log.warn('Profile visit broke off', { profileUrl: profile.profileUrl, isUnconfirmed, error: err.message });
    return { outcome: isUnconfirmed ? UNCONFIRMED_OUTCOME : failed(shortMessage(err)), endReason };
  }
}

/** Waits before the next person: as long as the settings say after an invitation, briefly when none was needed. */
async function waitForNext(state, nextProfileName, { minDelaySec, maxDelaySec, signal, emit, waitScale }) {
  const isShort = state === 'already_pending' || state === 'already_connected';
  const delaySec = isShort ? randomIntInclusive(2, 4) : randomIntInclusive(minDelaySec, maxDelaySec);
  log.debug('Waiting before next profile', { delaySec, nextProfileName, isShortSkip: isShort });
  const onTick = (remainingSec, totalDelaySec) => emit('delay_tick', { remainingSec, totalDelaySec, nextProfileName });
  await interruptibleDelay(delaySec, signal, onTick, 1000 * waitScale);
}

/**
 * Invites people one by one, without a note. Each result is saved through `onProfileComplete` before the wait for the
 * next person begins, so that a crash loses nothing. Only tests lower `waitScale`, which multiplies every wait.
 * @returns {Promise<{ status: string, abortReason: string|null, sentCount: number, failedCount: number }>}
 */
export async function runConnectBatch(
  page,
  { profiles, minDelaySec = 15, maxDelaySec = 45 },
  { signal, emit, requestManualAttention, onProfileComplete, waitScale = 1 }
) {
  const total = profiles.length;
  const counts = { sentCount: 0, failedCount: 0 };
  const end = (status, abortReason = null) => {
    log.info('Connect batch finished', { status, abortReason, ...counts });
    return { status, abortReason, ...counts };
  };
  log.info('Starting connect batch', { total, minDelaySec, maxDelaySec });

  for (const [i, profile] of profiles.entries()) {
    if (signal?.aborted) return end('aborted', STOPPED_REASON);
    if (page.isClosed()) return end('aborted', WINDOW_CLOSED_REASON);

    const { profileUrl, name } = profile;
    const report = (state, errorReason = null) =>
      emit('send_progress', { index: i + 1, total, profileUrl, name, state, errorReason, ...counts });
    report('visiting');

    const { outcome, endReason } = await tryVisit(page, profile, { signal, requestManualAttention, waitScale });
    if (!outcome) return end('aborted', endReason);

    const { state, mayBeSent = false } = outcome;
    const errorReason = outcome.errorReason || null;
    if (state === 'rate_limited') {
      log.warn('Weekly invitation limit detected — halting batch', { index: i + 1, total, name, profileUrl });
      report('failed', errorReason);
      return end('rate_limited', errorReason);
    }

    if (state === 'sent') counts.sentCount++;
    if (state === 'failed') counts.failedCount++;
    log.info('Profile processed', { index: i + 1, total, name, profileUrl, state, errorReason });

    try {
      await onProfileComplete({ profile, state, errorReason, mayBeSent });
    } catch (err) {
      // Sending more invitations that cannot be recorded would lose them.
      log.error('Could not save profile outcome — halting batch', { profileUrl, state, error: err.message });
      const result = state.replace('_', ' ');
      return end(
        'failed',
        `Stopped because the result for ${name || profileUrl} (${result}) could not be saved: ${shortMessage(err)}`
      );
    }
    report(state, errorReason);

    if (endReason) return end('aborted', endReason);
    if (i === total - 1) break;
    try {
      const next = { minDelaySec, maxDelaySec, signal, emit, waitScale };
      await waitForNext(state, profiles[i + 1].name, next);
    } catch (err) {
      if (err.name !== 'AbortError' && !signal?.aborted) throw err;
      return end('aborted', STOPPED_REASON);
    }
  }
  return end('completed');
}
