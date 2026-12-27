/**
 * How many people a list shows, and the `filters` ([{ label, value, onRemove }]) that hide others. Every list has it,
 * filtered or not, so that the list does not move when a filter is set.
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
          data-writes // Because the next filter moves under the pointer.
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
