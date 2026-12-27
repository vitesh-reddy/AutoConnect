import { Place, Who } from '../people/Person.jsx';
import ProfileAvatar from '../people/ProfileAvatar.jsx';

export const DECISIONS = [
  { value: 'send', label: 'Send' },
  { value: 'later', label: 'Later' },
  { value: 'skip', label: 'Skip' },
];

/** One person in Review. `earlier` is the label of someone saved or skipped after an earlier search. */
export default function ReviewRow({ person, earlier, decision, disabled, noteRef, onNote, onDecide }) {
  const tags = [
    earlier,
    person.previousError && 'Failed before',
    decision.saved && decision.status !== 'send' && 'Saved',
  ].filter(Boolean);
  return (
    <li>
      <ProfileAvatar name={person.name} src={person.avatarUrl} />
      <Who person={person}>{person.degree && <small>{person.degree}</small>}</Who>
      <Place person={person} />
      <div className="mind">
        {tags.map((tag) => (
          <span className={`chip ${tag === 'Failed before' ? 'failed' : ''}`} key={tag}>
            {tag}
          </span>
        ))}
        {decision.status === 'skip' ? (
          <input
            ref={noteRef}
            className="box small"
            type="text"
            maxLength={500}
            aria-label={`Reason for skipping ${person.name}`}
            placeholder="Reason (optional)"
            value={decision.note || ''}
            onChange={(e) => onNote(e.target.value)}
          />
        ) : (
          person.mutualText && (
            <span className="mutual" title={person.mutualText}>
              {person.mutualText}
            </span>
          )
        )}
      </div>
      <div className="choice" role="group" aria-label={`Decision for ${person.name}`}>
        {DECISIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            className={value}
            data-writes
            aria-pressed={decision.status === value}
            disabled={disabled}
            onClick={() => onDecide(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </li>
  );
}
