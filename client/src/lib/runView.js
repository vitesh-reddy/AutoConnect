import { attentionText } from './connections.js';

const SETTLED_MARK = { sent: 'sent', failed: 'failed', already_pending: 'pending', already_connected: 'connected' };

const isVisiting = (sendProgress) => sendProgress?.state === 'visiting';

/** Everyone in the batch this tab sent, in order, each with the mark that shows where they stand. */
export function batchRows({ activeBatchProfiles = [], sendLog = [], sendProgress, delayTick }) {
  const settled = new Map(sendLog.map((item) => [item.profileUrl, item]));
  const lastSettled = activeBatchProfiles.findLastIndex((person) => settled.has(person.profileUrl));
  const waiting = activeBatchProfiles.filter((person, i) => i > lastSettled && !settled.has(person.profileUrl));
  const current = isVisiting(sendProgress)
    ? waiting.find((person) => person.profileUrl === sendProgress.profileUrl)
    : delayTick && waiting.find((person) => person.name === delayTick.nextProfileName);

  return activeBatchProfiles.map((person, i) => {
    const outcome = settled.get(person.profileUrl);
    if (outcome) return { ...person, outcome, mark: SETTLED_MARK[outcome.state] };
    if (person === current) return { ...person, mark: 'now' };
    // The server leaves out people it already has as invited or connected, without a word about each one.
    return { ...person, mark: i < lastSettled ? 'open' : 'send' };
  });
}

/** How far a run is, for a plain progress bar. */
export function runShare(run) {
  const { job, sendLog = [], fetchProgress, syncProgress } = run;
  switch (job?.type) {
    case 'send':
      return { done: sendLog.length, total: batchSize(run) };
    case 'fetch':
      return { done: fetchProgress?.collected ?? 0, total: fetchProgress?.target ?? 0 };
    case 'sync':
      return { done: syncProgress?.settled ?? 0, total: syncProgress?.total ?? 0 };
    default:
      return { done: 0, total: 0 };
  }
}

export const countOf = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const peopleChecked = ({ settled, total }) => `${settled} of ${countOf(total, 'person', 'people')} checked`;

function runDetail({ job, reconnecting, fetchProgress, sendProgress, delayTick, syncProgress }) {
  if (reconnecting) return 'Reconnecting to the run.';
  if (fetchProgress && job.type === 'fetch') return `${fetchProgress.collected} of ${fetchProgress.target} so far.`;
  if (syncProgress && job.type === 'sync') return `${peopleChecked(syncProgress)}.`;
  if (sendProgress && job.type === 'send') {
    if (isVisiting(sendProgress)) return `Now inviting ${sendProgress.name}.`;
    if (delayTick) return `Next is ${delayTick.nextProfileName}, in ${countOf(delayTick.remainingSec, 'second')}.`;
    return `${sendProgress.index} of ${sendProgress.total} done.`;
  }
  return 'Opening the browser.';
}

/** Who a send is for: the number the server works through, or the batch before it has reported one. */
export const batchSize = ({ sendProgress, activeBatchProfiles }) =>
  sendProgress?.total ?? activeBatchProfiles?.length ?? 0;

const PAUSED_TITLE = {
  send: 'Sending is paused',
  fetch: 'The search is paused',
  sync: 'The sync is paused',
};

export function runTitle(run) {
  if (run.needsAttention) return PAUSED_TITLE[run.job?.type] ?? '';
  switch (run.job?.type) {
    case 'send': {
      const size = batchSize(run);
      return size > 0 ? `Sending ${countOf(size, 'invite')}` : 'Sending invites';
    }
    case 'fetch':
      return 'Finding people';
    case 'sync':
      return 'Checking your invites';
    default:
      return '';
  }
}

/** The run in one line: a bold title and a sentence that changes as it goes. */
export function runText(run) {
  const detail = run.needsAttention ? attentionText(run.needsAttention) : runDetail(run);
  return { title: `${runTitle(run)}.`, detail };
}

export const stopLabel = (type) => (type === 'sync' ? 'Stop sync' : 'Stop run');
