import { useRef } from 'react';

/** A way past a list of people for the keyboard, because Tab stops up to four times at each of them. */
export default function SkipList({ children }) {
  const endRef = useRef(null);
  return (
    <div>
      <button type="button" className="b skip-list" onClick={() => endRef.current.focus()}>
        Go past this list
      </button>
      {children}
      <p className="vh" ref={endRef} tabIndex={-1}>
        End of the list
      </p>
    </div>
  );
}
