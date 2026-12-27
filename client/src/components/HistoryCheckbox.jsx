import { useEffect, useRef } from 'react';

/** Selects several people at once. Half filled while only some of them are selected. */
export default function HistoryCheckbox({ ids, selectedIds, onToggle, label }) {
  const ref = useRef(null);
  const all = ids.length > 0 && ids.every((id) => selectedIds.has(id));
  const some = !all && ids.some((id) => selectedIds.has(id));
  useEffect(() => {
    ref.current.indeterminate = some;
  }, [some]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={all}
      disabled={ids.length === 0}
      onChange={() => onToggle(ids)}
      aria-label={label}
    />
  );
}
