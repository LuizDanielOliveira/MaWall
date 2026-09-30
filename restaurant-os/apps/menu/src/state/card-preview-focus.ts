import { useEffect, useState, type RefObject } from 'react';
export type CardPreviewField = 'number' | 'expiry' | 'holder' | 'cvc';
type SecureIds = { cardNumber: string; expirationDate: string; securityCode: string };

/** Observe only which outer iframe owns focus; never enter the provider document. */
export function useCardPreviewFocus(root: RefObject<HTMLElement | null>, ids: SecureIds, enabled: boolean, onFieldChange?: (field: CardPreviewField | null) => void) {
  const [back, setBack] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let eventTimer = 0;
    let frameTimer = 0;
    let lastElement: Element | null | undefined;
    let lastField: CardPreviewField | null = null;
    let disposed = false;
    const stopWatchingFrame = () => {
      window.clearTimeout(frameTimer);
      frameTimer = 0;
    };
    const inspect = () => {
      if (disposed) return;
      const element = document.activeElement;
      const ownsElement = element instanceof HTMLElement && root.current?.contains(element);
      const secureFrame = ownsElement && element.tagName === 'IFRAME' && element.closest('.shop-cardpay__secure-field');
      if (element !== lastElement) {
        lastElement = element;
        const field: CardPreviewField | null = secureFrame
          ? secureFrame.id === ids.securityCode ? 'cvc' : secureFrame.id === ids.cardNumber ? 'number' : secureFrame.id === ids.expirationDate ? 'expiry' : null
          : ownsElement && element.matches('input[autocomplete="cc-name"]') ? 'holder' : null;
        if (field !== lastField) { lastField = field; onFieldChange?.(field); }
        if (secureFrame) setBack(secureFrame.id === ids.securityCode);
        else if (ownsElement && element.matches('input, select, textarea')) setBack(false);
        else if (ownsElement && element.closest('.shop-cardpay__preview')) setBack(null);
      }
      // A direct cross-origin iframe -> iframe switch can change activeElement
      // without another parent blur/focus/focusin event. Watch only while one of
      // our secure frames owns focus; never enter its document or read its data.
      if (secureFrame && document.visibilityState !== 'hidden') {
        if (!frameTimer) frameTimer = window.setTimeout(() => { frameTimer = 0; inspect(); }, 100);
      } else stopWatchingFrame();
    };
    const defer = () => { window.clearTimeout(eventTimer); eventTimer = window.setTimeout(inspect, 0); };
    const visibility = () => { if (document.visibilityState === 'hidden') stopWatchingFrame(); else defer(); };
    window.addEventListener('blur', defer);
    window.addEventListener('focus', defer);
    document.addEventListener('focusin', defer);
    document.addEventListener('visibilitychange', visibility);
    inspect();
    return () => {
      disposed = true;
      window.clearTimeout(eventTimer);
      stopWatchingFrame();
      window.removeEventListener('blur', defer); window.removeEventListener('focus', defer);
      document.removeEventListener('focusin', defer);
      document.removeEventListener('visibilitychange', visibility);
      onFieldChange?.(null);
    };
  }, [root, ids.cardNumber, ids.expirationDate, ids.securityCode, enabled, onFieldChange]);
  return back;
}
