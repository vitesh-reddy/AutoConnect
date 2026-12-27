import { NavLink } from 'react-router-dom';
import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { jobPage } from '../../lib/jobState.js';
import { PAGE_GROUPS } from '../../lib/pages.js';

/** The pages, with how many people wait in Review and are in History, and where a run is going on. */
export default function PageLinks({ onNavigate }) {
  const { reviewData, historyTotal, job, needsAttention } = useWorkbench();
  const runPath = job && jobPage(job.type).path;
  const counts = { '/review': reviewData?.freshProfiles?.length || null, '/history': historyTotal };
  return PAGE_GROUPS.map(({ title, pages }) => (
    <div className="group" key={title}>
      <p>{title}</p>
      {pages.map(({ path, name }) => (
        <NavLink key={path} to={path} onClick={onNavigate}>
          <span>{name}</span>
          {(counts[path] ?? null) !== null && <span className="count">{counts[path]}</span>}
          {path === runPath && (
            <span className={`on-air ${needsAttention ? 'need' : ''}`}>{needsAttention ? 'Paused' : 'Running'}</span>
          )}
        </NavLink>
      ))}
    </div>
  ));
}
