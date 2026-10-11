import type { Fulfillment, JourneyStep, Store, TrackedOrder } from '../api';
import { isBadEnding, trailFor, type TrailKey } from './journey.ts';
import { to } from '../strings-order.ts';
import { t } from '../strings.ts';

type ClockStore = Pick<Store, 'locale' | 'timezone'>;
export function orderTime(at: string | number | null | undefined, store: ClockStore): string | null {
  if (at === null || at === undefined) return null;
  const instant = typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(instant)) return null;
  return new Intl.DateTimeFormat(store.locale, { timeZone: store.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant);
}

export type OrderTimelineStep = { key: 'sent' | 'preparing' | 'ready' | 'done'; title: string; hint: string; state: 'done' | 'now' | 'next' };
/** Four visual groups, projected from the established journey ladder. */
export function orderTimeline(step: JourneyStep, fulfillment: Fulfillment | null, tracked: TrackedOrder | null, store: ClockStore & Pick<Store, 'tracking'>, awaitingPayment: boolean): OrderTimelineStep[] | null {
  const table = tracked?.serviceMode === 'TABLE';
  const ladder = trailFor(step, table ? null : fulfillment, awaitingPayment);
  if (!ladder) return null;
  const groupState = (keys: TrailKey[]): OrderTimelineStep['state'] => {
    const group = ladder.filter((rung) => keys.includes(rung.key));
    if (group.some((rung) => rung.state === 'now')) return 'now';
    return group.length && group.every((rung) => rung.state === 'done') ? 'done' : 'next';
  };
  const pending = step === 'PENDING_REVIEW';
  const dispatched = step === 'SAIU_PARA_ENTREGA' || step === 'ENTREGUE';
  const readyTitle = table ? to.tracking.tableReady : fulfillment === 'PICKUP' ? t.track.readyPickupTitle : dispatched ? to.tracking.dispatched : to.tracking.leaving;
  const readyHint = table ? to.tracking.tableHint : fulfillment === 'PICKUP' ? to.tracking.pickupHint : dispatched ? (store.tracking?.showsCourier && tracked?.courier?.firstName ? to.tracking.courierHint(tracked.courier.firstName) : to.tracking.dispatchedHint) : to.tracking.leavingHint;
  const acceptedAt = orderTime(tracked?.acceptedAt, store);
  const readyAt = orderTime(!table && dispatched ? tracked?.dispatchedAt : tracked?.readyAt, store);
  return [
    { key: 'sent', title: t.track.trailSent, hint: pending ? awaitingPayment ? to.tracking.waitingPayment : to.tracking.waiting : orderTime(tracked?.placedAt, store) ?? '', state: pending ? 'now' : 'done' },
    { key: 'preparing', title: t.track.preparingTitle, hint: acceptedAt ? `${acceptedAt} · ${to.tracking.confirmed}` : to.tracking.preparingHint, state: pending ? 'next' : groupState(['accepted', 'preparing']) },
    { key: 'ready', title: readyTitle, hint: readyAt ? `${readyAt} · ${readyHint}` : readyHint, state: pending ? 'next' : groupState(['ready', 'readyPickup', 'dispatched']) },
    { key: 'done', title: table ? to.tracking.served : fulfillment === 'PICKUP' ? to.tracking.pickedUp : to.tracking.delivered, hint: orderTime(tracked?.deliveredAt, store) ?? '', state: groupState(['delivered', 'pickedUp', 'concluded']) },
  ];
}

export type OrderEta = { kicker: string; hero: string | null; hint: string | null; small: string | null; clock: boolean };
/** TABLE is additive to the legacy fulfillment DTO; it never means pickup. */
export function orderServiceTitle(step: JourneyStep | null, tracked: TrackedOrder | null, fallback: string, awaitingPayment: boolean): string {
  if (!step || tracked?.serviceMode !== 'TABLE' || isBadEnding(step) || awaitingPayment) return fallback;
  if (step === 'PENDING_REVIEW') return to.tracking.noPromise;
  if (step === 'ACEITO' || step === 'EM_PREPARO') return t.track.preparingTitle;
  if (step === 'PRONTO' || step === 'PRONTO_PARA_RETIRAR') return to.tracking.tableReady;
  return step === 'ENTREGUE' ? to.tracking.served : to.tracking.tableOrder;
}
/** A published promise is the only source of a clock/minute estimate. */
export function orderEta(step: JourneyStep, fulfillment: Fulfillment | null, tracked: TrackedOrder | null, scheduledAt: string | null, serverNowMs: number | null, store: ClockStore, awaitingPayment: boolean): OrderEta {
  const table = tracked?.serviceMode === 'TABLE';
  if (step === 'ENTREGUE') return { kicker: table ? to.tracking.served : to.tracking.done, hero: '✓', hint: null, small: null, clock: false };
  if (isBadEnding(step) || awaitingPayment) return { kicker: '', hero: null, hint: null, small: null, clock: false };
  const schedule = !table && scheduledAt ? Date.parse(scheduledAt) : NaN;
  if (Number.isFinite(schedule)) {
    const day = new Intl.DateTimeFormat(store.locale, { timeZone: store.timezone, weekday: 'long', day: 'numeric', month: 'short' }).format(schedule);
    return { kicker: `${to.tracking.scheduled} ${day}`, hero: orderTime(schedule, store), hint: null, small: null, clock: true };
  }
  if (step === 'PENDING_REVIEW') return { kicker: to.tracking.noPromise, hero: null, hint: null, small: null, clock: false };
  if (step === 'PRONTO_PARA_RETIRAR' || (tracked?.serviceMode === 'TABLE' && step === 'PRONTO')) return { kicker: tracked?.serviceMode === 'TABLE' ? to.tracking.tableReady : t.track.readyPickupTitle, hero: null, hint: null, small: null, clock: false };
  const promise = tracked?.promisedWindow;
  const from = promise ? Date.parse(promise.from) : NaN;
  const until = promise ? Date.parse(promise.to) : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(until) || until < from) return { kicker: '', hero: null, hint: to.tracking.noEstimate, small: null, clock: false };
  const fromLabel = orderTime(from, store)!;
  const untilLabel = orderTime(until, store)!;
  if (serverNowMs !== null && Number.isFinite(serverNowMs) && until <= serverNowMs) return { kicker: '', hero: to.tracking.anyMoment, hint: null, small: null, clock: false };
  return {
    kicker: !table && fulfillment === 'DELIVERY' ? to.tracking.arrives : to.tracking.ready,
    hero: untilLabel, hint: to.tracking.window(fromLabel, untilLabel), clock: true,
    small: serverNowMs !== null && Number.isFinite(serverNowMs) ? to.tracking.about(Math.max(0, Math.ceil((until - serverNowMs) / 60_000))) : null,
  };
}

export function publishedHttpsImage(value: string | null | undefined): string | null {
  if (!value) return null;
  try { const parsed = new URL(value); return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : null; } catch { return null; }
}

export function orderMap(tracked: TrackedOrder | null, step: JourneyStep | null, store: Pick<Store, 'tracking'>): string | null {
  return tracked?.serviceMode !== 'TABLE' && store.tracking?.showsMap && step === 'SAIU_PARA_ENTREGA' ? publishedHttpsImage(tracked?.mapImageUrl) : null;
}

export function canReviewOrder(store: Pick<Store, 'capabilities'>, step: JourneyStep | null): boolean {
  // Pickup READY is terminal for polling, but the review API requires ENTREGUE.
  return store.capabilities.reviews === true && step === 'ENTREGUE';
}
