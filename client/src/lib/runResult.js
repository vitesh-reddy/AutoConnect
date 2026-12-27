import { countOf, stopReason } from './format.js';

const FINISHED = { fetch: 'Search finished', send: 'Run finished', sync: 'Connections checked' };
const STOPPED = { fetch: 'Search', send: 'Run', sync: 'Sync' };

function sendTitle({ summary }, sendLog) {
  const logged = (state) => sendLog.filter((item) => item.state === state).length;
  const sent = summary?.sentCount ?? logged('sent');
  // A run that a LinkedIn limit ends logs one more failure than its summary counts.
  const failed = Math.max(summary?.failedCount ?? 0, logged('failed'));
  return [sent > 0 ? `${countOf(sent, 'invite')} sent` : 'No invites sent', failed > 0 && `${failed} failed`]
    .filter(Boolean)
    .join(', ');
}

export function resultTitle(result, sendLog) {
  const { type, status, summary } = result;
  if (type === 'send') return sendTitle(result, sendLog);
  if (status !== 'completed') {
    const found = type === 'fetch' && summary?.freshCount;
    return `${STOPPED[type]} stopped${found ? `, ${countOf(found, 'new person', 'new people')} found` : ' before it finished'}`;
  }
  if (type !== 'fetch' || !Number.isInteger(summary?.freshCount)) return FINISHED[type];
  const { freshCount, totalScraped = freshCount } = summary;
  if (freshCount === 0) return 'Nobody new found';
  return freshCount === totalScraped
    ? `${countOf(freshCount, 'person', 'people')} found`
    : `${countOf(freshCount, 'new person', 'new people')} found`;
}

/** What the server said about it, without the numbers that `resultTitle` already gives. */
export const resultMessage = ({ message }) =>
  stopReason(message).replace(/^Run finished \u2014 \d+ sent, \d+ failed\.\s*/, '');
