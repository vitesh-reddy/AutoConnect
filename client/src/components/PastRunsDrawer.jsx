import Dialog from './Dialog.jsx';
import Empty from './Empty.jsx';
import LoadingRows from './LoadingRows.jsx';
import RunSummary from './RunSummary.jsx';

export default function PastRunsDrawer({ isOpen, runs, loading, error, onClose }) {
  if (!isOpen) return null;
  return (
    <Dialog title="Past runs" onClose={onClose} drawer>
      {loading && (
        <>
          <p role="status">Loading runs…</p>
          <LoadingRows rows={6} />
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!loading && !error && runs.length === 0 && (
        <Empty title="No runs yet" text="Each batch you send is listed here." />
      )}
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
