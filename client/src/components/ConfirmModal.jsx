import { useDialog } from '../pages/lib/useDialog.js';

export default function ConfirmModal({
  isOpen,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  inputLabel,
  inputPlaceholder,
  inputValue,
  onInputChange,
  onCancel,
  onConfirm,
}) {
  const { dialogRef, onBackdropMouseDown } = useDialog(isOpen, onCancel);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      ref={dialogRef}
      onMouseDown={onBackdropMouseDown}
    >
      <div
        className="w-full max-w-md rounded-panel border border-edge bg-surface p-6"
        style={{ boxShadow: 'var(--shadow-float)' }}
      >
        <h2 id="confirm-modal-title" className="text-[18px] font-bold tracking-tight text-ink">
          {title}
        </h2>
        {description && (
          <p className="mt-2 text-[13.5px] leading-relaxed text-quiet">{description}</p>
        )}

        {onInputChange && (
          <div className="mt-4">
            {inputLabel && (
              <label htmlFor="confirm-modal-input" className="mb-1.5 block text-[12.5px] font-medium text-ink">
                {inputLabel}
              </label>
            )}
            <input
              id="confirm-modal-input"
              type="text"
              maxLength={500}
              placeholder={inputPlaceholder || ''}
              value={inputValue ?? ''}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onConfirm?.();
              }}
              className="h-9 w-full rounded-control border border-line-strong bg-subtle px-3 text-[13px] text-ink placeholder:text-faint"
            />
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 cursor-pointer rounded-control border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-hover"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`h-9 cursor-pointer rounded-control px-4 text-[13px] font-semibold transition-colors ${
              destructive
                ? 'bg-danger text-on-accent hover:brightness-95'
                : 'bg-accent text-on-accent hover:bg-accent-hover'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
