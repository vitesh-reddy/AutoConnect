/** What the last action did: { text, isError, isComplete }. It stays until it is closed or the next thing starts. */
export default function ActionResult({ result, onClose }) {
  if (!result) return null;
  return (
    <div className={`say ${result.isComplete ? '' : 'bad'}`}>
      <p role={result.isError ? 'alert' : undefined}>{result.text}</p>
      <button type="button" className="b small" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
