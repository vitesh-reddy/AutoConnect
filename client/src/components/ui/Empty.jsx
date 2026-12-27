/** What a list shows when nobody is in it: that this is the answer and no fault, why, and what to do next (`children`). */
export default function Empty({ title, text, children }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {children && <div className="line">{children}</div>}
    </div>
  );
}
