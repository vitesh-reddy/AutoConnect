import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';
import Dialog from '../ui/Dialog.jsx';
import Empty from '../ui/Empty.jsx';
import LoadingRows from '../ui/LoadingRows.jsx';
import RunSummary from './RunSummary.jsx';

/** The latest runs, read again each time it opens. Render it only while it is open. */
export default function PastRunsDrawer({ onClose }) {
  const [runs, setRuns] = useState(null); // null while they load
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .listRuns(25)
      .then(({ items }) => setRuns(items || []))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <Dialog title="Past runs" onClose={onClose} drawer>
      {!runs && !error && (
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
      {runs?.length === 0 && <Empty title="No runs yet" text="Each batch you send is listed here." />}
      {runs?.length > 0 && (
        <ul role="list">
          {runs.map((run) => (
            <RunSummary key={run._id} run={run} />
          ))}
        </ul>
      )}
    </Dialog>
  );
}
