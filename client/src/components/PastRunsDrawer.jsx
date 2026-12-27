import Dialog from './Dialog.jsx';
import RunSummary from './RunSummary.jsx';

export default function PastRunsDrawer({ isOpen, runs, loading, error, onClose }) {
  if (!isOpen) return null;
  return (
    <Dialog title="Past runs" onClose={onClose} drawer>
      {loading && <p className="quiet">Loading runs…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!loading && !error && runs.length === 0 && <p className="quiet">No runs yet. Each batch you send is listed here.</p>}
      {!loading && runs.length > 0 && (
        <ul role="list">
          {runs.map((run) => (
            <RunSummary key={run._id} run={run} />
          ))}
        </ul>
      )}
    </Dialog>
  );
}
