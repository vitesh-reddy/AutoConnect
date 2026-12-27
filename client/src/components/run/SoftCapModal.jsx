import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { countOf } from '../../lib/format.js';
import Dialog from '../ui/Dialog.jsx';

/** Asks before a send goes over the daily limit. */
export default function SoftCapModal({ isOpen, selectedCount, onCancel, onProceed }) {
  const { dailyCount, runConfig } = useWorkbench();
  if (!isOpen) return null;
  const { sentLast24h } = dailyCount;
  return (
    <Dialog
      title={`This goes over your daily limit of ${countOf(runConfig.dailySoftLimit, 'invite')}`}
      onClose={onCancel}
    >
      <p>The limit counts the last 24 hours. You can send them anyway, or go back and choose fewer people.</p>
      <dl className="stack" style={{ '--gap': '4px' }}>
        <div className="split">
          <dt className="quiet">Sent in the last 24 hours</dt>
          <dd>{sentLast24h}</dd>
        </div>
        <div className="split">
          <dt className="quiet">In this batch</dt>
          <dd>{selectedCount}</dd>
        </div>
        <div className="split total">
          <dt>Total after sending</dt>
          <dd>{sentLast24h + selectedCount}</dd>
        </div>
      </dl>
      <div className="acts">
        <button type="button" className="b" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="b go" data-sends onClick={onProceed}>
          Send {countOf(selectedCount, 'invite')}
        </button>
      </div>
    </Dialog>
  );
}
