/**
 * A dropdown. It is the browser's own <select>, so the keyboard, type-ahead and screen readers work as people expect;
 * pages.css draws the field and, in browsers that allow it, the open list. `options`: [{ value, label }].
 * `isFilter` marks one that hides people at the moment.
 */
export default function Select({ label, id, value, options, onChange, isFilter = false, className = '' }) {
  const chosen = String(options.find((option) => option.value === value)?.label ?? '');
  return (
    // The field's text is drawn from `data-chosen`, because no browser shortens a long choice with "…" by itself.
    <span className={`pick ${isFilter ? 'on' : ''} ${className}`} data-chosen={chosen} title={chosen}>
      <select id={id} className="box" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}
