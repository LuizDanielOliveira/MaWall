import { useEffect, useState, type CSSProperties } from "react";
import { tc } from "../card-strings";

/** Decorative projection. This interface cannot receive card credentials. */
export function Card3D({ holder, brand, installments, disabled = false, focusedBack = null }: {
  holder: string; brand: string | null; installments: number; disabled?: boolean; focusedBack?: boolean | null;
}) {
  const [back, setBack] = useState(false);
  useEffect(() => { if (focusedBack !== null) setBack(focusedBack); }, [focusedBack]);
  return <div className="shop-cardpay__preview">
    <button type="button" className={back ? "shop-cardpay__preview-card is-back" : "shop-cardpay__preview-card"}
      data-brand={brand ?? "unknown"} disabled={disabled} aria-pressed={back}
      aria-label={tc.preview.flip} onClick={() => setBack(value => !value)}
      onPointerMove={event => {
        if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const box = event.currentTarget.getBoundingClientRect();
        event.currentTarget.style.setProperty("--card-tilt", `${((event.clientX - box.left) / box.width - 0.5) * 5}deg`);
      }} onPointerLeave={event => event.currentTarget.style.removeProperty("--card-tilt")}
      style={{ "--card-tilt": "0deg" } as CSSProperties}>
      <span className="shop-cardpay__preview-face shop-cardpay__preview-front" aria-hidden={back}>
        <span className="shop-cardpay__preview-decoration" aria-hidden="true" />
        <span className="shop-cardpay__preview-top"><i className="shop-cardpay__preview-chip" aria-hidden="true" />
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 7.5a6 6 0 0 1 0 9M12 5a9.5 9.5 0 0 1 0 14M15.5 3a13 13 0 0 1 0 18" /></svg>
          <strong>{brand ? tc.preview.brand(brand) : tc.preview.generic}</strong></span>
        <span className="shop-cardpay__preview-number" aria-hidden="true">•••• •••• •••• ••••</span>
        <span className="shop-cardpay__preview-bottom"><span><small>{tc.preview.holder}</small>
          <strong>{holder.trim().toUpperCase() || tc.preview.namePlaceholder}</strong></span>
          <span><small>{tc.expiryLabel}</small><strong aria-hidden="true">MM/AA</strong></span>
          <span><small>{tc.preview.installments}</small><strong>{installments}x</strong></span></span>
      </span>
      <span className="shop-cardpay__preview-face shop-cardpay__preview-back" aria-hidden={!back}>
        <span className="shop-cardpay__preview-stripe" aria-hidden="true" />
        <span className="shop-cardpay__preview-cvc"><small>{tc.cvcLabel}</small><strong aria-hidden="true">•••</strong></span>
        <span>{tc.preview.backHint}</span>
      </span>
    </button>
    <p className="shop-cardpay__preview-hint">{tc.preview.hint}</p>
  </div>;
}
