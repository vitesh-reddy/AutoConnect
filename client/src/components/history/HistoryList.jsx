import { countOf } from '../../lib/format.js';
import SkipList from '../ui/SkipList.jsx';
import HistoryCheckbox from './HistoryCheckbox.jsx';
import HistoryRow from './HistoryRow.jsx';

/**
 * People in groups ([{ label, items }]). `selection` is { selectedIds, pageIds, canPick, onToggleIds }: `pageIds` are
 * those whom "Select this page" takes. `rowProps` gives what a row needs besides its person.
 */
export default function HistoryList({
  groups,
  status,
  isOff,
  hasMorePages,
  isPickable,
  selection: { selectedIds, pageIds, canPick, onToggleIds },
  rowProps,
}) {
  const look = `${status} ${isPickable ? '' : 'plain'}`; // Each status has its own columns.

  const renderGroup = ({ label, items }) => {
    const ids = items.filter(canPick).map((item) => item._id);
    return (
      <section key={label}>
        {label && (
          <div className="group-head">
            {ids.length > 0 && (
              <HistoryCheckbox
                ids={ids}
                selectedIds={selectedIds}
                onToggle={onToggleIds}
                label={`Select everyone listed under ${label}`}
              />
            )}
            <h2>{label}</h2>
            <span className="quiet small">
              {hasMorePages ? `${items.length} on this page` : countOf(items.length, 'person', 'people')}
            </span>
          </div>
        )}
        <ul className={`people ${look}`} role="list" aria-label={label || 'People in History'}>
          {items.map((item) => (
            <HistoryRow key={item._id} item={item} isPickable={isPickable} {...rowProps(item)} />
          ))}
        </ul>
      </section>
    );
  };

  return (
    <SkipList isOff={isOff}>
      <div className={`people cols ${look}`}>
        {isPickable && (
          <label className="tickbox">
            <HistoryCheckbox ids={pageIds} selectedIds={selectedIds} onToggle={onToggleIds} />
            <span className="all">Select this page</span>
          </label>
        )}
        <span aria-hidden="true" className="c-who">
          Person
        </span>
        <span aria-hidden="true">Company and place</span>
        <span aria-hidden="true">Status</span>
        <span aria-hidden="true">Reason or search</span>
      </div>
      {groups.map(renderGroup)}
    </SkipList>
  );
}
