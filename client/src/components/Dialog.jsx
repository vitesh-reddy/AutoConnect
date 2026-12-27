import { useId } from 'react';
import { useDialog } from '../pages/lib/useDialog.js';

/** A modal box, or a drawer on the right edge. Render it only while it is open. */
export default function Dialog({ title, onClose, drawer = false, children }) {
  const { dialogRef, onBackdropMouseDown } = useDialog(true, onClose);
  const titleId = useId();
  return (
    <div className="veil" onMouseDown={onBackdropMouseDown}>
      <div
        ref={dialogRef}
        className={`${drawer ? 'drawer' : 'dialog'} stack`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="split">
          <h2 id={titleId}>{title}</h2>
          {drawer && (
            <button type="button" className="b" onClick={onClose}>
              Close
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
