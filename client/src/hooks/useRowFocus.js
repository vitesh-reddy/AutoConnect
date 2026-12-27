import { useEffect, useRef } from 'react';
import { hasLostFocus } from '../lib/focus.js';

/**
 * The button just pressed may disappear with its row, its selection or its page. Call the returned function when it is
 * pressed: once the list has changed, the keyboard moves to the row that took its place, or to the heading.
 */
export function useRowFocus({ rows, isBusy, isCurrent, loadError, selectedRows, listRef, titleRef }) {
  const pressedRef = useRef(null); // { pressed, rows, index }

  useEffect(() => {
    const before = pressedRef.current;
    if (!before || isBusy || (!isCurrent && !loadError)) return;
    if (rows !== before.rows) pressedRef.current = null;
    if (!hasLostFocus()) return;
    const { pressed, index } = before;
    const items = listRef.current?.querySelectorAll('li') ?? [];
    const row = index >= 0 ? items[Math.min(index, items.length - 1)] : null;
    const isUsable = pressed.isConnected && !pressed.disabled;
    const target = (isUsable && pressed) || row?.querySelector('.named a') || titleRef.current;
    target?.focus({ preventScroll: true });
  }, [rows, isBusy, isCurrent, loadError, selectedRows, listRef, titleRef]);

  return () => {
    const pressed = document.activeElement;
    if (!pressed || pressed === document.body) return;
    const items = [...(listRef.current?.querySelectorAll('li') ?? [])];
    pressedRef.current = { pressed, rows, index: items.indexOf(pressed.closest('li')) };
  };
}
