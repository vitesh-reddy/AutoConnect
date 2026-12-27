import { outcomeTime } from '../../lib/outcomeTimes.js';
import { Who } from '../people/Person.jsx';
import ProfileAvatar from '../people/ProfileAvatar.jsx';
import SkipList from '../ui/SkipList.jsx';

const OUTCOME = {
  sent: { text: 'Sent', look: 'sent' },
  already_pending: { text: 'Already invited' },
  already_connected: { text: 'Already connected', look: 'accepted' },
  failed: { text: 'Failed', look: 'failed' },
};

const clockTime = (date) => date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function currentStep({ needsAttention, reconnecting, delayTick, sendProgress }) {
  if (needsAttention) return 'Paused';
  if (reconnecting) return 'Reconnecting';
  if (sendProgress?.state === 'visiting') return 'Inviting now';
  return `Next, in ${delayTick.remainingSec} s`;
}

/** Where one person's invite stands: { text, look, reason }. */
function standing({ mark, outcome }, run) {
  if (mark === 'open') return { text: 'Left out', reason: 'Already invited or connected' };
  if (mark === 'now') return { text: currentStep(run), look: 'now' };
  if (!outcome) return { text: 'Waiting' };
  // For somebody already invited the server's reason only repeats the state.
  const reason = outcome.state === 'already_pending' ? '' : outcome.errorReason;
  return { ...(OUTCOME[outcome.state] ?? { text: outcome.state }), reason };
}

/** The people of a send, in order. `rows` comes from `batchRows`. */
export default function RunPeople({ rows, run, label }) {
  return (
    <SkipList>
      <ul role="list" aria-label={label} className="people plain sending">
        {rows.map((row) => {
          const { text, look = '', reason } = standing(row, run);
          const time = outcomeTime(row.outcome);
          return (
            <li key={row.profileUrl}>
              <ProfileAvatar name={row.name} src={row.avatarUrl} />
              <Who person={row} />
              <div className="state">
                <span className={`chip ${look}`}>{text}</span> {time && <span className="when">{clockTime(time)}</span>}
              </div>
              <div className="why">{reason && <p className={look === 'failed' ? 'red' : ''}>{reason}</p>}</div>
            </li>
          );
        })}
      </ul>
    </SkipList>
  );
}
