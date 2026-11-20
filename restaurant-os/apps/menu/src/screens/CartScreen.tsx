import { useEffect, useState } from 'react';
import { CartLines } from '../components/CartLines';
import { CouponChip } from '../components/CouponChip';
import { CouponExpiredNotice } from '../components/CouponRefusalNotice';
import { forgetExpiredChosenCoupon, readExpiredChosenCoupon } from '../state/chosen-coupon';
import { DeliveryProgressBar } from '../components/DeliveryProgressBar';
import { Icon } from '../components/Icon';
import { PriceTicker } from '../components/PriceTicker';
import { Sheet } from '../components/Sheet';
import { AddressSummary } from '../components/AddressSheet';
import { money } from '../format';
import type { MenuCategory, MenuItem, Quote, Store } from '../api';
import { cartUpsell } from '../state/catalog-draft';
import type { CouponSelection } from '../state/coupon';
import { hueOf, initialsOf, maximumOrderState, minimumOrderState, priceFloorOf } from '../state/menu-view';
import { intentsFor, paymentPolicy } from '../state/online-payment';
import { productCoverImage } from '../state/product-media';
import { useShopShell } from '../state/shop-shell';
import { useCatalogFooter } from '../state/catalog-footer';
import { loadDeviceSession } from '../state/device-session';
import { tp } from '../strings-catalog';
import { ta } from '../strings-app';
import { t } from '../strings';

/*
 * A SACOLA 2.0 (prototipo v6, 17/11/2026): a bebida gelada que a pizza pede, a
 * barra da meta do cupom e a faixa "Nada e cobrado agora". Tudo derivado do
 * que a loja publicou — nenhuma frase promete o que a loja nao cumpre.
 */
const BAG_COPY = {
  drinksPizza: 'Pizza pede bebida gelada',
  drinks: 'Uma bebida gelada para acompanhar',
  goalMissing: (value: string, reward: string) => `Faltam ${value} para ganhar ${reward}.`,
  goalReached: (reward: string) => `${reward} garantido!`,
  percent: (value: number) => `${value}% de desconto`,
  amount: (value: string) => `${value} de desconto`,
  freeShipping: 'a entrega grátis',
  freeShippingReached: 'Entrega grátis',
  byPostal: 'pelo CEP',
  delivery: 'Entrega',
  pickup: 'Retirada',
  payLater: (pickup: boolean) => `Nada é cobrado agora. Você paga ${pickup ? 'na retirada' : 'na entrega'}.`,
  payChoose: 'Nada é cobrado ainda. Você escolhe como pagar no próximo passo.',
} as const;

/** A categoria de bebidas pelo NOME que a loja deu (o cadastro nao marca o tipo). */
const DRINKS = /bebida|refrigerante|refri|suco|drink|cerveja|água/i;
const PIZZA = /pizza/i;

/**
 * "PIZZA PEDE BEBIDA GELADA": com a lista manual da loja VAZIA, a vitrine da
 * sacola vem da categoria de bebidas — e some quando ja ha bebida na sacola.
 * A lista manual (`upsellProductIds`) continua mandando quando existe; sem
 * categoria de bebidas, vale a vitrine de sempre (`cartUpsell`).
 */
function drinkUpsell(categories: MenuCategory[], curated: string[], inCart: (id: string) => number): MenuItem[] | null {
  if (curated.length) return null;
  const drinks = categories.find((category) => DRINKS.test(category.name));
  if (!drinks) return null;
  if (drinks.items.some((item) => inCart(item.id) > 0)) return [];
  return drinks.items.filter((item) => item.available).slice(0, 6);
}

/**
 * A META DO CUPOM: so com um piso REAL — o da regra que a cotacao devolveu
 * (aplicado ou recusado por valor minimo) ou o do cupom de boas-vindas que a
 * pessoa escolheu. Sem piso publicado, nao ha barra: inventar meta seria
 * prometer um desconto que o servidor nao conhece.
 */
function couponGoal(quote: Quote | null, selection: CouponSelection, store: Store, format: (value: number) => string) {
  const coupon = quote?.coupon;
  const welcome = store.welcomeCoupon;
  let minCents = 0;
  let reward = '';
  let reached = '';
  if (coupon?.code && (coupon.rule || coupon.minSubtotalCents)) {
    const rule = coupon.rule;
    minCents = rule?.minSubtotalCents ?? coupon.minSubtotalCents ?? 0;
    reward = rule?.type === 'FREE_SHIPPING' ? BAG_COPY.freeShipping
      : rule?.percentOff ? BAG_COPY.percent(rule.percentOff)
      : rule?.amountOffCents ? BAG_COPY.amount(format(rule.amountOffCents)) : '';
    reached = rule?.type === 'FREE_SHIPPING' ? BAG_COPY.freeShippingReached : reward.charAt(0).toUpperCase() + reward.slice(1);
  } else if (welcome && selection.kind !== 'none' && selection.code === welcome.code) {
    minCents = welcome.minSubtotalCents;
    reward = welcome.percentOff ? BAG_COPY.percent(welcome.percentOff)
      : welcome.amountOffCents ? BAG_COPY.amount(format(welcome.amountOffCents)) : '';
    reached = reward.charAt(0).toUpperCase() + reward.slice(1);
  }
  return minCents > 0 && reward ? { minCents, reward, reached } : null;
}

export type CartScreenProps = {
  onStepQuantity: (index: number, delta: 1 | -1) => boolean;
  addressSheetOpen?: boolean; onOpenAddressSheet?: () => void; onCloseAddressSheet?: () => void;
  onNewAddress?: () => void; addressLabel?: string | null; couponsReady?: boolean; publicCouponsCount?: number | null;
};
export function CartScreen({ onStepQuantity, addressSheetOpen = false, onOpenAddressSheet, onCloseAddressSheet, onNewAddress, addressLabel, couponsReady = false, publicCouponsCount }: CartScreenProps) {
  const shell = useShopShell();
  const { footerRef, footerInFlow, footerHeight } = useCatalogFooter(Boolean(shell.store && shell.categories && shell.cart.lines.length));
  // O perfil de dispositivo do cartao comeca na SACOLA (revisao de pagamento da
  // R1+R2, m-C): so no fechamento ele nao tinha tempo de chegar antes do Pagar.
  const cardOnline = shell.store?.onlinePayment?.card?.mode === 'offered';
  useEffect(() => { if (cardOnline) loadDeviceSession(); }, [cardOnline]);
  /*
   * O CUPOM QUE SAIU POR PRAZO (onda R3, UX m10): lido UMA vez, na montagem
   * (sem salto de layout: nasce na primeira pintura), e o registro sai em
   * seguida — o aviso vale para esta visita a sacola, nao para todas.
   */
  const slug = shell.store?.slug ?? null;
  const [expiredCoupon, setExpiredCoupon] = useState(() => readExpiredChosenCoupon(slug));
  useEffect(() => {
    if (!slug) return;
    const code = expiredCoupon || readExpiredChosenCoupon(slug);
    if (!code) return;
    forgetExpiredChosenCoupon(slug);
    if (!expiredCoupon) setExpiredCoupon(code);
  }, [slug, expiredCoupon]);
  if (!shell.store || !shell.categories) return <p role="status">{tp.product.loading}</p>;
  const store = shell.store;
  const tableSelected = shell.table.selected;
  const format = (value: number) => money(value, { currency: store.currency, locale: store.locale });
  const browse = () => shell.goTo({ step: 'menu' });
  const minimum = minimumOrderState(shell.cart.subtotalCents, store.minOrderCents);
  const maximum = maximumOrderState(shell.cart.subtotalCents, shell.cart.count, store.maxOrderCents, store.maxItems);
  const full = shell.cart.lines.length > 0;
  // Sem agendamento (onda R3): loja fechada nao leva a um checkout que nao envia.
  const available = shell.canOrder;
  const disabled = shell.paymentOpen;
  const popular = shell.categories.flatMap((category) => category.items).filter((item) => item.available && typeof item.popularity === 'number').sort((a, b) => a.popularity! - b.popularity!)[0];
  const drinks = drinkUpsell(shell.categories, store.upsellProductIds ?? [], shell.inCart);
  const upsell = drinks ?? cartUpsell(shell.categories, store.upsellProductIds ?? [], shell.inCart);
  const pizzaInCart = shell.categories.some((category) => PIZZA.test(category.name) && category.items.some((item) => shell.inCart(item.id) > 0));
  const upsellTitle = drinks ? (pizzaInCart ? BAG_COPY.drinksPizza : BAG_COPY.drinks) : tp.cart.upsell;
  const delivering = !tableSelected && shell.fulfillment === 'DELIVERY';
  const threshold = store.delivery?.freeAboveCents;
  const newAddress = onNewAddress ?? (() => shell.goTo({ step: 'address' }));
  const goalFound = !tableSelected && store.capabilities?.coupon ? couponGoal(shell.quote, shell.couponSelection, store, format) : null;
  const goalMissingCents = goalFound ? Math.max(0, goalFound.minCents - shell.cart.subtotalCents) : 0;
  /*
   * A BARRA SO PROMETE O QUE O SERVIDOR CONFIRMOU (19/11/2026). Com o valor
   * minimo ja atingido, "garantido!" so aparece com o cupom APLICADO pela
   * cotacao; e um cupom recusado por outro motivo (vencido, nao vale aqui) nao
   * mostra meta nenhuma — a tela dizia "Nao aplicado" e, logo abaixo, "30% de
   * desconto garantido!".
   */
  const selection = shell.couponSelection;
  const goal = goalFound && (goalMissingCents > 0 ? selection.kind !== 'refused' || selection.missingCents !== undefined : selection.kind === 'applied') ? goalFound : null;
  /*
   * "NADA E COBRADO AGORA" so quando e verdade: sem Pix nem cartao online a
   * conta inteira e paga na entrega ou na retirada. Com o online oferecido ao
   * lado do pagamento na porta, a frase vira "voce escolhe no proximo passo";
   * com o pre-pagamento exigido (so formas online), ela some.
   */
  const intents = intentsFor(paymentPolicy(store.onlinePayment, store.onDeliveryPayment, shell.totals.totalCents));
  const onlineCount = intents.filter((intent) => intent === 'PIX_ONLINE' || intent === 'CARD_ONLINE').length;
  const payNote = tableSelected || !intents.length ? null : onlineCount === 0 ? BAG_COPY.payLater(!delivering) : onlineCount < intents.length ? BAG_COPY.payChoose : null;
  const quotedStreet = delivering && shell.quote?.address ? (shell.quote.address.street || shell.quote.address.district || null) : null;
  /*
   * O AVISO DO CUPOM VENCIDO SOME NO TOQUE, e o foco nao cai no `body`
   * (revisao de UX da R3, M1): pelo teclado, "Dispensar" e "Aplicar de novo"
   * deixavam o proximo Tab recomecar do topo do documento. O foco vai ao
   * primeiro botao do cupom, logo abaixo: o "Adicionar cupom" depois de
   * dispensar, ou o cupom que voltou a ser conferido depois de reaplicar.
   */
  const settleExpired = () => {
    setExpiredCoupon('');
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.shop-cart__coupon button')?.focus());
  };
  const lines = <CartLines lines={shell.cart.lines} categories={shell.categories} format={format} onEdit={shell.editLine} onRemove={shell.removeLine} onStepQuantity={onStepQuantity} disabled={disabled} reducedMotion={shell.reducedMotion} />;
  return <main id="conteudo-principal" className="shop-cart shop-cart--v6" data-has-footer={full ? 'true' : undefined} data-footer-flow={footerInFlow ? 'true' : undefined} style={{ ['--shop-catalog-footer-height' as string]: `${footerHeight}px` }}>
    <div className="shop-cart__scroll">
    <header className="shop-catalog__header"><button type="button" className="shop-catalog__back" aria-label={tp.product.back} onClick={browse}><Icon name="chevron-left" /></button><div><h1 data-step-title="cart" tabIndex={-1}>{tp.cart.title}</h1><p>{tp.cart.count(shell.cart.count)} · {tableSelected ? ta.table.mode : delivering ? BAG_COPY.delivery : BAG_COPY.pickup}</p></div></header>
    {!full ? <div className="shop-cart__empty"><Icon name="bag" /><h2>{tp.cart.empty}</h2><p>{popular ? tp.cart.popular(popular.name) : tp.cart.emptyHint}</p><button type="button" className="shop-btn shop-btn--primary" onClick={browse}>{tp.cart.browse}</button></div> : <>
      <section className="shop-cart__items">{lines}<button type="button" className="shop-cart__more" onClick={browse} disabled={disabled}><Icon name="plus" />{tp.cart.more}</button></section>
      {upsell.length ? <section className="shop-cart__upsell" aria-label={upsellTitle}><header><h2>{upsellTitle}</h2>{drinks ? null : <p>{tp.cart.upsellHint}</p>}</header><ul>{upsell.map((item) => {
        const image = productCoverImage(item);
        const floor = priceFloorOf(item);
        return <li key={item.id}><div className="shop-cart__upsellmedia" style={{ ['--h' as string]: String(hueOf(item.name)) }}><span aria-hidden="true">{initialsOf(item.name)}</span>{image ? <img src={image} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} /> : null}<button type="button" disabled={disabled || !available} aria-label={tp.cart.addNamed(item.name)} onClick={() => { if (shell.supportsQuickAdd(item)) shell.quickAdd(item); else shell.openProduct(item); }}><Icon name="plus" /></button></div><strong>{item.name}</strong><span className="shop-price">{floor.approximate ? tp.product.from : ''}{format(floor.cents)}</span></li>;
      })}</ul></section> : null}
      {tableSelected ? <section className="shop-cart__address"><h2>{ta.table.mode}</h2><p>{shell.table.label ?? ta.table.hint}</p></section> : delivering ? <section className="shop-cart__address" aria-label={tp.cart.address}>
        {/* O endereco como o cartao do prototipo: o convite tracejado sem
            endereco; a rua confirmada pela cotacao, em verde, com "Trocar". */}
        <AddressSummary street={quotedStreet} detail={quotedStreet ? addressLabel : null} disabled={disabled} onChange={onOpenAddressSheet ?? newAddress} />
      </section> : null}
      {!tableSelected && store.capabilities?.coupon && expiredCoupon && !shell.couponCode ? <CouponExpiredNotice code={expiredCoupon} disabled={disabled}
        onReapply={() => { const code = expiredCoupon; settleExpired(); void shell.applyCoupon(code); }} onDismiss={settleExpired} /> : null}
      {!tableSelected && store.capabilities?.coupon ? <CouponChip quote={shell.quote} initialCode={shell.couponCode} apply={shell.applyCoupon} format={format} disabled={disabled} needsAddress={shell.fulfillment === 'DELIVERY' && !shell.quote} publicCount={store.capabilities.couponsList ? publicCouponsCount : null} onList={couponsReady && store.capabilities.couponsList ? () => shell.goTo({ step: 'coupons' }) : undefined} selection={shell.couponSelection} checking={shell.couponChecking} onRemove={shell.removeCoupon} /> : null}
      {goal ? <div className="shop-cart__goal" role="status">
        {/* A barra e geometria (a frase ao lado diz o numero); o leitor de
            tela ouve so a frase. */}
        <span className="shop-cart__goaltrack" aria-hidden="true"><i style={{ inlineSize: `${Math.min(100, Math.round((shell.cart.subtotalCents / goal.minCents) * 100))}%` }} /></span>
        <p>{goalMissingCents > 0 ? BAG_COPY.goalMissing(format(goalMissingCents), goal.reward) : <strong>{BAG_COPY.goalReached(goal.reached)}</strong>}</p>
      </div> : null}
      <section className="shop-cart__totals" aria-label={t.cart.total}>
        <div><span>{t.cart.subtotal}</span><strong>{format(shell.totals.subtotalCents)}</strong></div>
        {shell.totals.discountCents > 0 ? <div className="shop-cart__discount"><span>{tp.cart.coupon}</span><strong>− {format(shell.totals.discountCents)}</strong></div> : null}
        <div><span>{shell.feeLabel}</span><strong>{delivering && !shell.quote ? BAG_COPY.byPostal : format(shell.totals.feeCents)}</strong></div>
        <div className="shop-cart__total"><strong>{t.cart.total}</strong><strong className="shop-price"><PriceTicker value={format(shell.totals.totalCents)} /></strong></div>
        {delivering && typeof threshold === 'number' && threshold > 0 ? <DeliveryProgressBar thresholdCents={threshold} subtotalCents={shell.cart.subtotalCents} confirmedFree={Boolean(shell.quote?.delivery.withinRange && (shell.quote.totals?.feeCents ?? shell.quote.delivery.feeCents) === 0)} format={format} /> : null}
        {!tableSelected && store.capabilities?.loyalty && store.loyalty && shell.account && shell.pointsPreview !== null ? <p className="shop-cart__points"><Icon name="spark" />{tp.cart.points(shell.pointsPreview, store.loyalty.name)}</p> : null}
        {!tableSelected && store.capabilities?.loyalty && store.capabilities.customerLogin && store.loyalty && !shell.account ? <p className="shop-product__rule">{tp.cart.loginPoints}</p> : null}
        {!minimum.reached ? <p className="shop-catalog__error">{tp.cart.minimum(format(minimum.missingCents))}</p> : null}
        {maximum.blocked ? <p className="shop-catalog__error">{tp.cart.maximum}</p> : null}
        {!available ? <p className="shop-catalog__error">{tp.cart.closed}</p> : null}
      </section>
      {payNote ? <p className="shop-cart__shield"><Icon name="check" /><span>{payNote}</span></p> : null}
    </>}
    </div>
    {full ? <footer ref={footerRef} className="shop-cart__footer"><button type="button" className="shop-btn shop-btn--primary shop-order__cta" disabled={disabled || !available || !minimum.reached || maximum.blocked} onClick={() => void shell.enterCheckout()}><span>{t.cart.checkout}</span><strong className="shop-price"><PriceTicker value={format(shell.totals.totalCents)} /></strong></button></footer> : null}
    {!tableSelected && addressSheetOpen && onCloseAddressSheet ? <Sheet title={tp.cart.chooseAddress} onClose={onCloseAddressSheet}><p className="shop-product__rule">{tp.cart.addressConfirm}</p><ul className="shop-cart__addresses">{shell.customer.addresses.map((address) => <li key={address.id}><button type="button" disabled={disabled} onClick={() => { onCloseAddressSheet(); shell.useSavedAddress(address); }}><Icon name="pin" /><span><strong>{address.label}</strong><small>{t.address.postalCodeLabel} {address.postalCode} · {address.number}</small></span><Icon name="chevron-right" /></button></li>)}</ul><button type="button" className="shop-btn" disabled={disabled} onClick={() => { onCloseAddressSheet(); newAddress(); }}><Icon name="plus" />{tp.cart.newAddress}</button></Sheet> : null}
  </main>;
}
