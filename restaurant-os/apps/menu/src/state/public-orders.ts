import type { Store, TrackedOrder } from '../api';
import type { PastOrder } from './order-history';
import type { ReviewEligibility } from '../api-review';
import { settlesActiveOrder } from './journey.ts';

/** A narrow projection: history never retains a Pix charge or delivery secret. */
export type OrderCardFacts = Pick<TrackedOrder, 'journeyStep' | 'totalCents' | 'placedAt' | 'fulfillment' | 'displayCode' | 'serviceMode' | 'tableLabel' | 'scheduledFor' | 'review'> & {
  items: Array<{ name: string; quantity: number }> | null;
};
export type OrderCardRead = {
  facts: OrderCardFacts | null;
  loading: boolean;
  error: 'unavailable' | 'failed' | null;
  eligibility: ReviewEligibility | null;
  reviewError: boolean;
};
export function orderCardFacts(tracked: TrackedOrder): OrderCardFacts {
  return {
    journeyStep: tracked.journeyStep, totalCents: tracked.totalCents, placedAt: tracked.placedAt,
    fulfillment: tracked.fulfillment, displayCode: tracked.displayCode,
    serviceMode: tracked.serviceMode, tableLabel: tracked.tableLabel, scheduledFor: tracked.scheduledFor,
    review: tracked.review, items: tracked.items?.map(({ name, quantity }) => ({ name, quantity })) ?? null,
  };
}
export function currentOrderCard(read: OrderCardRead | undefined): boolean {
  return read?.error !== 'unavailable' && (!read?.facts || !settlesActiveOrder(read.facts.journeyStep));
}
export function orderReviewAvailable(read: OrderCardRead | undefined, enabled: boolean): boolean {
  return enabled && read?.error === null && read?.facts?.journeyStep === 'ENTREGUE' && read.eligibility?.canReview === true && !read.eligibility.review;
}
export function deviceOrderDate(order: PastOrder, facts: OrderCardFacts | null, store: Store): string {
  return new Intl.DateTimeFormat(store.locale, { timeZone: store.timezone, weekday: 'short', day: '2-digit', month: '2-digit' })
    .format(facts ? new Date(facts.placedAt) : new Date(order.placedAt));
}
