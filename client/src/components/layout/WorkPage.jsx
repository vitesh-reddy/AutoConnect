import { createPortal } from 'react-dom';
import { useOutletContext } from 'react-router-dom';

/** One page: a title, what narrows the list, the list. `foot` is the bar that stays at the bottom of the window. */
export default function WorkPage({ children, foot }) {
  const { barSlot } = useOutletContext();
  return (
    <>
      <div className="work">{children}</div>
      {foot &&
        barSlot &&
        createPortal(
          <div className="foot">
            <div>{foot}</div>
          </div>,
          barSlot
        )}
    </>
  );
}
