import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../state/motion';
import { money } from '../format';
import type { OrderViewModel } from '../state/order-view';

/** Receipt presentation only: PAID comes from the existing order engine. */
export function PaymentApproved({ view, onContinue }: { view: OrderViewModel; onContinue(): void }) {
  const title = useRef<HTMLHeadingElement>(null);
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
  return <main className="shop-order shop-payment-approved" id="conteudo-principal" onPointerDown={stopAutomatic} onKeyDown={stopAutomatic}>
    <div className="shop-payment-approved__confetti" aria-hidden="true">{Array.from({ length: 14 }, (_, index) => <i key={index} style={{ '--piece': index } as React.CSSProperties} />)}</div>
    <div className="shop-payment-approved__content"><span className="shop-payment-approved__seal" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m4.5 12.8 5 5L19.5 7.5" /></svg></span>
      <h1 ref={title} tabIndex={-1}>Pagamento aprovado</h1>
      <p>{view.totalCents !== null ? money(view.totalCents, view.store) : 'Pagamento confirmado'} · {view.store.branchLabel ?? view.store.name}</p>
      <p>{view.step === 'PENDING_REVIEW' ? 'A loja já recebeu seu pedido e vai confirmar o preparo.' : 'Acompanhe os próximos passos do seu pedido.'}</p>
      <p role="status">{automatic ? "Abrindo acompanhamento…" : "Seu pagamento já está confirmado."}</p>
      <button type="button" className="shop-order__cta" onFocus={stopAutomatic} onClick={proceed}>Acompanhar pedido →</button>
    </div>
  </main>;
}
