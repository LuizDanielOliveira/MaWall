export type PublicCapabilitySnapshot = {
  fulfillment: { pickup: boolean; delivery: boolean };
  capabilities: { coupon: boolean; addressMap: boolean };
};

export type FulfillmentChoice = "PICKUP" | "DELIVERY";

export function reconcilePublicCapabilities(input: {
  store: PublicCapabilitySnapshot;
  fulfillment: FulfillmentChoice;
  couponCode?: string | null;
  quoteCouponApplied?: boolean;
  quotePrecisionSource?: string | null;
  hasPin?: boolean;
  hasGps?: boolean;
}) {
  const orderingEnabled =
    input.store.fulfillment.pickup || input.store.fulfillment.delivery;
  const fulfillmentAvailable =
    input.fulfillment === "PICKUP"
      ? input.store.fulfillment.pickup
      : input.store.fulfillment.delivery;
  const nextFulfillment: FulfillmentChoice | null = fulfillmentAvailable
    ? input.fulfillment
    : input.store.fulfillment.pickup
      ? "PICKUP"
      : input.store.fulfillment.delivery
        ? "DELIVERY"
        : null;
  const couponRevoked =
    !input.store.capabilities.coupon &&
    (Boolean(input.couponCode?.trim()) || input.quoteCouponApplied === true);
  const mapRevoked =
    !input.store.capabilities.addressMap &&
    input.fulfillment === "DELIVERY" &&
    (input.hasPin === true ||
      input.hasGps === true ||
      input.quotePrecisionSource === "PIN_CONFIRMED" ||
      input.quotePrecisionSource === "GPS");

  return Object.freeze({
    orderingEnabled,
    fulfillmentAvailable,
    nextFulfillment,
    couponRevoked,
    mapRevoked,
  });
}
