import type { JourneyStep, Store } from '../api';
import type { PastOrder } from '../state/order-history';
import type { ConfirmedOrderTransaction } from '../state/public-order-transaction';
import { currentOrderCard, deviceOrderDate, orderReviewAvailable, type OrderCardFacts } from '../state/public-orders';
import { useOrderCardReads } from '../components/OrderHistoryCards';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { money } from '../format';
import { th } from '../strings-orders';
import { useEffect, useRef, useState } from 'react';
import '../shop-orders.css';
import { apiCustomer, type CustomerOrder, type CustomerSession } from '../api-customer';
import { useShopShell } from '../state/shop-shell';

export type OrdersScreenProps = {
  account?: CustomerSession | null;
  store: Store; orders: PastOrder[]; onTrack: (order: PastOrder) => void;
  onReorder: (order: PastOrder) => void; onForget: () => void; onBack: () => void;
  activeOrders?: ConfirmedOrderTransaction[]; onOpenActive?: (token: string) => void;
  onSettled?: (token: string) => void; onRate?: (order: PastOrder) => void;
  disabled?: boolean;
};
function labelOf(step: JourneyStep | undefined): string {
  return step && step !== 'PENDING_REVIEW' ? th.states[step] ?? th.sent : th.sent;
}
function modeOf(facts: OrderCardFacts | null): string | null {
  return !facts ? null : facts.serviceMode === 'TABLE' ? facts.tableLabel ?? th.table : facts.fulfillment === 'DELIVERY' ? th.delivery : th.pickup;
}
export function OrdersScreen(props: OrdersScreenProps) {
  if (props.account) return <AccountOrders key={props.account.customerContextRef} {...props} account={props.account} />;
  return <ScopedOrdersScreen key={props.store.slug} {...props} />;
}

function AccountOrders({ store, account, onBack, disabled }: OrdersScreenProps & { account: CustomerSession }) {
  const shell = useShopShell();
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [loading, setLoading] = useState(true); const [failed, setFailed] = useState(false); const [attempt, setAttempt] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { const controller = new AbortController(); setLoading(true); setFailed(false);
    void apiCustomer.orders(store.slug, account.token, controller.signal).then(result => { if (!controller.signal.aborted) setOrders(result); }).catch(() => { if (!controller.signal.aborted) setFailed(true); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [store.slug, account.token, attempt]);
  return <main className="shop shop-orders" id="conteudo-principal" data-screen="orders"><header className="shop-orders__header"><h1 ref={title} data-step-title="orders" tabIndex={-1}>Meus pedidos</h1><p>Pedidos da sua conta nesta rede</p></header>
    {loading ? <p role="status">Buscando seus pedidos…</p> : null}
    {failed ? <p role="alert" className="shop-error">Não foi possível carregar os pedidos da conta. Tente novamente.</p> : null}
    <ul className="shop-orders__list">{orders.map((order, index) => <li className="shop-orders__card" key={order.trackingToken ?? `${order.placedAt}:${index}`}><header><div><h3>{order.displayCode ? `Pedido ${order.displayCode}` : 'Pedido'} · {order.branchLabel ?? order.branchSlug}</h3><p>{new Intl.DateTimeFormat(store.locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: store.timezone }).format(new Date(order.placedAt))} · {order.fulfillment === 'DELIVERY' ? 'Entrega' : order.fulfillment === 'TABLE' ? 'Na mesa' : 'Retirada'}</p></div><strong className="shop-orders__amount">{money(order.totalCents, store)}</strong></header><p className="shop-orders__items">{order.itemsText}</p><p className="shop-orders__status">{labelOf(order.journeyStep as JourneyStep)}</p>
      {order.trackingToken && order.branchSlug ? <div className="shop-orders__actions">{order.branchSlug === store.slug ? <button type="button" disabled={disabled} onClick={() => shell.goTo({ step: 'done', token: order.trackingToken! })}>Acompanhar pedido</button> : <a href={`/pedir/${encodeURIComponent(order.branchSlug)}/p/${encodeURIComponent(order.trackingToken)}`}>Acompanhar na filial</a>}</div> : <p>O acompanhamento deste pedido não está mais disponível.</p>}
    </li>)}</ul>
    {!loading && !failed && orders.length === 0 ? <section className="shop-orders__empty"><Icon name="orders" /><h2>Seu próximo pedido começa aqui</h2><p>Os pedidos feitos com esta conta aparecerão nesta lista.</p><button type="button" onClick={onBack}>Ver cardápio</button></section> : null}
    <div className="shop-orders__tools"><button type="button" disabled={loading} onClick={() => setAttempt(value => value + 1)}><Icon name="refresh" />Atualizar pedidos</button></div>
  </main>;
}

function ScopedOrdersScreen({ store, orders, onTrack, onReorder, onForget, onBack, activeOrders = [], onOpenActive, onSettled, onRate, disabled = false }: OrdersScreenProps) {
  const title = useRef<HTMLHeadingElement>(null);
  const [forgetOpen, setForgetOpen] = useState(false);
  const { reads, refresh, loading } = useOrderCardReads(store.slug,
    [...orders.filter((order) => order.slug === store.slug).map((order) => order.token), ...activeOrders.map((order) => order.outcome.result.trackingToken)],
    store.capabilities.reviews === true, onSettled);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  const active = [...activeOrders].reverse().filter((order) => currentOrderCard(reads[order.outcome.result.trackingToken]));
  const currentTokens = new Set(active.map((order) => order.outcome.result.trackingToken));
  const previous = orders.filter((order) => order.slug === store.slug && !currentTokens.has(order.token));
  return <main className="shop shop-orders" id="conteudo-principal" data-screen="orders">
    <header className="shop-orders__header"><h1 ref={title} data-step-title="orders" tabIndex={-1}>{th.title}</h1><p>{th.device}</p></header>
    {active.length ? <ul className="shop-orders__active">{active.map((order) => {
      const token = order.outcome.result.trackingToken;
      const read = reads[token]; const facts = read?.facts ?? null;
      const history = orders.find((past) => past.token === token && past.slug === store.slug);
      const count = facts?.items?.reduce((n, item) => n + item.quantity, 0) ?? history?.lines.reduce((n, item) => n + item.quantity, 0);
      return <li key={token}><button type="button" className="shop-orders__current" disabled={disabled || !onOpenActive && !history} onClick={() => { if (onOpenActive) onOpenActive(token); else if (history) onTrack(history); }}>
        <span className="shop-orders__current-icon"><Icon name="prep" /></span>
        <span className="shop-orders__current-text"><span className="shop-orders__eyebrow">{read?.error ? th.lastKnown : facts ? th.active : th.saved}{facts?.displayCode ? ` · ${facts.displayCode}` : ''}</span>
          <strong>{facts ? labelOf(facts.journeyStep) : read?.error ? th.sent : th.pendingRead}</strong>
          <span>{typeof count === 'number' ? `${th.items(count)} · ` : ''}{money(facts?.totalCents ?? order.outcome.result.totalCents, store)}</span>
          {read?.error ? <span>{th.failed}</span> : null}
        </span><Icon name="chevron-right" />
      </button></li>;
    })}</ul> : null}
    {previous.length ? <><h2 className="shop-orders__previous">{th.previous}</h2><ul className="shop-orders__list">{previous.map((order) => {
      const read = reads[order.token]; const facts = read?.facts ?? null;
      const items = facts?.items ?? order.lines;
      const rating = read?.eligibility?.review?.rating ?? facts?.review?.rating;
      const mode = modeOf(facts);
      return <li className="shop-orders__card" key={order.token}>
        <header><div><h3>{facts?.displayCode ? th.order(facts.displayCode) : th.sent}</h3><p>{deviceOrderDate(order, facts, store)}{mode ? ` · ${mode}` : ''}</p></div><strong className="shop-orders__amount">{money(facts?.totalCents ?? order.totalCents, store)}</strong></header>
        <p className="shop-orders__items">{items.map((item) => `${item.quantity}× ${item.name}`).join(' · ')}</p>
        {facts ? <p className="shop-orders__status">{read?.error ? `${th.lastKnown} · ` : ''}{labelOf(facts.journeyStep)}</p> : null}
        {read?.error ? <p className="shop-orders__notice" role="status">{read.error === 'unavailable' ? th.unavailable : th.failed}</p> : null}
        {read?.reviewError ? <p className="shop-orders__notice" role="status">{th.reviewFailed}</p> : null}
        <div className="shop-orders__actions"><button type="button" className="shop-orders__again" disabled={disabled} onClick={() => onReorder(order)}>{th.again}</button>
          {onRate && orderReviewAvailable(read, store.capabilities.reviews === true) ? <button type="button" disabled={disabled} onClick={() => onRate(order)}>{th.rate}</button> : read?.error !== 'unavailable' ? <button type="button" disabled={disabled} onClick={() => onTrack(order)}>{th.track}</button> : null}
          {rating ? <span className="shop-orders__rating" role="img" aria-label={th.rating(rating)}>{Array.from({ length: rating }, (_, n) => <Icon key={n} name="star" />)}</span> : null}
        </div>
      </li>;
    })}</ul></> : !active.length ? <section className="shop-orders__empty"><Icon name="orders" /><h2>{th.empty}</h2><p>{th.emptyHint}</p><button type="button" disabled={disabled} onClick={onBack}>{th.browse}</button></section> : null}
    {orders.length || activeOrders.length ? <div className="shop-orders__tools"><button type="button" disabled={loading || disabled} onClick={refresh}><Icon name="refresh" />{loading ? th.refreshing : th.refresh}</button>{orders.length ? <button type="button" disabled={disabled} onClick={() => setForgetOpen(true)}>{th.forget}</button> : null}</div> : null}
    {forgetOpen ? <Sheet title={th.forgetTitle} onClose={() => setForgetOpen(false)}><p>{th.forgetHint}</p><div className="shop-orders__tools"><button type="button" onClick={() => setForgetOpen(false)}>{th.cancel}</button><button type="button" disabled={disabled} onClick={() => { onForget(); setForgetOpen(false); }}>{th.confirmForget}</button></div></Sheet> : null}
  </main>;
}
