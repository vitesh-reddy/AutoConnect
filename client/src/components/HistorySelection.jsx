import { countOf } from '../pages/lib/runView.js';

/** What can be done with the selected people. Each button counts only the people it applies to. */
export default function HistorySelection({
  selected,
  sendable,
  toLater,
  toSkip,
  breakdown,
  hint,
  sendNote,
  canChange,
  canSend,
  onSend,
  onLater,
  onSkip,
  onRemove,
  onClear,
}) {
  const isRetry = sendable.length > 0 && sendable.every((item) => item.status === 'failed');
  const isUnskip = selected.every((item) => item.status === 'skipped');
  // On a phone this bar opens over the checkbox that was just pressed, at the left. Pressing it again must not change
  // anything, so each row of the bar starts with a button that asks first or only clears (`keep-right` for the others).
  const clear = (
    <button type="button" className="b" onClick={onClear}>
      Clear selection
    </button>
  );
  return (
    <>
      <div className="sum">
        <p>
          <b>{selected.length} selected</b>
        </p>
        {(breakdown || hint || sendNote) && (
          <p className="quiet small">{[breakdown, hint, sendable.length > 0 && sendNote].filter(Boolean).join(' ')}</p>
        )}
      </div>
      {sendable.length === 0 && clear}
      <button type="button" className="b red" disabled={!canChange} onClick={onRemove}>
        {isUnskip ? `Undo ${countOf(selected.length, 'skip')}` : `Remove ${selected.length}`}
      </button>
      {toSkip.length > 0 && (
        <button type="button" className="b" disabled={!canChange} onClick={onSkip}>
          Skip {toSkip.length}
        </button>
      )}
      {toLater.length > 0 && (
        <button type="button" className="b keep-right" data-writes disabled={!canChange} onClick={onLater}>
          Move {toLater.length} to Later
        </button>
      )}
      {sendable.length > 0 && clear}
      {sendable.length > 0 && (
        <button type="button" className="b go main-send" data-sends disabled={!canSend} onClick={onSend}>
          {isRetry ? 'Retry' : 'Send'} {countOf(sendable.length, 'invite')}
        </button>
      )}
    </>
  );
}
