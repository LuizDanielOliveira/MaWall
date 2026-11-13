import type { OrderOrigin } from "./api";

export function isMarketplaceOrigin(
  origin: OrderOrigin | string | null | undefined,
): boolean;

export const NINETYNINE_FOOD_DELIVERED_BY: "99FOOD";

export function isPartnerDelivery(
  deliveredBy: string | null | undefined,
): boolean;

export const NINETYNINE_FOOD_ACCEPTANCE_SLA_SECONDS: number;

export function acceptanceSlaSecondsOf(
  origin: OrderOrigin | string | null | undefined,
  ifoodSlaSeconds: number,
): number;
