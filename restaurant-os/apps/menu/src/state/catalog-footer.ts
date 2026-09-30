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
  const [footerHeight, setFooterHeight] = useState(0);
  useLayoutEffect(() => {
    if (!enabled || !footerRef.current) { setFooterInFlow(false); setFooterHeight(0); return; }
    const footer = footerRef.current;
    const root = footer.closest<HTMLElement>('.shop');
    const measure = () => {
      const height = footer.getBoundingClientRect().height;
      const offline = root?.classList.contains('is-offline') ?? false;
      const bannerInFlow = offline && root?.hasAttribute('data-offline-flow');
      const topInset = offline && !bannerInFlow && root ? Number.parseFloat(getComputedStyle(root).paddingBlockStart) || 0 : 0;
      const availableHeight = Math.max(0, (window.visualViewport?.height ?? window.innerHeight) - topInset);
      setFooterHeight(height);
      setFooterInFlow(Boolean(bannerInFlow) || availableHeight <= 0 || catalogFooterInFlow(height, availableHeight));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(footer);
    root?.addEventListener('shop:offline-layout', measure);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      root?.removeEventListener('shop:offline-layout', measure);
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [enabled]);
  return { footerRef, footerInFlow, footerHeight };
}
