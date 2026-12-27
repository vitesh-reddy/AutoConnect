/** Hidden from screen readers, because the words next to it say the same. */
export default function ProgressBar({ done, total }) {
  if (!total) return null;
  return (
    <span className="used" aria-hidden="true">
      <i style={{ width: `${Math.min(100, (done / total) * 100)}%` }} />
    </span>
  );
}
