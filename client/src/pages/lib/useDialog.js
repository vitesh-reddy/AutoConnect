import { useEffect, useRef } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

const openDialogs = []; // Innermost last. Only that one answers the keyboard.
let unlockedStyle = null; // The page's own style while it is locked. Shared, as dialogs can close in any order.

function lockScroll() {
  if (openDialogs.length > 0) return;
  const { style } = document.body;
  unlockedStyle = { overflow: style.overflow, paddingRight: style.paddingRight };
  const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
  style.overflow = 'hidden';
  if (scrollbarWidth > 0) style.paddingRight = `${scrollbarWidth}px`;
}

const unlockScroll = () => openDialogs.length === 0 && Object.assign(document.body.style, unlockedStyle);

/** Moves the focus to the first control of the innermost open dialog. Returns whether there is one. */
export function focusOpenDialog() {
  const dialog = openDialogs.at(-1);
  dialog?.querySelector(FOCUSABLE)?.focus();
  return Boolean(dialog);
}

/** Modal behaviour for a dialog: initial focus, Tab trap, Escape, scroll lock and focus return. */
export function useDialog(isOpen, onClose) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return undefined;
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    lockScroll();
    openDialogs.push(dialog);
    focusOpenDialog();

    const onKey = (e) => {
      if (openDialogs.at(-1) !== dialog) return;
      if (e.key === 'Escape') {
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = [...dialog.querySelectorAll(FOCUSABLE)];
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      const active = document.activeElement; // The dialog itself after a click on an empty part of it.
      if (active === edge || active === dialog || !dialog.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      openDialogs.splice(openDialogs.indexOf(dialog), 1);
      unlockScroll();
      const isUnderAnother = openDialogs.at(-1)?.contains(opener) === false;
      if (opener?.isConnected && !isUnderAnother) opener.focus();
    };
  }, [isOpen]);

  // Mousedown, not click: a text selection dragged out of an input ends on the backdrop too.
  const onBackdropMouseDown = (e) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    onCloseRef.current?.();
  };

  return { dialogRef, onBackdropMouseDown };
}

/** For what is only a dialog on a small screen. It closes when the window grows, or focus would stay trapped in it. */
export function useSmallScreenDialog(isOpen, onClose) {
  const dialog = useDialog(isOpen, onClose);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || !window.matchMedia) return undefined;
    const wide = window.matchMedia('(min-width: 881px)'); // The other side of the small-screen rules in pages.css.
    const closeWhenWide = () => wide.matches && onCloseRef.current();
    wide.addEventListener('change', closeWhenWide);
    return () => wide.removeEventListener('change', closeWhenWide);
  }, [isOpen]);

  return dialog;
}
