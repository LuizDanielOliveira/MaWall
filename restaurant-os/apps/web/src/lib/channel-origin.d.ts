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

/** Devolve o proprio `t` fora da 99Food; nela, troca "iFood" por "99Food". */
export function partnerTranslator<T>(
  t: T,
  origin: OrderOrigin | string | null | undefined,
): T;

/** Parametros de origem da fila; "IFOOD" vira o grupo de apps quando ligado. */
export function originQueryOf(
  origin: OrderOrigin | "ALL" | null | undefined,
  marketplaceGrouped: boolean,
): { origin?: OrderOrigin; originGroup?: "MARKETPLACE" };

/** `partnerTranslator` pela fonte do quadro da cozinha. */
export function kdsPartnerTranslator<T>(t: T, source: string | null | undefined): T;
