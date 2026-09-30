import { useEffect, useState, type RefObject } from 'react';

/** Observe only which outer iframe owns focus; never enter the provider document. */
export function useCardPreviewFocus(root: RefObject<HTMLElement | null>, cvcContainerId: string, enabled: boolean) {
  const [back, setBack] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let timer = 0;
    const inspect = () => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement) || !root.current?.contains(element)) return;
      if (element.tagName === 'IFRAME') {
        setBack(element.closest('.shop-cardpay__secure-field')?.id === cvcContainerId);
      } else if (element.matches('input, select, textarea')) setBack(false);
      else if (element.closest('.shop-cardpay__preview')) setBack(null);
    };
    const defer = () => { window.clearTimeout(timer); timer = window.setTimeout(inspect, 0); };
    window.addEventListener('blur', defer);
    window.addEventListener('focus', defer);
    document.addEventListener('focusin', defer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('blur', defer); window.removeEventListener('focus', defer);
      document.removeEventListener('focusin', defer);
    };
  }, [root, cvcContainerId, enabled]);
  return back;
}
