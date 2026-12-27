import { Link } from 'react-router-dom';
import { runQuery, runSentence, sendRows } from '../../lib/activityText.js';
import { syncProgressView } from '../../lib/connections.js';
import { countOf } from '../../lib/format.js';
import { runTitle } from '../../lib/runView.js';
import { RunPanel } from '../run/RunPanel.jsx';
import RunPeople from '../run/RunPeople.jsx';

const STOP_NOTE = {
  fetch: 'Nothing is sent during a search.',
  sync: 'What is found so far is already saved.',
};

/** What happens this second. A search and a sync say it in their own sentence. */
function NowLine({ run: { job, reconnecting, sendProgress, delayTick, sendLog } }) {
  if (reconnecting) return <p className="now">Reconnecting to the run.</p>;
  if (job.type !== 'send') return null;
  if (sendProgress?.state === 'visiting') {
    return (
      <p className="now">
        Inviting <b>{sendProgress.name}</b> now
      </p>
    );
  }
  if (delayTick) {
    return (
      <p className="now">
        Next invite in <b>{countOf(delayTick.remainingSec, 'second')}</b>, to <b>{delayTick.nextProfileName}</b>
      </p>
    );
  }
  if (!sendProgress) return <p className="now">Opening the browser.</p>;
  return sendLog.length >= sendProgress.total && <p className="now">Finishing the run.</p>;
}

/** The active run. `isFromReview`: its people stay in Review until it ends. */
export default function RunNow({ run, isFromReview, actions, headingRef }) {
  const { type } = run.job;
  const checking = run.syncProgress && syncProgressView(run.syncProgress);
  return (
    <>
      <RunPanel
        headingRef={headingRef}
        leads
        title={runTitle(run)}
        query={runQuery(run)}
        sentence={runSentence(run)}
        detail={checking && `${checking.title}, ${checking.rows}.`}
        note={isFromReview ? 'Stopping keeps everyone not yet invited in Review.' : STOP_NOTE[type]}
        actions={actions}
      >
        <NowLine run={run} />
      </RunPanel>
      {type === 'sync' && (
        <p>
          <Link to="/connections">Open Connections</Link>
        </p>
      )}
      {type === 'send' && <RunPeople rows={sendRows(run)} run={run} label="People in this run" />}
    </>
  );
}
