import Dialog from './Dialog.jsx';

export default function ConfirmModal({
  isOpen,
  title,
  description,
  confirmLabel = 'Confirm',
  inputLabel,
  inputValue = '',
  onInputChange,
  onCancel,
  onConfirm,
}) {
  if (!isOpen) return null;
  return (
    <Dialog title={title} onClose={onCancel}>
      {description && <p>{description}</p>}
      {onInputChange && (
        <label className="boxed">
          {inputLabel}
          <input
            className="box"
            type="text"
            maxLength={500}
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onConfirm();
            }}
          />
        </label>
      )}
      <div className="acts">
        <button type="button" className="b" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="b main" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
