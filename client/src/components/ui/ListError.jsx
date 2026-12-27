/** Says that a list could not be loaded, or, when it is already on screen, not refreshed. */
export default function ListError({ error, isShown, onRetry }) {
  if (!error) return null;
  return (
    <p className="say bad" role="alert">
      {isShown ? 'This list could not be refreshed.' : 'This list could not be loaded.'} {error}{' '}
      <button type="button" className="b small" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
