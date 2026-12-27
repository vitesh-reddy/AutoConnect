import { attentionText, syncAnnouncement, syncProgressView } from './connections.js';
import { countOf } from './format.js';
import { buildQueryPreview } from './queryPreview.js';
import { resultMessage } from './runResult.js';
import { batchRows, batchSize } from './runView.js';

/** One row per person of the send, or per outcome when only those are known. */
export function sendRows(run) {
  const { activeBatchProfiles, sendLog } = run;
  return batchRows({
    ...run,
    activeBatchProfiles: activeBatchProfiles.length > 0 ? activeBatchProfiles : sendLog.toReversed(),
  });
}

function sendTally(run) {
  const count = (state) => run.sendLog.filter((item) => item.state === state).length;
  const leftOut = sendRows(run).filter((row) => row.mark === 'open').length;
  return [
    [count('sent'), 'sent'],
    [count('failed'), 'failed'],
    [count('already_connected'), 'already connected'],
    [count('already_pending'), 'already invited'],
    [leftOut, 'left out'],
    [Math.max(0, batchSize(run) - run.sendLog.length - (run.sendProgress ? 0 : leftOut)), 'to go'],
  ]
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(', ');
}

function fetchSentence({ collected, target, page }) {
  if (page === 0) return 'Opening the browser.';
  if (collected >= target) return `${collected} found.`;
  // Progress arrives once a page has been read, and the next one is opened right after.
  return (
    `${collected} found so far, reading page ${page + 1}. ` +
    `It stops at ${countOf(target, 'person', 'people')}, or sooner if LinkedIn runs out.`
  );
}

/** How far the active run is, in a sentence. */
export function runSentence(run) {
  if (run.job.type === 'fetch') return fetchSentence(run.fetchProgress);
  if (run.job.type === 'sync')
    return run.syncProgress ? syncProgressView(run.syncProgress).people : 'Opening the browser.';
  return sendTally(run);
}

/** The same search as a heading, when the run was started for one. */
export function runQuery({ job, activeQuery, lastFetchPayload }) {
  const search = [activeQuery, lastFetchPayload].find((s) => s?.queryPreview && s.queryPreview === job.label);
  return search ? buildQueryPreview(search).title : '';
}

/** Told once at the start, at a pause and at the end. The countdown and the tallies are not announced. */
export function announcementFor({ job, needsAttention }, result, title) {
  if ((job ?? result)?.type === 'sync') return syncAnnouncement({ isSyncing: Boolean(job), needsAttention, result });
  if (job && needsAttention) return `Run paused. ${attentionText(needsAttention)}`;
  if (job) return job.type === 'fetch' ? 'The search is running.' : 'Invites are being sent.';
  return result ? [`${title}.`, resultMessage(result)].filter(Boolean).join(' ') : '';
}
