import { useLayoutEffect, useRef, useState } from 'react';

/** Large text and the software keyboard must leave room to operate the page. */
export function catalogFooterInFlow(footerHeight: number, viewportHeight: number): boolean {
  return Number.isFinite(footerHeight) && Number.isFinite(viewportHeight) &&
    footerHeight > 0 && viewportHeight > 0 && footerHeight > viewportHeight * 0.4;
}

/** Use the real rendered height: translated copy, zoom and wrapping all count. */
export function useCatalogFooter(enabled = true) {
  const footerRef = useRef<HTMLElement | null>(null);
  const [footerInFlow, setFooterInFlow] = useState(false);
  useLayoutEffect(() => {
    if (!enabled || !footerRef.current) { setFooterInFlow(false); return; }
    const footer = footerRef.current;
    const measure = () => setFooterInFlow(catalogFooterInFlow(
      footer.getBoundingClientRect().height,
      window.visualViewport?.height ?? window.innerHeight,
    ));
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(footer);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [enabled]);
  return { footerRef, footerInFlow };
}
