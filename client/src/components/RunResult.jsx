import { formatDateTime, runStatus, stopReason } from '../pages/lib/format.js';
import { countOf } from '../pages/lib/runView.js';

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

/** The outcome of a finished run in a few words. */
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

/** The last run: what came of it, when, and what to do next (`children`). */
export default function RunResult({ result, title, headingRef, query, children }) {
  const message = resultMessage(result);
  const ended = `${result.status === 'completed' ? 'Finished' : 'Ended'} ${formatDateTime(result.endedAt)}.`;
  return (
    <section className="panel" aria-label="Last run">
      <div>
        <h2 ref={headingRef} tabIndex={-1} data-lead>
          {title}
        </h2>
        {message && <p className={runStatus(result.status).isProblem ? 'error' : ''}>{message}</p>}
        <p className="hint">{[query && `${query}.`, ended].filter(Boolean).join(' ')}</p>
      </div>
      <div className="line">{children}</div>
    </section>
  );
}
