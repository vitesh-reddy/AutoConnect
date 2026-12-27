/** What a list shows when nobody is in it. `children` are buttons and links for what to do next. */
export default function Empty({ title, text, children }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {children && <div className="line">{children}</div>}
    </div>
  );
}
