/**
 * A dropdown. It is the browser's own <select>, so the keyboard, type-ahead and screen readers work as people expect;
 * pages.css draws the field and, in browsers that allow it, the open list. `options`: [{ value, label }].
 */
export default function Select({ label, id, value, options, onChange, className = '' }) {
  return (
    <select
      id={id}
      className={`box pick ${className}`}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
