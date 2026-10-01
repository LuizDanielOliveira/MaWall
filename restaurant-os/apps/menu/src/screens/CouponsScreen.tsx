import { useEffect, useId, useRef, useState } from 'react';
import { apiCatalog, type PublicCoupon } from '../api-catalog';
import { Icon } from '../components/Icon';
import { money } from '../format';
import { couponChoice, couponDate } from '../state/public-coupons';
import { useShopShell } from '../state/shop-shell';
import { tco } from '../strings-coupons';
import '../shop-coupons.css';

export function CouponsScreen() {
  const shell = useShopShell();
  return <ScopedCouponsScreen key={shell.store?.slug ?? 'loading'} />;
}

function ScopedCouponsScreen() {
  const shell = useShopShell();
  const id = useId();
  const [code, setCode] = useState(shell.couponCode);
  const [coupons, setCoupons] = useState<PublicCoupon[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const [message, setMessage] = useState('');
  const [expandedCode, setExpandedCode] = useState<string | null>(null);
  const store = shell.store;
  const listEnabled = store?.capabilities.couponsList === true;
  const slug = store?.slug;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { setCode(shell.couponCode); }, [shell.couponCode]);
  useEffect(() => {
    if (!listEnabled || !slug) { setCoupons([]); return; }
    let live = true; const controller = new AbortController();
    setLoading(true); setFailed(false);
    void apiCatalog.coupons(slug, { signal: controller.signal }).then((result) => {
      if (live) setCoupons(result.coupons);
    }).catch(() => { if (live) setFailed(true); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; controller.abort(); };
  }, [slug, listEnabled, retry]);
  if (!store) return <p role="status">{tco.loading}</p>;
  const format = (cents: number) => money(cents, store);
  const apply = async (raw: string) => {
    if (busyRef.current || shell.paymentOpen || shell.table?.selected || !store.capabilities.coupon) return;
    setMessage('');
    if (!navigator.onLine) { setMessage(tco.offline); return; }
    const next = raw.trim().toUpperCase();
    if (next && shell.cart.count === 0) {
      shell.setCouponCode(next); setCode(next); setMessage(tco.pending); shell.toast('ok', tco.pending); return;
    }
    busyRef.current = true; setBusy(true);
    try {
      const accepted = await shell.applyCoupon(next);
      if (!alive.current) return;
      if (accepted) {
        setCode(next); shell.toast('ok', next ? tco.accepted(next) : tco.removed);
        if (next) shell.goTo({ step: 'cart' });
      } else if (next && shell.fulfillment === 'DELIVERY' && shell.quote === null) {
        shell.setCouponCode(next); setCode(next); shell.toast('ok', tco.address); shell.goTo({ step: 'cart' });
      } else setMessage(next ? tco.refused : tco.removalFailed);
    } catch { if (alive.current) setMessage(next ? tco.refused : tco.removalFailed); }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  };
  const remove = async () => {
    if (!shell.quote?.coupon?.applied) { shell.setCouponCode(''); setCode(''); setMessage(tco.removed); return; }
    await apply('');
  };
  const disabled = busy || shell.paymentOpen || shell.table?.selected || !store.capabilities.coupon;
  return <main className="shop shop-coupons" id="conteudo-principal" data-screen="coupons">
    <header className="shop-coupons__header"><h1 data-step-title tabIndex={-1}>{tco.title}</h1><p>{tco.branch(store.branchLabel ?? store.name)}</p></header>
    {shell.table?.selected?<p className="shop-coupons__notice" role="status">{tco.table}</p>:null}
    {store.capabilities.coupon ? <form className="shop-coupons__entry" onSubmit={(event) => { event.preventDefault(); void apply(code); }}>
      <label className="shop-coupons__code-label" htmlFor={`${id}-code`}>{tco.code}</label>
      <input id={`${id}-code`} value={code} maxLength={32} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder={tco.placeholder} disabled={disabled} onChange={(event) => setCode(event.target.value.toUpperCase())} />
      <button type="submit" disabled={disabled || !code.trim()}>{busy ? tco.applying : tco.apply}</button>
    </form> : <p className="shop-coupons__notice">{tco.disabled}</p>}
    {message ? <p className="shop-coupons__notice" role="status">{message}</p> : null}
    {loading ? <p className="shop-coupons__notice" role="status">{tco.loading}</p> : null}
    {failed ? <div className="shop-coupons__notice" role="status"><p>{tco.failed}</p>{coupons?.length ? <p>{tco.retained}</p> : null}<button type="button" onClick={() => setRetry((n) => n + 1)}>{tco.retry}</button></div> : null}
    {coupons?.length ? <ul className="shop-coupons__list" aria-label={tco.conditions}>{coupons.map((coupon) => {
      const choice = couponChoice(coupon.code, shell.couponCode, shell.quote);
      const date = couponDate(coupon.endsAt, store.locale, store.timezone);
      const expanded = expandedCode === coupon.code;
      const conditionsId = `${id}-${coupon.code}-conditions`;
      const mode = coupon.appliesToPickup && coupon.appliesToDelivery ? tco.both : coupon.appliesToPickup ? tco.pickup : coupon.appliesToDelivery ? tco.deliveryMode : tco.noMode;
      const conditions = [coupon.minSubtotalCents > 0 ? tco.minimum(format(coupon.minSubtotalCents)) : null, coupon.firstOrderOnly ? tco.first : null, mode].filter(Boolean).join(' · ');
      const summary = [coupon.minSubtotalCents > 0 ? tco.minimumShort(format(coupon.minSubtotalCents)) : null, coupon.firstOrderOnly ? tco.firstShort : null, coupon.appliesToPickup && coupon.appliesToDelivery ? null : coupon.appliesToPickup ? tco.pickupOnly : coupon.appliesToDelivery ? tco.deliveryOnly : tco.noMode].filter(Boolean).join(' · ');
      return <li className="shop-coupons__card" key={coupon.code}>
        <div className="shop-coupons__face"><strong>{coupon.type === 'PERCENT' ? `${coupon.percentOff}%` : coupon.type === 'FIXED' ? format(coupon.amountOffCents!) : tco.delivery}</strong><span aria-label={coupon.type === 'FREE_SHIPPING' ? undefined : tco.off}>{coupon.type === 'FREE_SHIPPING' ? tco.free : 'OFF'}</span></div>
        <div className="shop-coupons__body"><h2>{coupon.headline}</h2>
          {summary ? <p className="shop-coupons__conditions">{summary}</p> : null}
          <div className="shop-coupons__actions"><button type="button" className="shop-coupons__details-toggle" aria-expanded={expanded} aria-controls={conditionsId} aria-label={tco.details(coupon.code)} title={tco.details(coupon.code)} onClick={() => setExpandedCode(expanded ? null : coupon.code)}><code>{coupon.code}</code><Icon name="chevron-down" /></button><button type="button" className={choice === 'applied' ? 'is-applied' : ''} disabled={disabled} aria-label={choice === 'applied' || choice === 'selected' ? `${tco.remove} ${coupon.code}` : `${tco.apply} ${coupon.code}`} onClick={() => { if (choice !== 'available') void remove(); else void apply(coupon.code); }}>{choice === 'applied' ? <><Icon name="check" />{tco.applied}</> : choice === 'selected' ? tco.selected : tco.apply}</button></div>
          <p className="shop-coupons__until">{date ? tco.until(date) : tco.noDeadline}</p>
          <div id={conditionsId} className="shop-coupons__details" hidden={!expanded}>{coupon.description ? <p>{coupon.description}</p> : null}<p>{conditions}</p></div>
        </div>
      </li>;
    })}</ul> : coupons && !loading && !failed ? <section className="shop-coupons__empty"><Icon name="ticket" /><h2>{tco.empty}</h2><p>{tco.emptyHint}</p><button type="button" onClick={() => shell.goTo({ step: 'menu' })}>{tco.browse}</button></section> : null}
    <p className="shop-coupons__disclaimer">{tco.check}</p>
    {shell.couponCode && !shell.quote?.coupon?.applied ? <button type="button" className="shop-coupons__cart" disabled={shell.paymentOpen} onClick={() => shell.goTo({ step: 'cart' })}>{tco.useSelected}</button> : shell.cart.count > 0 ? <button type="button" className="shop-coupons__cart" disabled={shell.paymentOpen} onClick={() => shell.goTo({ step: 'cart' })}>{tco.viewCart}</button> : null}
  </main>;
}
