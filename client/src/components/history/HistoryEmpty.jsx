import { Link } from 'react-router-dom';
import { NOBODY } from '../../lib/historyText.js';
import Empty from '../ui/Empty.jsx';

/** Why nobody is listed: the filters, the status, or an empty History. */
export default function HistoryEmpty({ filters, status, hasOtherStatuses, historyTotal, onClearFilters, onShowAll }) {
  if (filters.length > 0) {
    const chosen = filters.map(({ label, value }) => `${label.toLowerCase()} ${value}`).join(', ');
    return (
      <Empty title="Nobody matches these filters" text={`Filtered by ${chosen}.`}>
        <button type="button" className="b main" onClick={onClearFilters}>
          Clear filters
        </button>
        {status !== 'all' && hasOtherStatuses && (
          <button type="button" className="b" onClick={onShowAll}>
            Show every status
          </button>
        )}
      </Empty>
    );
  }
  if (status !== 'all' && historyTotal !== 0) {
    return (
      <Empty title={NOBODY[status].title} text={NOBODY[status].text}>
        <button type="button" className="b" onClick={onShowAll}>
          Show everyone
        </button>
      </Empty>
    );
  }
  return (
    <Empty title="Nobody here yet" text="Everyone you invite, save for later or skip is listed here.">
      <Link className="b main" to="/search">
        Find people
      </Link>
    </Empty>
  );
}
