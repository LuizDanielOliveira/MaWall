import { tp } from '../strings-catalog';

/** This previews a published threshold, never grants a fee or invents a coupon. */
export function DeliveryProgressBar({ thresholdCents, subtotalCents, confirmedFree, format }: {
  thresholdCents: number; subtotalCents: number; confirmedFree: boolean; format: (value: number) => string;
}) {
  const remaining = Math.max(0, thresholdCents - subtotalCents);
  return <div className="shop-cart__deliveryprogress"><p>{confirmedFree ? tp.cart.freeConfirmed : remaining > 0 ? tp.cart.freeDelivery(format(remaining)) : tp.cart.freePending}</p>{confirmedFree ? null : <progress aria-label={tp.cart.freeTitle} max={thresholdCents} value={Math.min(thresholdCents, subtotalCents)} />}</div>;
}
