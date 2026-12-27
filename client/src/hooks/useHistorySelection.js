import { useCallback, useEffect, useRef, useState } from 'react';
import { reconcileSelection } from '../lib/historyRows.js';

/** The selected people of History. Another filter or page (`listKey`) starts without any. */
export function useHistorySelection(listKey, onChange) {
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const lastClickedRef = useRef(null);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    lastClickedRef.current = null;
  }, []);

  useEffect(() => clearSelection(), [listKey, clearSelection]);

  /** With Shift held, everyone from the last clicked person to this one. `orderedIds` is the order on screen. */
  const toggleRow = (id, isShiftHeld, orderedIds) => {
    const anchor = lastClickedRef.current;
    lastClickedRef.current = id;
    onChange();
    setSelectedIds((prev) => {
      const [start, end] = [orderedIds.indexOf(anchor), orderedIds.indexOf(id)].sort((a, b) => a - b);
      const isRange = isShiftHeld && anchor && anchor !== id && start !== -1;
      const next = new Set(prev);
      for (const each of isRange ? orderedIds.slice(start, end + 1) : [id]) {
        if (prev.has(id)) next.delete(each);
        else next.add(each);
      }
      return next;
    });
  };

  /** Selects all of them, or none when all are selected already. */
  const toggleIds = (ids) => {
    if (ids.length === 0) return;
    onChange();
    setSelectedIds((prev) => {
      const areAllSelected = ids.every((id) => prev.has(id));
      return new Set(areAllSelected ? [...prev].filter((id) => !ids.includes(id)) : [...prev, ...ids]);
    });
    lastClickedRef.current = ids.at(-1);
  };

  return {
    selectedIds,
    toggleRow,
    toggleIds,
    clearSelection,
    deselect: (items) =>
      setSelectedIds((prev) => new Set([...prev].filter((id) => !items.some((item) => item._id === id)))),
    keepListed: (items) => setSelectedIds((prev) => reconcileSelection(prev, items)),
  };
}
