import { useWorkbench } from '../../context/WorkbenchContext.jsx';

export default function SystemStatus() {
  const { dbConnected, browserReady, isHealthKnown, dailyCount, isCountKnown, dark, toggleTheme } = useWorkbench();
  const { sentLast24h: used, dailySoftLimit: limit } = dailyCount;
  return (
    <div className="facts">
      <p>
        <span>Invites in 24 hours</span>
        <b>{isCountKnown ? `${used} of ${limit}` : '…'}</b>
      </p>
      <div className="used" aria-hidden="true">
        <i style={{ width: `${Math.min(100, (used / (limit || 1)) * 100)}%` }} />
      </div>
      <p>
        <span>Database</span>
        <b className={dbConnected ? '' : 'bad'}>
          {!isHealthKnown ? 'Checking…' : dbConnected ? 'Connected' : 'Not connected'}
        </b>
      </p>
      <p>
        <span>Browser</span>
        <b className={browserReady ? '' : 'bad'}>
          {!isHealthKnown ? 'Checking…' : browserReady ? 'Ready' : 'Not installed'}
        </b>
      </p>
      <button type="button" className="b small" onClick={toggleTheme}>
        {dark ? 'Use light theme' : 'Use dark theme'}
      </button>
    </div>
  );
}
