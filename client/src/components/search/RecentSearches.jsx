import { useMemo } from 'react';
import { formatDate } from '../../lib/format.js';
import { buildQueryPreview } from '../../lib/queryPreview.js';
import { toSearchDraft } from '../../lib/stagedQueue.js';

const MAX_SHOWN = 4;

/** The searches of the latest runs, each one once: [{ key, search, run }]. */
function uniqueSearches(runs) {
  const byKey = new Map();
  for (const run of runs) {
    const search = run.searchParams || {};
    const { company, location, role, companyLocationOp, locationRoleOp } = search;
    if (!company && !location && !role) continue;
    const key = [company, location, role, companyLocationOp, locationRoleOp].map((part) => part || '').join('|');
    if (!byKey.has(key)) byKey.set(key, { key, search, run });
  }
  return [...byKey.values()].slice(0, MAX_SHOWN);
}

function describeRun({ fetchedCount, sentCount, startedAt }) {
  return [
    fetchedCount > 0 && `${fetchedCount} found`, // Zero means that nobody counted.
    `${sentCount > 0 ? sentCount : 'none'} sent`,
    startedAt && formatDate(startedAt),
  ]
    .filter(Boolean)
    .join(', ');
}

export default function RecentSearches({ runs, onUse }) {
  const searches = useMemo(() => uniqueSearches(runs), [runs]);
  if (searches.length === 0) return null;
  return (
    <section className="stack" style={{ '--gap': '8px' }} aria-labelledby="recent-title">
      <h2 id="recent-title">Recent searches</h2>
      <ul className="lines" role="list">
        {searches.map(({ key, search, run }) => {
          const { title } = buildQueryPreview(search);
          return (
            <li key={key}>
              <p>{title}</p>
              <p className="hint">{describeRun(run)}</p>
              <button
                type="button"
                className="b small"
                aria-label={`Use again: ${title}`}
                onClick={() => onUse(toSearchDraft(search))}
              >
                Use again
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
