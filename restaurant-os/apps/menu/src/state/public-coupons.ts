import { MAX_MONEY_INPUT_CENTS, parseExplicitInstant } from '@restaurant-os/money-core';
import type { Quote } from '../api';
import { formatStoreDate } from '../format.ts';
import { couponFloors, requestedCouponApplied } from './coupon.ts';

/** The anonymous catalog deliberately contains no redemption counters or owner. */
export type PublicCoupon = {
  code: string; headline: string; description: string | null;
  type: 'PERCENT' | 'FIXED' | 'FREE_SHIPPING';
  percentOff: number | null; amountOffCents: number | null;
  minSubtotalCents: number; appliesToPickup: boolean; appliesToDelivery: boolean;
  endsAt: string | null; isWelcome: boolean; firstOrderOnly: boolean;
  /**
   * SO COM A CONTA (contrato de 02/10/2026): a lista lida com Bearer diz, por
   * cupom, se ele ainda vale para quem esta logado. Sem conta o campo nao
   * existe e a resposta continua a mesma, cacheavel, de sempre.
   */
  eligibility?: CouponEligibility;
};
export type CouponEligibility = 'ELIGIBLE' | 'FIRST_ORDER_USED' | 'LIMIT_REACHED';
const ELIGIBILITY: readonly string[] = ['ELIGIBLE', 'FIRST_ORDER_USED', 'LIMIT_REACHED'];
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
    // `eligibility` e a UNICA chave extra aceita: contador de uso ou dono do
    // cupom continuam reprovando a lista inteira. Um valor que esta tela nao
    // conhece (API mais nova) vira "sem informacao" — o cupom aparece como
    // sempre e a sacola decide —, em vez de derrubar a lista toda.
    const personal = 'eligibility' in row;
    if (Object.keys(row).length !== KEYS.length + (personal ? 1 : 0) || KEYS.some((key) => !(key in row))) throw new Error('coupons:keys');
    if (personal && !ELIGIBILITY.includes(row.eligibility as string)) delete row.eligibility;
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
  // M6: o piso publico de cada cupom fica a mao para a recusa do visitante.
  for (const coupon of coupons) couponFloors.set(coupon.code, coupon.minSubtotalCents);
  return { coupons };
}
export const publicCouponsSchema = { id: 'publicStore.coupons', parse: parsePublicCoupons };
/** Why the signed-in account can no longer use this coupon; null = usable or unknown (the quote decides). */
export function couponIneligibility(coupon: PublicCoupon): Exclude<CouponEligibility, 'ELIGIBLE'> | null {
  return coupon.eligibility === 'FIRST_ORDER_USED' || coupon.eligibility === 'LIMIT_REACHED' ? coupon.eligibility : null;
}
/** Selecting a code is distinct from the server applying it to this quote. */
export function couponChoice(code: string, selected: string, quote: Quote | null): 'available' | 'selected' | 'applied' {
  if (quote && requestedCouponApplied(code, quote)) return 'applied';
  return code === selected ? 'selected' : 'available';
}
export function couponDate(at: string | null, locale: string, timeZone: string): string | null {
  if (!at) return null;
  try {
    return formatStoreDate(parseExplicitInstant(at), { locale, timezone: timeZone });
  } catch { return null; }
}
