import { useState } from 'react';
import { countOf } from '../../lib/format.js';
import ConfirmModal from '../ui/ConfirmModal.jsx';

/** Asks before several people are skipped, and for a reason. Render it only while it is open. */
export function SkipDialog({ items, onCancel, onConfirm }) {
  const [note, setNote] = useState('');
  const people = countOf(items.length, 'person', 'people');
  return (
    <ConfirmModal
      isOpen
      title={`Skip ${people}?`}
      description="Future searches leave them out. A reason you type here is saved with each of them."
      inputLabel="Reason, if you want to keep one"
      inputValue={note}
      onInputChange={setNote}
      confirmLabel={`Skip ${people}`}
      onCancel={onCancel}
      onConfirm={() => onConfirm(items, note.trim())}
    />
  );
}

/** Asks before several people leave History. For skipped people that is an undo. */
export function RemoveDialog({ items, onCancel, onConfirm }) {
  const people = countOf(items.length, 'person', 'people');
  const areAllSkipped = items.length > 0 && items.every((item) => item.status === 'skipped');
  return (
    <ConfirmModal
      isOpen
      title={areAllSkipped ? `Undo the skip for ${people}?` : `Remove ${people}?`}
      description={
        areAllSkipped
          ? 'They leave History, together with their notes, and searches can find them again.'
          : 'They leave History, and searches can find them again. People you already invited are not touched.'
      }
      confirmLabel={areAllSkipped ? `Undo ${countOf(items.length, 'skip')}` : `Remove ${people}`}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
