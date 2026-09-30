import { MAX_MONEY_INPUT_CENTS, parseExplicitInstant } from '@restaurant-os/money-core';
import type { Quote } from '../api';
import { requestedCouponApplied } from './coupon.ts';

/** The anonymous catalog deliberately contains no redemption counters or owner. */
export type PublicCoupon = {
  code: string; headline: string; description: string | null;
  type: 'PERCENT' | 'FIXED' | 'FREE_SHIPPING';
  percentOff: number | null; amountOffCents: number | null;
  minSubtotalCents: number; appliesToPickup: boolean; appliesToDelivery: boolean;
  endsAt: string | null; isWelcome: boolean; firstOrderOnly: boolean;
};
const KEYS = ['code', 'headline', 'description', 'type', 'percentOff', 'amountOffCents',
  'minSubtotalCents', 'appliesToPickup', 'appliesToDelivery', 'endsAt', 'isWelcome', 'firstOrderOnly'];
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('coupons:object');
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, nullable = false): boolean {
  return nullable && value === null || typeof value === 'string' && value.length > 0 && value.length <= max;
}
function cents(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_MONEY_INPUT_CENTS;
}
function explicitDate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try { parseExplicitInstant(value); return true; } catch { return false; }
}
export function parsePublicCoupons(value: unknown): { coupons: PublicCoupon[] } {
  const envelope = object(value);
  if (Object.keys(envelope).length !== 1 || !Array.isArray(envelope.coupons) || envelope.coupons.length > 50) throw new Error('coupons:envelope');
  const coupons = envelope.coupons.map((raw) => {
    const row = object(raw);
    if (Object.keys(row).length !== KEYS.length || KEYS.some((key) => !(key in row))) throw new Error('coupons:keys');
    if (!text(row.code, 32) || !/^[A-Z0-9]{3,32}$/.test(row.code as string) ||
      !text(row.headline, 48) || !text(row.description, 120, true) || !cents(row.minSubtotalCents) ||
      ['appliesToPickup', 'appliesToDelivery', 'isWelcome', 'firstOrderOnly'].some((key) => typeof row[key] !== 'boolean') ||
      row.endsAt !== null && !explicitDate(row.endsAt)) throw new Error('coupons:fields');
    if (row.type === 'PERCENT') {
      if (typeof row.percentOff !== 'number' || !Number.isInteger(row.percentOff) || row.percentOff < 1 || row.percentOff > 100 || row.amountOffCents !== null) throw new Error('coupons:percent');
    } else if (row.type === 'FIXED') {
      if (!cents(row.amountOffCents) || row.amountOffCents === 0 || row.percentOff !== null) throw new Error('coupons:fixed');
    } else if (row.type !== 'FREE_SHIPPING' || row.percentOff !== null || row.amountOffCents !== null) throw new Error('coupons:type');
    return row as unknown as PublicCoupon;
  });
  if (new Set(coupons.map((coupon) => coupon.code)).size !== coupons.length) throw new Error('coupons:duplicate');
  return { coupons };
}
export const publicCouponsSchema = { id: 'publicStore.coupons', parse: parsePublicCoupons };
/** Selecting a code is distinct from the server applying it to this quote. */
export function couponChoice(code: string, selected: string, quote: Quote | null): 'available' | 'selected' | 'applied' {
  if (quote && requestedCouponApplied(code, quote)) return 'applied';
  return code === selected ? 'selected' : 'available';
}
export function couponDate(at: string | null, locale: string, timeZone: string): string | null {
  if (!at) return null;
  try {
    return new Intl.DateTimeFormat(locale, { timeZone, day: '2-digit', month: '2-digit' }).format(parseExplicitInstant(at));
  } catch { return null; }
}
