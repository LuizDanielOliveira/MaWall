import { useEffect, useRef, type ReactNode } from "react";
import { tx } from "../strings-checkout";

/** Presentation only: never completes payment or starts a request. */
export function PaymentOverlay({ card, amount, recovery }: { card: boolean; amount?: string; recovery?: ReactNode }) {
  const layerRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    const inerted: Array<{ element: HTMLElement; wasInert: boolean }> = [];
    let branch = layerRef.current;
    while (branch?.parentElement) {
      for (const sibling of Array.from(branch.parentElement.children)) {
        if (sibling === branch || !(sibling instanceof HTMLElement)) continue;
        inerted.push({ element: sibling, wasInert: sibling.inert }); sibling.inert = true;
      }
      if (branch.parentElement === document.body) break;
      branch = branch.parentElement;
    }
    document.body.style.overflow = "hidden";
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = panelRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])');
      if (!controls?.length) { event.preventDefault(); panelRef.current?.focus(); return; }
      const active = document.activeElement;
      if (event.shiftKey && (active === controls[0] || active === panelRef.current)) {
        event.preventDefault(); controls[controls.length - 1].focus();
      } else if (!event.shiftKey && active === controls[controls.length - 1]) {
        event.preventDefault(); controls[0].focus();
      }
    };
    const contain = (event: FocusEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) panelRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKey, true); document.addEventListener("focusin", contain, true);
    return () => {
      document.removeEventListener("keydown", onKey, true); document.removeEventListener("focusin", contain, true);
      document.body.style.overflow = previousOverflow;
      for (const { element, wasInert } of inerted) element.inert = wasInert;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <section className={recovery ? "shop-payment-overlay is-recovery" : "shop-payment-overlay"}
    ref={layerRef} role="dialog" aria-modal="true" aria-label={recovery ? tx.checkout.recovery : card ? tx.checkout.bank : tx.checkout.preparing}>
    <div className="shop-payment-overlay__panel" ref={panelRef} tabIndex={-1}>
      {card && !recovery ? <span className="shop-payment-overlay__art" aria-hidden="true"><i /><b>Crédito</b><strong>•••• •••• •••• ••••</strong><small>Pagamento seguro</small></span> : null}
      {recovery ?? <><h2 role="status">{card ? tx.checkout.bank : tx.checkout.preparing}</h2>
        {amount ? <strong className="shop-price">{amount}</strong> : null}
        <p>{tx.checkout.processingHint}</p><span className="shop-payment-overlay__progress" aria-hidden="true" /></>}
    </div>
  </section>;
}
