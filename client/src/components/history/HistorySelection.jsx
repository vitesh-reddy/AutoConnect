import { countOf } from '../../lib/format.js';
import { pickForLater, pickForSkip, pickSendable } from '../../lib/historyRows.js';
import { statusBreakdown } from '../../lib/historyText.js';

/** What can be done with the selected people. Each button counts, and hands over, only those it applies to. */
export default function HistorySelection({
  selected,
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
  const sendable = pickSendable(selected);
  const toLater = pickForLater(selected);
  const toSkip = pickForSkip(selected);
  const isRetry = sendable.length > 0 && sendable.every((item) => item.status === 'failed');
  const isUnskip = selected.every((item) => item.status === 'skipped');
  const isPartSendable = sendable.length > 0 && sendable.length < selected.length;
  const details = [isPartSendable && statusBreakdown(selected), hint, sendable.length > 0 && sendNote].filter(Boolean);
  // On a phone this bar opens over the checkbox just pressed, at the left. A second press must not change anything, so
  // each row starts with a button that asks first or only clears. The others have `keep-right`.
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
        {details.length > 0 && <p className="quiet small">{details.join(' ')}</p>}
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
        <button
          type="button"
          className="b keep-right"
          data-writes
          disabled={!canChange}
          onClick={() => onLater(toLater)}
        >
          Move {toLater.length} to Later
        </button>
      )}
      {sendable.length > 0 && clear}
      {sendable.length > 0 && (
        <button
          type="button"
          className="b go main-send"
          data-sends
          disabled={!canSend}
          onClick={() => onSend(sendable)}
        >
          {isRetry ? 'Retry' : 'Send'} {countOf(sendable.length, 'invite')}
        </button>
      )}
    </>
  );
}
