import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { tc } from "../card-strings";
import type { CardPreviewField } from "../state/card-preview-focus";
import { PaymentBrand } from './PaymentBrand';

// `disabled` sem padrao: so vira atributo, onde `undefined` ja vale "nao", e
// os dois formularios sempre o passam (bytes da nota N1 da R4).
/** Decorative projection. This interface cannot receive card credentials. */
export function Card3D({ holder, brand, installments, disabled, focusedBack = null, focusedField = null, completed, saved }: {
  holder: string; brand: string | null; installments: number; disabled?: boolean; focusedBack?: boolean | null; focusedField?: CardPreviewField | null;
  completed?: { number: boolean; expiry: boolean; cvc: boolean };
  saved?: { last4: string; expirationMonth: number; expirationYear: number };
}) {
  const suffix = saved && /^\d{4}$/.test(saved.last4) ? saved.last4 : null;
  const expiry = saved && Number.isInteger(saved.expirationMonth) && saved.expirationMonth >= 1 && saved.expirationMonth <= 12 && Number.isInteger(saved.expirationYear) ? String(saved.expirationMonth).padStart(2, '0') + '/' + String(saved.expirationYear).slice(-2) : null;
  const [back, setBack] = useState(false);
  const projection = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focusedBack !== null) setBack(focusedBack); }, [focusedBack, focusedField]);
  useLayoutEffect(() => {
    const root = projection.current;
    if (!root) return;
    const frames = root.querySelectorAll<HTMLElement>('.shop-cardpay__preview-frame');
    const selectors = { number: '.shop-cardpay__preview-number', holder: '.shop-cardpay__preview-holder', expiry: '.shop-cardpay__preview-expiry', cvc: '.shop-cardpay__preview-cvc strong' };
    const target = focusedField ? root.querySelector<HTMLElement>(selectors[focusedField]) : null;
    const face = target?.closest<HTMLElement>('.shop-cardpay__preview-face');
    const frame = face?.querySelector<HTMLElement>('.shop-cardpay__preview-frame');
    const clear = () => frames.forEach(node => node.removeAttribute('data-active'));
    const measure = () => {
      clear();
      if (!target || !face || !frame || !target.offsetWidth || !target.offsetHeight) return;
      // Only our decorative projection is measured. Offsets remain stable while
      // the card flips; no access to a provider iframe or its contents.
      let left = target.offsetLeft, top = target.offsetTop;
      let parent = target.offsetParent as HTMLElement | null;
      while (parent && parent !== face) { left += parent.offsetLeft; top += parent.offsetTop; parent = parent.offsetParent as HTMLElement | null; }
      if (parent !== face) return;
      left = Math.max(4, left - 8); top = Math.max(4, top - 8);
      frame.style.left = `${left}px`; frame.style.top = `${top}px`;
      frame.style.width = `${Math.max(0, Math.min(target.offsetWidth + 16, face.clientWidth - left - 4))}px`;
      frame.style.height = `${Math.max(0, Math.min(target.offsetHeight + 16, face.clientHeight - top - 4))}px`;
      frame.setAttribute('data-active', 'true');
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (target) observer?.observe(target);
    if (face) observer?.observe(face);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); clear(); };
  }, [focusedField, holder, brand, installments, suffix, expiry, completed?.expiry]);
  return <div ref={projection} className="shop-cardpay__preview">
    <button type="button" className={back ? "shop-cardpay__preview-card is-back" : "shop-cardpay__preview-card"}
      data-brand={brand ?? "unknown"} disabled={disabled} aria-pressed={back}
      aria-label={tc.preview.flip} onClick={() => setBack(value => !value)}
      onPointerMove={event => {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const box = event.currentTarget.getBoundingClientRect();
        event.currentTarget.style.setProperty("--card-tilt", `${((event.clientX - box.left) / box.width - 0.5) * 5}deg`);
      }} onPointerLeave={event => event.currentTarget.style.removeProperty("--card-tilt")} onPointerUp={event => event.currentTarget.style.removeProperty("--card-tilt")} onPointerCancel={event => event.currentTarget.style.removeProperty("--card-tilt")}
      style={{ "--card-tilt": "0deg" } as CSSProperties}>
      <span className="shop-cardpay__preview-face shop-cardpay__preview-front" aria-hidden={back}>
        <span className="shop-cardpay__preview-decoration" aria-hidden="true" />
        <span className="shop-cardpay__preview-glare" aria-hidden="true" />
        <span className="shop-cardpay__preview-top"><i className="shop-cardpay__preview-chip" aria-hidden="true" />
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 7.5a6 6 0 0 1 0 9M12 5a9.5 9.5 0 0 1 0 14M15.5 3a13 13 0 0 1 0 18" /></svg>
          {brand ? <PaymentBrand brand={brand} /> : <strong>{tc.preview.generic}</strong>}</span>
        <span className="shop-cardpay__preview-number" data-complete={completed?.number || Boolean(suffix) || undefined} aria-hidden="true"><span>••••</span>{' '}<span>••••</span>{' '}<span>••••</span>{' '}<span>{suffix ?? '••••'}</span></span>
        <span className="shop-cardpay__preview-bottom"><span className="shop-cardpay__preview-holder"><small>{tc.preview.holder}</small>
          <strong>{holder.trim().toUpperCase() || tc.preview.namePlaceholder}</strong></span>
          <span className="shop-cardpay__preview-expiry" data-complete={completed?.expiry || Boolean(expiry) || undefined}><small>{tc.expiryLabel}</small><strong aria-hidden="true">{expiry ?? (completed?.expiry ? "••/••" : "MM/AA")}</strong></span>
          </span>
        <span className="shop-cardpay__preview-frame" aria-hidden="true" />
      </span>
      <span className="shop-cardpay__preview-face shop-cardpay__preview-back" aria-hidden={!back}>
        <span className="shop-cardpay__preview-stripe" aria-hidden="true" />
        <span className="shop-cardpay__preview-cvc" data-complete={completed?.cvc || undefined}><small>{tc.cvcLabel}</small><strong aria-hidden="true">•••</strong></span>
        <span className="shop-cardpay__preview-back-hint">{tc.preview.backHint}</span>
        <span className="shop-cardpay__preview-frame" aria-hidden="true" />
      </span>
    </button>
    <p className="shop-cardpay__preview-hint">{back ? tc.preview.backHint : tc.preview.hint}</p>
  </div>;
}
