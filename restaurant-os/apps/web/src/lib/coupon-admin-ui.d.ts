import type {
  CouponDetail,
  CouponInput,
  CouponListPage,
  CouponLifecycle,
  CouponSummary,
  CouponType,
} from "./api";

export type CouponRefusalKey =
  | "CODE_TOO_SHORT"
  | "CODE_CHARSET"
  | "PERCENT_REQUIRED"
  | "PERCENT_OUT_OF_RANGE"
  | "AMOUNT_REQUIRED"
  | "AMOUNT_OUT_OF_RANGE"
  | "VALUE_NOT_FOR_TYPE"
  | "MIN_SUBTOTAL_OUT_OF_RANGE"
  | "WINDOW_INVERTED"
  | "NO_FULFILLMENT"
  | "CODE_TAKEN"
  | "unknown";

/** Estado da capacidade de release `PUBLIC_COUPON`, do ponto de vista da tela. */
export type CouponWallState = "LIVE" | "BLOCKED" | "UNKNOWN";

export type CouponStatusTone = "success" | "warning" | "info" | "muted";

export const COUPON_TYPES: readonly CouponType[];
export const COUPON_REFUSAL_CODES: readonly string[];

export function couponRefusalKey(error: unknown): CouponRefusalKey;

export function normalizeCouponCode(raw: unknown): string;

export function couponValueField(
  type: CouponType | null | undefined,
): "percentOff" | "amountOffCents" | null;

export function couponBodyForType(
  draft: Partial<CouponInput> & { type?: CouponType },
): Partial<CouponInput>;

export function couponReachesSomeone(
  draft:
    | Pick<CouponInput, "appliesToPickup" | "appliesToDelivery">
    | null
    | undefined,
): boolean;

export function couponWallState(
  page: Pick<CouponListPage, "capabilities"> | null | undefined,
): CouponWallState;

export function couponEditingAllowed(): boolean;

export function couponStatusTone(
  status: CouponLifecycle | null | undefined,
): CouponStatusTone;

export function couponExhausted(
  coupon: Pick<CouponSummary, "usage"> | null | undefined,
): boolean;

export function couponLedgerMismatch(
  detail: Pick<CouponDetail, "usage"> | null | undefined,
): boolean;

export function couponLimitsToFirstPurchase(
  draft: Pick<CouponInput, "maxRedemptionsPerPhone"> | null | undefined,
): boolean;
