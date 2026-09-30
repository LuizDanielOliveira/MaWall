import type { Fulfillment, Store } from "../api";
import { money } from "../format.ts";
import { ta } from "../strings-app.ts";
export function homeEta(store: Store, fulfillment: Fulfillment): { min: number; max: number } {
  const extra = fulfillment === "DELIVERY" ? store.delivery?.extraMinutes ?? 0 : 0;
  return { min: store.prepMinutes.min + extra, max: store.prepMinutes.max + extra };
}
/** Preview of published benefits, never a second coupon calculation. */
export function homeNotice(store: Store): string | null {
  if (store.fulfillment.delivery && store.delivery?.freeAboveCents != null)
    return ta.benefits.freeDelivery(money(store.delivery.freeAboveCents, store));
  if (store.capabilities.loyalty && store.loyalty) {
    const earn = ta.loyalty.earn(store.loyalty.pointsPerReal);
    return `${store.loyalty.name}: ${earn[0].toLocaleLowerCase(store.locale)}${earn.slice(1)}`;
  }
  return store.notice;
}
