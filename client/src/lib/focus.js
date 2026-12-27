/** True when the focused control was removed or disabled, which leaves the keyboard at the top of the document. */
export function hasLostFocus() {
  const active = document.activeElement;
  return !active || active === document.body || Boolean(active.disabled);
}
