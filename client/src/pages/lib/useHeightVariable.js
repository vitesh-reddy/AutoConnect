import { useEffect } from 'react';

/** Tells the style sheet how high an element is, so that nothing focused ends up behind it. */
export function useHeightVariable(ref, variable) {
  useEffect(() => {
    if (!window.ResizeObserver) return undefined;
    const observer = new window.ResizeObserver(([{ target }]) =>
      document.documentElement.style.setProperty(variable, `${target.offsetHeight}px`)
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, variable]);
}
