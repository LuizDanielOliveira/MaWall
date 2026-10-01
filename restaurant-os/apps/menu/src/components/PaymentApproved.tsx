import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../state/motion';
import { money } from '../format';
import type { OrderViewModel } from '../state/order-view';

/** Receipt presentation only: PAID comes from the existing order engine. */
export function PaymentApproved({ view, onContinue }: { view: OrderViewModel; onContinue(): void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const paused = useRef(false); const completed = useRef(false); const continuation = useRef(onContinue); continuation.current = onContinue;
  const [automatic, setAutomatic] = useState(false);
  const stopAutomatic = () => { paused.current = true; setAutomatic(false); };
  const proceed = () => { if (!completed.current) { completed.current = true; continuation.current(); } };
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    if (prefersReducedMotion()) return;
    setAutomatic(true);
    const timer = window.setTimeout(() => { if (!paused.current) proceed(); }, 3000);
    return () => window.clearTimeout(timer);
  }, []);
  const method = view.onlineMethod === 'PIX' ? 'Pix' : view.onlineMethod === 'CARD' ? 'Cartão de crédito' : null;
  return <section className="shop-payment-approved" role="dialog" aria-modal="true" aria-labelledby="payment-approved-title" aria-describedby="payment-approved-receipt" onPointerDown={stopAutomatic} onKeyDown={event => {
    stopAutomatic();
    if (event.key === 'Tab') { event.preventDefault(); continueButton.current?.focus(); }
    if (event.key === 'Escape') { event.preventDefault(); proceed(); }
  }}>
    <div className="shop-payment-approved__confetti" aria-hidden="true">{Array.from({ length: 14 }, (_, index) => <i key={index} style={{ '--piece': index } as React.CSSProperties} />)}</div>
    <div className="shop-payment-approved__content"><span className="shop-payment-approved__seal" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m4.5 12.8 5 5L19.5 7.5" /></svg></span>
      <h1 id="payment-approved-title" ref={title} tabIndex={-1}>Pagamento aprovado</h1>
      <p id="payment-approved-receipt" className="shop-payment-approved__receipt">{view.totalCents !== null ? money(view.totalCents, view.store) : 'Pagamento confirmado'}{method ? <> · {method}</> : null}</p>
      <p className="shop-payment-approved__status" role="status">{automatic ? "Abrindo o acompanhamento…" : "Seu pagamento já está confirmado."}</p>
      <button ref={continueButton} type="button" className="shop-payment-approved__continue" onFocus={stopAutomatic} onClick={proceed}>Acompanhar pedido →</button>
    </div>
  </section>;
}
