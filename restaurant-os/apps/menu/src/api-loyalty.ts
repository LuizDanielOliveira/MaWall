import { PUBLIC_READ, publicRequest } from './api.ts';
import { ENDPOINT_TIMEOUT_MS } from './http-contract.ts';

export type AccountReward = { id: string; name: string; emoji: string | null; imageUrl: string | null; costPoints: number; productId: string; amountOffCents: number; available: boolean; canRedeem: boolean };
export type RewardCoupon = { code: string; headline: string; productId: string; amountOffCents: number; minSubtotalCents: number; expiresAt: string };
export type AccountLoyaltyCatalog = { enabled?: boolean; name: string; points: number; pointsPerReal: number; level: string | null; nextReward: { name: string; costPoints: number } | null; rewards: AccountReward[]; coupons: RewardCoupon[] };
export type RewardReceipt = { couponCode: string; expiresAt: string; costPoints: number; remainingPoints: number };
const object = (value: unknown): Record<string, unknown> => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('loyalty:object'); return value as Record<string, unknown>; };
const text = (value: unknown, max = 256): string => { if (typeof value !== 'string' || !value.trim() || value.length > max) throw new TypeError('loyalty:text'); return value; };
const integer = (value: unknown): number => { if (!Number.isSafeInteger(value) || (value as number) < 0) throw new TypeError('loyalty:integer'); return value as number; };
const nullableText = (value: unknown): string | null => value == null ? null : text(value);
const date = (value: unknown): string => { const result = text(value, 40); if (!Number.isFinite(Date.parse(result))) throw new TypeError('loyalty:date'); return result; };
const flag = (value: unknown): boolean => { if (typeof value !== 'boolean') throw new TypeError('loyalty:boolean'); return value; };
export function parseLoyaltyCatalog(value: unknown): AccountLoyaltyCatalog | null {
  if (value === null) return null;
  const row = object(value);
  if (!Array.isArray(row.rewards) || row.rewards.length > 100 || !Array.isArray(row.coupons) || row.coupons.length > 100) throw new TypeError('loyalty:list');
  const next = row.nextReward == null ? null : object(row.nextReward);
  return { ...(row.enabled !== undefined ? { enabled: flag(row.enabled) } : {}), name: text(row.name), points: integer(row.points), pointsPerReal: integer(row.pointsPerReal), level: nullableText(row.level), nextReward: next ? { name: text(next.name), costPoints: integer(next.costPoints) } : null,
    rewards: row.rewards.map(value => { const reward = object(value); const imageUrl = reward.imageUrl == null ? null : text(reward.imageUrl, 2048); if (imageUrl && !/^https:\/\//.test(imageUrl)) throw new TypeError('loyalty:image'); return { id: text(reward.id, 64), name: text(reward.name), emoji: nullableText(reward.emoji), imageUrl, costPoints: integer(reward.costPoints), productId: text(reward.productId, 64), amountOffCents: integer(reward.amountOffCents), available: flag(reward.available), canRedeem: flag(reward.canRedeem) }; }),
    coupons: row.coupons.map(value => { const coupon = object(value); return { code: text(coupon.code, 64), headline: text(coupon.headline), productId: text(coupon.productId, 64), amountOffCents: integer(coupon.amountOffCents), minSubtotalCents: integer(coupon.minSubtotalCents), expiresAt: date(coupon.expiresAt) }; }),
  };
}
export function parseRewardReceipt(value: unknown): RewardReceipt { const row = object(value); return { couponCode: text(row.couponCode, 64), expiresAt: date(row.expiresAt), costPoints: integer(row.costPoints), remainingPoints: integer(row.remainingPoints) }; }
const path = (slug: string) => `/s/${encodeURIComponent(slug)}/me/loyalty`;
export const apiLoyalty = {
  catalog: (slug: string, token: string, signal?: AbortSignal) => publicRequest(path(slug), { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }, { ...PUBLIC_READ, signal, schema: { id: 'loyalty.catalog', parse: parseLoyaltyCatalog } }),
  redeem: (slug: string, token: string, rewardId: string, key: string) => publicRequest(`${path(slug)}/redeem/${encodeURIComponent(rewardId)}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': key } }, { retry: false, timeoutMs: ENDPOINT_TIMEOUT_MS.command, schema: { id: 'loyalty.redeem', parse: parseRewardReceipt } }),
};
