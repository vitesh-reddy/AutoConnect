import { createPortal } from 'react-dom';
import { useOutletContext } from 'react-router-dom';

/** The frame of every page but the landing page. `foot` is a bar that stays at the bottom of the window. */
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
