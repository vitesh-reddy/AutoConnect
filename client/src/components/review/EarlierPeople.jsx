import { countOf } from '../../lib/format.js';

function Checkbox({ isChecked, onChange, children }) {
  return (
    <label className="check">
      <input type="checkbox" checked={isChecked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** Adds people to the list who were saved for later or skipped after an earlier search. */
export default function EarlierPeople({ laterCount, skippedCount, isLaterShown, isSkippedShown, onLater, onSkipped }) {
  if (laterCount + skippedCount === 0) return null;
  return (
    <div className="line" style={{ '--gap': '4px 24px' }}>
      {laterCount > 0 && (
        <Checkbox isChecked={isLaterShown} onChange={onLater}>
          Also show {countOf(laterCount, 'person', 'people')} you saved for later
        </Checkbox>
      )}
      {skippedCount > 0 && (
        <Checkbox isChecked={isSkippedShown} onChange={onSkipped}>
          Also show {countOf(skippedCount, 'person', 'people')} you skipped
        </Checkbox>
      )}
    </div>
  );
}
