import Select from './Select.jsx';

/** Moves through a long list. Says where you are in people, not only in pages. A list that fits on one page has none. */
export default function Pager({ page, totalPages, total, limit, pageSizes, onPage, onLimit }) {
  if (total <= pageSizes[0]) return null;
  const first = (page - 1) * limit + 1;
  const last = Math.min(page * limit, total);
  return (
    <nav className="split small" aria-label="Pages">
      <span className="quiet">
        Showing {first}–{last} of {total}
      </span>
      <label className="line quiet">
        People per page
        <Select
          className="small"
          value={limit}
          options={pageSizes.map((size) => ({ value: size, label: size }))}
          onChange={(size) => onLimit(Number(size))}
        />
      </label>
      <span className="line">
        <button type="button" className="b small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        <span className="quiet">
          Page {page} of {totalPages}
        </span>
        <button type="button" className="b small" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next
        </button>
      </span>
    </nav>
  );
}
