/**
 * Stands above every list, filtered or not: how many people it shows (`text`), and each filter that hides others, with
 * its value written out and a way to take it off. It keeps its height, so the list does not move when a filter is set.
 * `filters`: [{ label, value, onRemove }].
 */
export default function ShownLine({ text, filters, onClear }) {
  const isFiltered = filters.length > 0;
  return (
    <div className={`shown ${isFiltered ? 'filtered' : ''}`}>
      <p>
        <b>{text}</b>
        {isFiltered && ' filtered by'}
      </p>
      {filters.map(({ label, value, onRemove }) => (
        <button
          key={label}
          type="button"
          className="b small"
          aria-label={`Remove the filter ${label}: ${value}`}
          title={`${label}: ${value}`}
          data-writes // The next filter slides under the pointer.
          onClick={onRemove}
        >
          <span>
            {label}: {value}
          </span>
          <i aria-hidden="true">×</i>
        </button>
      ))}
      {isFiltered && (
        <button type="button" className="b small main" onClick={onClear}>
          Clear filters
        </button>
      )}
    </div>
  );
}
