import { useEffect, useRef } from 'react';
import { hasLostFocus } from '../../hooks/usePageFocus.js';
import { formatDate, formatDateTime, formatSearchTag } from '../../lib/format.js';
import { isActionable } from '../../lib/historyRows.js';
import { Place, Who } from '../people/Person.jsx';
import ProfileAvatar from '../people/ProfileAvatar.jsx';

const STATES = { sent: 'Sent', accepted: 'Accepted', later: 'Later', skipped: 'Skipped', failed: 'Failed' };
/** Each button keeps its own column, so a sending button never stands where another one was just clicked. */
const COLUMNS = { 'Send invite': 'send', 'Retry invite': 'send', Later: 'later', Skip: 'skip' };

/** The skip note, edited in place: Enter or leaving the field saves it, Escape puts the saved text back. */
function SkipNote({ name, value, status, onChange, onSave, onRevert }) {
  const isReverting = useRef(false);
  return (
    <>
      <div className="noted">
        <input
          type="text"
          className={`box small ${status.error ? 'bad' : ''}`}
          maxLength={500}
          aria-label={`Reason for skipping ${name}`}
          aria-invalid={Boolean(status.error)}
          placeholder="Reason (optional)"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            if (!isReverting.current) onSave();
            isReverting.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            else if (e.key === 'Escape') {
              isReverting.current = true;
              onRevert();
              e.currentTarget.blur();
            }
          }}
        />
        {status.saved && <span className="quiet small">Saved</span>}
      </div>
      {status.error && (
        <p className="error small" role="alert">
          This note was not saved: {status.error}
        </p>
      )}
    </>
  );
}

function Origin({ item }) {
  const search = item.status !== 'failed' && formatSearchTag(item.searchContext);
  const text = item.errorReason || (search && `Found with ${search}`);
  if (!text) return null;
  return (
    <p className={item.status === 'failed' ? 'red' : ''} title={text}>
      {text}
    </p>
  );
}

/** One person in History. `actions` are the buttons on the right. The last button asks before it removes the person. */
export default function HistoryRow({
  item,
  date,
  isQueued,
  busyText,
  isPickable,
  isSelected,
  onSelect,
  note,
  actions,
  canChange,
  isConfirming,
  onAsk,
  onCancel,
  onRemove,
}) {
  const isShiftHeld = useRef(false);
  const askRef = useRef(null);
  const cancelRef = useRef(null);
  const wasConfirming = useRef(isConfirming);
  const isSkipped = item.status === 'skipped';
  const canEdit = isActionable(item) && !isQueued;
  const removeName = isSkipped ? 'Undo skip' : 'Remove';
  const question = isSkipped ? 'Undo skip and remove?' : 'Remove from History?';

  // The question replaces the button that opened it, and the button comes back after Cancel.
  useEffect(() => {
    if (wasConfirming.current === isConfirming) return;
    wasConfirming.current = isConfirming;
    if (isConfirming) cancelRef.current?.focus();
    else if (hasLostFocus()) askRef.current?.focus();
  }, [isConfirming]);

  const select = canEdit
    ? {
        checked: isSelected,
        onClick: (e) => {
          isShiftHeld.current = e.shiftKey;
        },
        onChange: () => {
          const useShift = isShiftHeld.current;
          isShiftHeld.current = false;
          onSelect(useShift);
        },
      }
    : null;

  return (
    <li className={isSelected ? 'picked' : ''}>
      {isPickable && (
        <span className="tickbox">
          {select && <input type="checkbox" aria-label={`Select ${item.name}`} {...select} />}
        </span>
      )}
      <ProfileAvatar name={item.name} src={item.avatarUrl} />
      <Who person={item} />
      <Place person={item} />
      <div className="state">
        <span className={`chip ${busyText ? '' : isQueued ? 'sent' : item.status}`}>
          {busyText || (isQueued ? 'In this run' : (STATES[item.status] ?? item.status))}
        </span>
        <span className="when" title={date ? formatDateTime(date) : undefined}>
          {formatDate(date)}
        </span>
      </div>
      <div className="why">{isSkipped ? <SkipNote name={item.name} {...note} /> : <Origin item={item} />}</div>
      {isPickable && canEdit && isConfirming && (
        <div
          className="asking"
          role="group"
          aria-label={question}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
          }}
        >
          <span>{question}</span>
          <button type="button" className="b small red" data-writes disabled={!canChange} onClick={onRemove}>
            {removeName}
          </button>
          <button type="button" className="b small" ref={cancelRef} onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
      {isPickable && canEdit && !isConfirming && (
        <div className="acts">
          {actions.map(({ name, sends, disabled, onClick }) => (
            <button
              key={name}
              type="button"
              className={`b small ${sends ? 'go' : ''}`}
              style={{ gridArea: COLUMNS[name] }}
              data-sends={sends}
              data-writes={sends ? undefined : true}
              disabled={disabled}
              onClick={onClick}
            >
              {name}
            </button>
          ))}
          <button type="button" className="b small" style={{ gridArea: 'remove' }} ref={askRef} onClick={onAsk}>
            {removeName}
          </button>
        </div>
      )}
    </li>
  );
}
