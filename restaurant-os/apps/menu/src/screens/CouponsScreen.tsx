import { useEffect, useId, useRef, useState } from 'react';
import { apiCatalog, type PublicCoupon } from '../api-catalog';
import { CouponRefusalNotice } from '../components/CouponRefusalNotice';
import { Icon } from '../components/Icon';
import { money } from '../format';
import { couponRefusalText } from '../state/coupon';
import { couponChoice, couponDate, couponIneligibility } from '../state/public-coupons';
import { useShopShell } from '../state/shop-shell';
import { ta } from '../strings-app';
import { tco } from '../strings-coupons';
import '../shop-coupons.css';
import { t } from '../strings';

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
  /*
   * COM CONTA, A LISTA E DA CONTA (02/10/2026). O dono via os dois cupons de
   * 1o pedido como "validos", com "Aplicar", numa conta que ja tinha pedido.
   * Lida com o Bearer, a lista traz a elegibilidade de quem esta logado (sem
   * cache compartilhado — ver `apiCatalog.couponsForAccount`); sem conta, e a
   * mesma lista anonima e cacheavel de sempre. Trocar de conta relê.
   */
  const token = shell.account?.token ?? null;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { setCode(shell.couponCode); }, [shell.couponCode]);
  useEffect(() => {
    if (!listEnabled || !slug) { setCoupons([]); return; }
    let live = true; const controller = new AbortController();
    setLoading(true); setFailed(false);
    const read = token ? apiCatalog.couponsForAccount(slug, token, { signal: controller.signal }) : apiCatalog.coupons(slug, { signal: controller.signal });
    void read.then((result) => {
      if (live) setCoupons(result.coupons);
    }).catch(() => { if (live) setFailed(true); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; controller.abort(); };
  }, [slug, listEnabled, retry, token]);
  if (!store) return <p role="status">{tco.loading}</p>;
  const format = (cents: number) => money(cents, store);
  const refusal = shell.couponRefusal;
  const apply = async (raw: string) => {
    if (busyRef.current || shell.paymentOpen || shell.table?.selected || !store.capabilities.coupon) return;
    setMessage('');
    if (!navigator.onLine) { setMessage(tco.offline); return; }
    const next = raw.trim().toUpperCase();
    /*
     * O CODIGO QUE A LISTA JA SABE QUE NAO VALE PARA A CONTA (revisao de UX da
     * onda R0, M3). Digitar `BEMVINDO10` numa conta que ja pediu virava
     * "Código selecionado. Vamos conferir na sacola." (duas vezes: frase e
     * toast) com "Conferir na sacola" — logo acima do cartao do MESMO cupom
     * dizendo que ele nao vale. Agora ele nao e escolhido, e o motivo e dito
     * uma vez, na linha de status.
     */
    const known = next ? coupons?.find((coupon) => coupon.code === next) : undefined;
    const ineligible = known ? couponIneligibility(known) : null;
    if (ineligible) {
      setMessage(ta.coupon.refused(next, ineligible === 'FIRST_ORDER_USED' ? ta.coupon.first : ta.coupon.limit));
      return;
    }
    if (next && shell.cart.count === 0) {
      // Um canal so: a frase em linha (o toast repetia a mesma frase).
      shell.setCouponCode(next); setCode(next); setMessage(tco.pending); return;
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
  // Tirar e do App (02/10/2026): aplicado recota sem o cupom; escolhido ou
  // recusado sai na hora, porque o token da tela nao o carrega.
  const remove = async () => {
    if (busyRef.current || shell.paymentOpen) return;
    busyRef.current = true; setBusy(true); setMessage('');
    try {
      const removed = await shell.removeCoupon();
      if (!alive.current) return;
      if (removed) { setCode(''); setMessage(tco.removed); } else setMessage(tco.removalFailed);
    } catch { if (alive.current) setMessage(tco.removalFailed); }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  };
  const disabled = busy || shell.paymentOpen || shell.table?.selected || !store.capabilities.coupon;
  // Quem a conta ja nao pode usar vai para o fim, apagado e sem "Aplicar"; a
  // ordem do servidor vale dentro de cada grupo.
  const usable = coupons?.filter((coupon) => couponIneligibility(coupon) === null) ?? [];
  const spent = coupons?.filter((coupon) => couponIneligibility(coupon) !== null) ?? [];
  // A recusa de um codigo DIGITADO (fora da lista) aparece no topo; a de um
  // cupom listado aparece no proprio cartao.
  const typedRefusal = refusal && !coupons?.some((coupon) => coupon.code === refusal.code) ? refusal : null;
  const card = (coupon: PublicCoupon) => {
    const ineligible = couponIneligibility(coupon);
    const choice = couponChoice(coupon.code, shell.couponCode, shell.quote);
    const date = couponDate(coupon.endsAt, store.locale, store.timezone);
    const expanded = expandedCode === coupon.code;
    const conditionsId = `${id}-${coupon.code}-conditions`;
    const mode = coupon.appliesToPickup && coupon.appliesToDelivery ? tco.both : coupon.appliesToPickup ? t.fulfillment.pickup : coupon.appliesToDelivery ? t.fulfillment.delivery : tco.noMode;
    const conditions = [coupon.minSubtotalCents > 0 ? tco.minimum(format(coupon.minSubtotalCents)) : null, coupon.firstOrderOnly ? tco.first : null, mode].filter(Boolean).join(' · ');
    const summary = [coupon.minSubtotalCents > 0 ? tco.minimumShort(format(coupon.minSubtotalCents)) : null, coupon.firstOrderOnly ? ta.welcome.first : null, coupon.appliesToPickup && coupon.appliesToDelivery ? null : coupon.appliesToPickup ? tco.pickupOnly : coupon.appliesToDelivery ? tco.deliveryOnly : tco.noMode].filter(Boolean).join(' · ');
    const why = ineligible === 'FIRST_ORDER_USED' ? ta.coupon.first : ineligible === 'LIMIT_REACHED' ? ta.coupon.limit
      : refusal?.code === coupon.code ? couponRefusalText(refusal.reason, refusal.missingCents ? format(refusal.missingCents) : null) : null;
    // m8: no cartao apagado o motivo ja diz tudo ("Só no 1º pedido — …"); o
    // resumo "1º pedido" logo acima dele so repetia.
    return <li className={ineligible ? 'shop-coupons__card is-ineligible' : 'shop-coupons__card'} key={coupon.code} data-eligibility={coupon.eligibility}>
      <div className="shop-coupons__face"><strong>{coupon.type === 'PERCENT' ? `${coupon.percentOff}%` : coupon.type === 'FIXED' ? format(coupon.amountOffCents!) : tco.delivery}</strong><span aria-label={coupon.type === 'FREE_SHIPPING' ? undefined : tco.off}>{coupon.type === 'FREE_SHIPPING' ? tco.free : 'OFF'}</span></div>
      <div className="shop-coupons__body"><h2>{coupon.headline}</h2>
        {summary && !ineligible ? <p className="shop-coupons__conditions">{summary}</p> : null}
        {why ? <p className="shop-coupons__reason"><Icon name="info" />{why}</p> : null}
        <div className="shop-coupons__actions"><button type="button" className="shop-coupons__details-toggle" aria-expanded={expanded} aria-controls={conditionsId} aria-label={tco.details(coupon.code)} title={tco.details(coupon.code)} onClick={() => setExpandedCode(expanded ? null : coupon.code)}><code>{coupon.code}</code><Icon name="chevron-down" /></button>{ineligible ? null : <button type="button" className={choice === 'applied' ? 'is-applied' : ''} disabled={disabled} aria-label={choice === 'applied' || choice === 'selected' ? `${t.coupon.remove} ${coupon.code}` : `${t.coupon.apply} ${coupon.code}`} onClick={() => { if (choice !== 'available') void remove(); else void apply(coupon.code); }}>{choice === 'applied' ? <><Icon name="check" />{tco.applied}</> : choice === 'selected' ? tco.selected : t.coupon.apply}</button>}</div>
        <p className="shop-coupons__until">{date ? tco.until(date) : tco.noDeadline}</p>
        <div id={conditionsId} className="shop-coupons__details" hidden={!expanded}>{coupon.description ? <p>{coupon.description}</p> : null}<p>{conditions}</p></div>
      </div>
    </li>;
  };
  return <main className="shop shop-coupons" id="conteudo-principal" data-screen="coupons">
    <header className="shop-coupons__header"><h1 data-step-title tabIndex={-1}>{ta.tabs.coupons}</h1><p>{tco.branch(store.branchLabel ?? store.name)}</p></header>
    {shell.table?.selected?<p className="shop-coupons__notice" role="status">{tco.table}</p>:null}
    {store.capabilities.coupon ? <form className="shop-coupons__entry" onSubmit={(event) => { event.preventDefault(); void apply(code); }}>
      <label className="shop-coupons__code-label" htmlFor={`${id}-code`}>{tco.code}</label>
      <input id={`${id}-code`} value={code} maxLength={32} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder={tco.placeholder} disabled={disabled} onChange={(event) => setCode(event.target.value.toUpperCase())} />
      <button type="submit" disabled={disabled || !code.trim()}>{busy ? t.coupon.checking : t.coupon.apply}</button>
    </form> : <p className="shop-coupons__notice">{tco.disabled}</p>}
    {typedRefusal ? <CouponRefusalNotice refusal={typedRefusal} disabled={disabled} onRemove={() => { shell.dismissCouponRefusal(); setCode(''); setMessage(''); }} /> : null}
    {/* Recusa registrada ja fala pelo cartao (e foi anunciada pela casca). */}
    {message && !(refusal && message === tco.refused) ? <p className="shop-coupons__notice" role="status">{message}</p> : null}
    {loading ? <p className="shop-coupons__notice" role="status">{tco.loading}</p> : null}
    {failed ? <div className="shop-coupons__notice" role="status"><p>{tco.failed}</p>{coupons?.length ? <p>{tco.retained}</p> : null}<button type="button" onClick={() => setRetry((n) => n + 1)}>{t.errors.retry}</button></div> : null}
    {usable.length ? <ul className="shop-coupons__list" aria-label={tco.conditions}>{usable.map(card)}</ul> : null}
    {/* M3: com conta e nada utilizavel, a tela diz isso antes do grupo apagado. */}
    {token && coupons && !usable.length && spent.length ? <p className="shop-coupons__notice" role="status">{tco.noneForAccount}</p> : null}
    {spent.length ? <section className="shop-coupons__spent" aria-labelledby={`${id}-spent`}><h2 id={`${id}-spent`} className="shop-coupons__subhead">{tco.unavailable}</h2><ul className="shop-coupons__list">{spent.map(card)}</ul></section> : null}
    {coupons && !coupons.length && !loading && !failed ? <section className="shop-coupons__empty"><Icon name="ticket" /><h2>{tco.empty}</h2><p>{tco.emptyHint}</p><button type="button" onClick={() => shell.goTo({ step: 'menu' })}>{tco.browse}</button></section> : null}
    <p className="shop-coupons__disclaimer">{tco.check}</p>
    {shell.couponCode && !shell.quote?.coupon?.applied ? <button type="button" className="shop-coupons__cart" disabled={shell.paymentOpen} onClick={() => shell.goTo({ step: 'cart' })}>{tco.useSelected}</button> : shell.cart.count > 0 ? <button type="button" className="shop-coupons__cart" disabled={shell.paymentOpen} onClick={() => shell.goTo({ step: 'cart' })}>{ta.home.bag}</button> : null}
  </main>;
}
