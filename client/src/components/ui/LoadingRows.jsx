/** Rows without words, where a list is about to appear. The text beside them says that it is loading. */
export default function LoadingRows({ rows = 8 }) {
  return (
    <ul className="waiting" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i}>
          <i />
          <i />
          <i />
        </li>
      ))}
    </ul>
  );
}
