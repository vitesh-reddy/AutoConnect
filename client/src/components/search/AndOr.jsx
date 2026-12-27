export default function AndOr({ label, value, onChange, disabled }) {
  return (
    <div className="choice either" role="group" aria-label={label}>
      {['AND', 'OR'].map((op) => (
        <button key={op} type="button" aria-pressed={op === value} disabled={disabled} onClick={() => onChange(op)}>
          {op === 'AND' ? 'And' : 'Or'}
        </button>
      ))}
    </div>
  );
}
