/**
 * The browser's own <select>, so that the keyboard and screen readers work as people expect, drawn by the style sheet.
 * `options`: [{ value, label }]. `isFilter` marks one that hides people at the moment.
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
