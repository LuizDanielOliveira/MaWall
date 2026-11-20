import { PaymentApproved } from '../components/PaymentApproved';
import { OrderSent, sentWhen, type OrderMoment } from '../components/OrderSent';
import { homeEta } from '../state/home-view';
import { lazy, Suspense } from 'react';
import { Icon } from '../components/Icon';
import { StoreContact, hasPublishedPhone } from '../components/StoreContact';
import { OrderDeliveryMap } from '../components/OrderDeliveryMap';
import { OrderFreshness } from '../components/OrderFreshness';
import { OrderHeader } from '../components/OrderHeader';
import { money } from '../format';
import { isBadEnding } from '../state/journey';
import { canReviewOrder, orderEta, orderMap, orderServiceTitle, orderTime, orderTimeline } from '../state/order-presentation';
import { ovenPhotos, ovenStage, ovenTimeline } from '../state/order-oven';
import { readOrders } from '../state/order-history';
import type { OrderScreenProps } from '../state/order-view';
import { to } from '../strings-order';
import { t } from '../strings';
import { NotificationBanner } from '../components/NotificationBanner';
import { useShopShell } from '../state/shop-shell';
import { advanceJourney } from '../state/journey';
import { useCatalogFooter } from '../state/catalog-footer';
import type { CSSProperties } from 'react';
import '../shop-order.css';

const OrderFiscalReceipt = lazy(() => import('../components/OrderFiscalReceipt').then(module => ({ default: module.OrderFiscalReceipt })));

export function TrackingScreen({ view, celebratePayment = false }: OrderScreenProps & { celebratePayment?: boolean }) {
  return <ScopedTrackingScreen key={`${view.slug}\u0000${view.token}`} view={view} celebratePayment={celebratePayment} />;
}

function ScopedTrackingScreen({ view, celebratePayment = false }: OrderScreenProps & { celebratePayment?: boolean }) {
  const [approvalDismissed, setApprovalDismissed] = useState(false);
  const { store, tracked, step } = view;
  const { notify, notificationsEnabled, setNotificationsEnabled, account, goTo, categories } = useShopShell();
  /*
   * "ADICIONE UM E-MAIL PARA RECUPERAR A SENHA" (X9, 02/10/2026). A conta por
   * telefone e senha so se recupera sozinha com e-mail confirmado — e o
   * cadastro nao pede e-mail, de proposito (o dono quer cadastro rapido). O
   * convite vem DEPOIS do pedido, quando a comida ja esta garantida: nunca
   * antes, nunca bloqueando, e uma vez so por conta neste aparelho ("Agora
   * nao" vale para sempre). `paymentLabel` so existe na memoria de quem
   * ACABOU de pedir — um link reaberto nao convida ninguem.
   *
   * SO COM O PEDIDO CONFIRMADO E NADA A PAGAR NA TELA (revisoes da R1+R2: UX
   * M2 e pagamento m-D). Antes de o acompanhamento responder, o envio ainda
   * trava a navegacao e "Adicionar e-mail" era um botao morto; com o QR do Pix
   * por pagar ou o desafio do banco aberto, tocar no convite tirava a pessoa
   * do pagamento — e o desafio abandonado vence e recusa o cartao. O "Agora
   * nao" grava a escolha; o "Adicionar e-mail" so conta como atendido quando a
   * conta de fato abre (`VerifiedAccountScreen`, `param: 'recuperar'`).
   */
  const nudgeKey = account ? `shop:recovery-email-nudge:v1:${account.customerContextRef}` : '';
  const [nudgeDismissed, setNudgeDismissed] = useState(() => { try { return !nudgeKey || window.localStorage.getItem(nudgeKey) === '1'; } catch { return false; } });
  const nudge = Boolean(tracked && account && view.paymentLabel && !view.awaitingPayment && !view.challengeContent && store.capabilities.customerPasswordLogin && !account.recoveryEmailMasked && !nudgeDismissed);
  const dismissNudge = () => { setNudgeDismissed(true); try { window.localStorage.setItem(nudgeKey, '1'); } catch { /* vale nesta aba */ } };
  const { footerRef, footerInFlow, footerHeight } = useCatalogFooter();
  const observed = useRef<{ last: JourneyStep | null; seen: Set<string> }>({ last: null, seen: new Set() });
  /*
   * O MOMENTO NA TELA (20/11/2026). "Pedido enviado!" uma vez, para quem ACABOU de pedir e paga na
   * entrega ou na retirada (`paymentLabel` so existe na memoria de quem acabou de pedir; link
   * reaberto nao comemora). Os outros (aceito, pronto, saiu, entregue) acendem quando a etapa muda
   * COM A TELA ABERTA: o acompanhamento se atualiza sozinho e o efeito abaixo ve a mudanca. Abrir a
   * pagina num pedido que ja andou nao comemora nada: a primeira leitura e a pagina, nao um evento.
   */
  const sentKey = `shop:order-sent:v1:${view.token}`;
  const [moment, setMoment] = useState<OrderMoment | null>(() => {
    if (celebratePayment || !view.paymentLabel || view.step !== 'PENDING_REVIEW' || view.awaitingPayment || view.challengeContent || view.refused || view.tracked?.serviceMode === 'TABLE' || !view.fulfillment) return null;
    try { return window.sessionStorage.getItem(sentKey) !== '1' ? 'sent' : null; } catch { return 'sent'; }
  });
  const [eligibility, setEligibility] = useState<ReviewEligibility | null>(null);
  const [reviewReadFailed, setReviewReadFailed] = useState(false);
  const [reviewReadTick, setReviewReadTick] = useState(0);
  const reviewCandidate = canReviewOrder(store, step);
  const reviewedRating = tracked?.review?.rating;
  useEffect(() => {
    setEligibility(null); setReviewReadFailed(false);
    if (!reviewCandidate) return;
    let live = true;
    const controller = new AbortController();
    void reviewApi.receivedEligibility(view.slug, view.token, controller.signal).then((result) => {
      if (live) setEligibility(result);
    }).catch(() => { if (live) setReviewReadFailed(true); });
    return () => { live = false; controller.abort(); };
  }, [view.slug, view.token, reviewCandidate, reviewedRating, reviewReadTick]);
  // O cartao recusado (R4) e um desfecho: a tela nao promete preparo nem prazo
  // para um pedido que nao foi pago, ainda que o ticket nao tenha fechado. Quem
  // decide e o `DoneScreen` (`view.refused`), o mesmo que escreve o titulo.
  const refused = view.refused;
  const failed = refused || step !== null && isBadEnding(step);
  const table = tracked?.serviceMode === 'TABLE';
  const title = orderServiceTitle(step, tracked, view.title, view.awaitingPayment);
  useEffect(() => {
    const incoming = tracked?.journeyStep;
    if (!incoming) return;
    const stage = incoming === 'ACEITO' || incoming === 'EM_PREPARO' ? 'preparing' : incoming === 'PRONTO' || incoming === 'PRONTO_PARA_RETIRAR' ? 'ready' : incoming;
    const previous = observed.current.last;
    // The first authoritative projection is the page, not a new event. A fresh
    // mount/F5 and another tracking token never replay an old notification.
    if (!previous) { observed.current.last = incoming; observed.current.seen.add(stage); return; }
    if (previous === incoming || advanceJourney(previous, incoming) !== incoming) return;
    observed.current.last = incoming;
    if (observed.current.seen.has(stage)) return;
    observed.current.seen.add(stage);
    if (!failed && !table) setMoment(stage === 'preparing' ? 'preparing' : stage === 'ready' ? 'ready' : stage === 'SAIU_PARA_ENTREGA' ? 'out' : stage === 'ENTREGUE' ? 'done' : null);
    // Desfecho ruim: o corpo inteiro ja esta no cartao do desfecho; o aviso
    // diz o titulo e aponta para ele (no maximo 2 linhas, R5/A1).
    notify(title, failed ? to.tracking.endedNotice : view.body);
  }, [tracked?.journeyStep, title, view.body, notify, failed]);
  const eta = step ? orderEta(step, view.fulfillment, tracked, view.scheduledAt, view.serverNowMs, store, view.awaitingPayment) : null;
  const timeline = step && !refused ? orderTimeline(step, view.fulfillment, tracked, store, view.awaitingPayment) : null;
  const map = orderMap(tracked, step, store);
  /*
   * A PIZZA ASSANDO (prototipo v7): as fotos sao dos sabores DESTE pedido,
   * tiradas do pedido guardado neste aparelho; o anel e a cor da pizza andam
   * com a etapa real. As cinco etapas saem da mesma escada de sempre.
   */
  const photos = useMemo(() => ovenPhotos(readOrders(view.slug).find((order) => order.token === view.token), categories), [view.slug, view.token, categories]);
  const oven = step ? ovenStage(step) : null;
  const rungs = timeline && step ? ovenTimeline(timeline, step, { accepted: to.oven.accepted(store.name), baking: to.oven.baking }, { pizza: photos.pizza, table }) : null;
  // O titulo do cartao fala da PIZZA quando o pedido tem pizza; senao, o titulo de sempre.
  const ovenTitle = !photos.pizza || table ? title : step === 'EM_PREPARO' ? to.oven.inOven : step === 'PRONTO_PARA_RETIRAR' ? to.oven.readyPickup : step === 'SAIU_PARA_ENTREGA' ? to.oven.onTheWay : title;
  const outAt = oven && oven.bake === 3 ? orderTime(tracked?.readyAt, store) : null;
  const items = store.tracking?.showsItems && Array.isArray(tracked?.items) ? tracked.items : null;
  const badge = !failed && view.paymentStatus === 'PAID' ? (view.onlineMethod === 'PIX' ? to.tracking.paidPix : view.onlineMethod === 'CARD' ? to.tracking.paidCard : to.tracking.paid) : null;
  const reviewAvailable = reviewCandidate && (eligibility?.canReview === true || eligibility?.review !== null && eligibility?.review !== undefined);
  const receivingLabel = table ? tracked?.tableLabel ? to.tracking.tableAt(tracked.tableLabel) : to.tracking.tableOrder : view.fulfillment === 'PICKUP' ? store.addressLabel : null;
  const showingApproval = celebratePayment && !approvalDismissed && view.paymentStatus === "PAID" && !failed && step !== "ENTREGUE";
  const [arrived, setArrived] = useState(0);
  function dismissMoment() {
    if (moment === 'sent') { try { window.sessionStorage.setItem(sentKey, '1'); } catch { /* vale nesta tela */ } }
    setMoment(null);
    // O cartao da etapa recebe quem chega: o selo e o texto entram de novo quando a tela de momento sai.
    setArrived((count) => count + 1);
    requestAnimationFrame(() => document.querySelector<HTMLHeadingElement>('.shop-order--tracking .shop-order__heading h1')?.focus({ preventScroll: true }));
  }
  const showingMoment = moment !== null && !showingApproval && Boolean(view.fulfillment);
  const covered = showingApproval || showingMoment;
  function dismissApproval() {
    setApprovalDismissed(true);
    requestAnimationFrame(() => document.querySelector<HTMLHeadingElement>('.shop-order--tracking .shop-order__heading h1')?.focus({ preventScroll: true }));
  }
  // SEM RAMO DE "CARREGANDO" AQUI (R5, bytes do A1-A3): o `DoneScreen` so chama
  // `renderView` depois da primeira leitura — com a etapa nula ele desenha a
  // propria tela de "Carregando seu pedido" e volta antes. O ramo `!step` desta
  // tela nunca era alcancado e pagava bytes no JS de todo cliente.
  return <main className="shop shop-order shop-order--tracking shop-order--scroll" id="conteudo-principal" data-screen="tracking" data-footer-flow={footerInFlow ? 'true' : undefined} style={{ '--shop-order-footer-height': `${footerHeight}px` } as CSSProperties}>
    <div className="shop-order__content" inert={covered} aria-hidden={covered || undefined}>
    <OrderHeader title={view.displayCode ? to.common.order(view.displayCode.replace(/^#+/, '')) : t.track.trailSent} subtitle={table ? store.name : `${store.name} · ${view.fulfillment === 'DELIVERY' ? t.fulfillment.delivery : t.fulfillment.pickup}`} onBack={view.onHome}
      badge={badge ? <span className="shop-order__paid"><Icon name="check" />{badge}</span> : null} />
    <OrderFreshness view={view} />
    {failed ? <section className="shop-order__ending"><span aria-hidden="true"><Icon name="close" /></span><h2>{view.title}</h2><p>{view.body}</p>{tracked?.rejectReason && !refused ? <p>{tracked.rejectReason}</p> : null}</section> : <section className={`shop-order__eta shop-oven${photos.images.length ? ' has-disc' : ''}`} data-bake={oven?.bake} data-wait={step === 'PENDING_REVIEW' ? 'true' : undefined} aria-label={eta?.kicker || title}>
      {step === 'ACEITO' ? <span className="shop-oven__confetti" aria-hidden="true">{Array.from({ length: 14 }, (_, index) => <i key={index} style={{ ['--k' as string]: String(index) }} />)}</span> : null}
      {/* O selo da etapa com as ondas (o mesmo desenho das telas de momento); com foto do pedido, quem fica ali e o disco. */}
      {photos.images.length ? null : <span key={`s${arrived}`} className="shop-order__seal" aria-hidden="true"><i /><i /><i /><Icon name={step === 'PENDING_REVIEW' ? 'clock' : step === 'ACEITO' || step === 'EM_PREPARO' ? 'prep' : step === 'SAIU_PARA_ENTREGA' ? 'navigation' : step === 'ENTREGUE' ? 'check' : 'bag'} /></span>}
      <div key={`t${arrived}`} className="shop-oven__text">
        <p className="shop-order__eta-hint shop-oven__title">{ovenTitle}</p>
        {eta?.kicker && eta.kicker !== title ? <p className="shop-order__eyebrow">{eta.kicker}</p> : null}
        {eta?.hero ? <div className={`shop-order__eta-value${eta.clock ? ' is-clock' : ''}`}>{eta.hero}{eta.small ? <small>{eta.small}</small> : null}</div> : null}
        {eta?.hint ? <p className="shop-order__eta-hint">{eta.hint}</p> : null}
      </div>
      {photos.images.length && oven ? <div className="shop-oven__disc" aria-hidden="true">
        <span className="shop-oven__pizza" data-halves={photos.images.length}>{photos.images.map((src, index) => <img key={src + index} src={src} alt="" decoding="async" />)}</span>
        <svg viewBox="0 0 170 170"><circle cx="85" cy="85" r="76" /><circle className="shop-oven__ring" cx="85" cy="85" r="76" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - oven.progress * 100} /></svg>
      </div> : null}
    </section>}
    {!failed && outAt && photos.images.length ? <section className="shop-order__card shop-oven__out">
      <img src={photos.images[0]} alt={photos.names.length ? to.oven.photoAlt(photos.names.join(' + ')) : ''} decoding="async" />
      <div><strong>{photos.pizza ? to.oven.out(outAt) : to.oven.ready(outAt)}</strong><p>{photos.names.length ? to.oven.hot(photos.names.join(' + ')) : to.oven.plain}</p></div>
    </section> : null}
    {view.paymentContent}{view.challengeContent}
    {rungs ? <section className="shop-order__card shop-order__timeline"><h2>{to.tracking.timeline}</h2><ol aria-label={to.tracking.timeline}>{rungs.map((rung) => <li key={rung.key} className={`is-${rung.state}`} aria-current={rung.state === 'now' ? 'step' : undefined}><span className="shop-order__dot" aria-hidden="true">{rung.state === 'done' ? <Icon name="check" /> : <i />}</span><div><strong>{rung.title}</strong>{rung.hint ? <p>{rung.hint}</p> : null}</div>{rung.time ? <time className="shop-order__when">{rung.time}</time> : null}</li>)}</ol></section> : null}
    {map ? <OrderDeliveryMap key={map} imageUrl={map} view={view} /> : !table && store.tracking?.showsCourier && step === 'SAIU_PARA_ENTREGA' && tracked?.courier ? <section className="shop-order__card shop-order__courier"><span className="shop-order__courier-avatar" aria-hidden="true">{tracked.courier.firstName.slice(0, 2).toLocaleUpperCase(store.locale)}</span><div><strong>{tracked.courier.firstName}</strong>{tracked.courier.vehicle ? <p>{tracked.courier.vehicle}</p> : null}</div><StoreContact store={store} className="shop-order__courier-call" icon="phone" /></section> : null}
    {receivingLabel ? <section className="shop-order__card shop-order__address"><Icon name="pin" /><p>{receivingLabel}</p></section> : null}
    {!table && tracked?.deliveryCode && step === 'SAIU_PARA_ENTREGA' ? <section className="shop-order__card shop-order__delivery-code"><h2>{to.tracking.deliveryCode}</h2><strong>{tracked.deliveryCode}</strong><p>{to.tracking.deliveryCodeHint}</p></section> : null}
    {!failed && step !== 'ENTREGUE' ? <section className="shop-order__card shop-order__notices" aria-label={to.tracking.notices}>
      <button type="button" className="shop-order__notice-toggle" role="switch" aria-checked={notificationsEnabled === true} aria-describedby="tracking-notices-hint" onClick={() => setNotificationsEnabled(!notificationsEnabled)}>
        <span><strong>{to.tracking.notices}</strong><small id="tracking-notices-hint">{to.tracking.noticesHint}</small></span>
        <i className="shop-order__switch" aria-hidden="true"><b /></i>
      </button>
    </section> : null}
    {nudge && !failed ? <section className="shop-order__card shop-order__nudge" aria-labelledby="tracking-nudge-title"><Icon name="info" /><div><strong id="tracking-nudge-title">Proteja o acesso à sua conta</strong><p>Adicione um e-mail para recuperar a senha se um dia esquecer. É opcional.</p><div className="shop-order__nudge-actions"><button type="button" onClick={() => goTo({ step: 'account', param: 'recuperar' })}>Adicionar e-mail</button><button type="button" onClick={dismissNudge}>Agora não</button></div></div></section> : null}
    {items?.length ? <section className="shop-order__card shop-order__items"><h2>{to.tracking.items(items.reduce((sum, item) => sum + item.quantity, 0))}{view.totalCents !== null ? <span>{money(view.totalCents, store)}</span> : null}</h2><ul>{items.map((item, index) => <li key={`${index}:${item.name}`}><b>{item.quantity}×</b><span>{item.name}</span><strong>{money(item.unitCents * item.quantity, store)}</strong></li>)}</ul></section> : null}
    {!items?.length && view.totalCents !== null ? <section className="shop-order__card shop-order__items shop-order__total"><h2>{to.common.total}<span>{money(view.totalCents, store)}</span></h2></section> : null}
    {view.paymentLabel ? <dl className="shop-order__card shop-order__payment"><dt>{t.track.factPayment}</dt><dd>{view.paymentLabel}</dd></dl> : null}
    {view.shareActions}
    {store.capabilities.fiscalReceipt && !table ? <Suspense fallback={null}><OrderFiscalReceipt key={`${view.slug}:${view.token}`} slug={view.slug} token={view.token} online={view.online} /></Suspense> : null}
    </div>
    <footer ref={footerRef} className="shop-order__footer" inert={covered} aria-hidden={covered || undefined}>
      {/* O CARTAO RECUSADO tem UMA saida grande (revisao de UX da R4, M2): o
          pedido de novo com os itens deste, quando o aparelho os guardou; senao
          o pedido novo do zero, que antes era so o link pequeno de baixo. */}
      {refused ? <button type="button" className="shop-order__cta" disabled={view.newOrderBlocked} onClick={view.onReorder ?? view.onNewOrder}><Icon name="bag" />{view.onReorder ? t.orders.again : to.common.newOrder}</button> : reviewAvailable ? <button type="button" className="shop-order__cta" onClick={view.onRate}><Icon name="star" />{eligibility?.review ? to.tracking.reviewed : to.tracking.rate}</button> : hasPublishedPhone(store) ? <StoreContact store={store} className="shop-order__cta is-ink" icon="phone" /> : <p>{to.common.contactUnavailable}</p>}
      {reviewCandidate && reviewReadFailed ? <><p role="status">{to.rate.unavailable}</p><button type="button" className="shop-order__cancel" disabled={!view.online} onClick={() => setReviewReadTick((value) => value + 1)}>{to.common.retry}</button></> : null}
      {view.canCancel ? <button type="button" className="shop-order__cancel" onClick={view.onOpenCancel}>{to.common.cancel}</button> : null}
      {(failed || step === 'ENTREGUE') && !(refused && !view.onReorder) ? <button type="button" className="shop-order__cancel" disabled={view.newOrderBlocked} onClick={view.onNewOrder}>{to.common.newOrder}</button> : null}
      {view.newOrderBlocked ? <p className="shop-order__warning">{to.common.blocked}</p> : null}
    </footer>{showingMoment && moment && view.fulfillment ? <>{/* O aviso de mudanca de etapa continua existindo sob o momento: ele fica na tela depois que o momento fecha sozinho. */}<NotificationBanner /><OrderSent key={moment} kind={moment} storeName={store.name} pickup={view.fulfillment === 'PICKUP'} rungs={rungs ?? []} onContinue={dismissMoment}
      when={moment === 'sent' ? sentWhen(view.fulfillment === 'PICKUP', homeEta(store, view.fulfillment), view.serverNowMs ?? Date.now(), store.locale)
        : eta?.hero && step !== 'ENTREGUE' ? { label: eta.kicker || title, value: eta.hero, note: eta.hint } : null} /></> : showingApproval ? <PaymentApproved view={view} onContinue={dismissApproval} /> : <>{view.cancelDialog}<NotificationBanner /></>}
  </main>;
}
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JourneyStep } from '../api';
import { reviewApi, type ReviewEligibility } from '../api-review';
