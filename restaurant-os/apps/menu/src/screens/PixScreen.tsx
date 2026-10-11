import { useState, type CSSProperties } from 'react';
import { Icon } from '../components/Icon';
import { OrderFreshness } from '../components/OrderFreshness';
import { OrderHeader } from '../components/OrderHeader';
import { money } from '../format';
import type { OrderScreenProps } from '../state/order-view';
import { to } from '../strings-order';
import { useCatalogFooter } from '../state/catalog-footer';
import '../shop-order.css';
import { t } from '../strings';

export function PixScreen({ view }: OrderScreenProps) {
  const { footerRef, footerInFlow, footerHeight } = useCatalogFooter();
  const [checked, setChecked] = useState(false);
  const expired = view.secondsLeft === 0;
  const amount = view.totalCents === null ? null : money(view.totalCents, view.store);
  // Keep the canonical formatted amount intact; only the currency's size changes.
  const amountParts = amount?.match(/^(\D*)(\d[\s\S]*\d|\d)(\D*)$/);
  const timer = view.secondsLeft === null ? null : `${Math.floor(view.secondsLeft / 60)}:${String(view.secondsLeft % 60).padStart(2, '0')}`;
  const subtotal = [view.displayCode ? to.common.order(view.displayCode) : t.track.trailSent, view.store.name].join(' · ');
  return <main className="shop shop-order shop-order--pix shop-order--scroll" id="conteudo-principal" data-screen="pix" data-footer-flow={footerInFlow ? 'true' : undefined} style={{ '--shop-order-footer-height': `${footerHeight}px` } as CSSProperties}>
    <div className="shop-order__content">
    <OrderHeader title={to.pix.title} subtitle={subtotal} onBack={view.onHome} />
    <OrderFreshness view={view} />
    <div className="shop-order__pix-hero">{timer ? <span className={`shop-order__timer${expired ? ' is-expired' : ''}`}><Icon name="clock" />{expired ? to.pix.expired : to.pix.expires(timer)}</span> : null}
      {amount !== null ? <div className="shop-order__amount">{amountParts ? <><small>{amountParts[1]}</small>{amountParts[2]}<small>{amountParts[3]}</small></> : amount}</div> : null}
    </div>
    <section className={`shop-order__pix-card${expired ? ' is-expired' : ''}`} aria-label={to.pix.title}>
      {/* QR, copying, and financial state remain owned by the existing engine. */}
      {view.pixCode ?? view.paymentContent}
      {expired ? <p role="status" className="shop-order__warning">{to.pix.expiredHint}</p> : null}
    </section>
    <ol className="shop-order__pix-steps"><li>{to.pix.stepOne}</li><li>{to.pix.stepTwo}</li><li>{to.pix.stepThree}</li></ol>
    {view.shareActions}
    </div>
    <footer ref={footerRef} className="shop-order__footer">
      <button type="button" className="shop-order__cta" disabled={!view.online || view.checking || view.trackError === 'gone'} onClick={async () => { setChecked(false); try { await view.refresh(); setChecked(true); } catch { /* The shared engine owns the error state. */ } }}>
        {view.checking ? to.common.checking : expired ? to.common.retry : to.pix.verify}
      </button>
      {checked && !view.trackError && view.paymentStatus !== 'PAID' ? <p role="status" className="shop-order__verification">{to.pix.pending}</p> : null}
      <p className="shop-order__bank"><i aria-hidden="true" />{to.pix.waiting}</p>
    </footer>{view.cancelDialog}
  </main>;
}
