/** Public campaign metadata only: no customer, session, order, or payment data. */
export type WelcomeVisitCoupon = { code: string; endsAt: string | null; startsAt?: string | null };
type VisitStorage = Pick<Storage, 'getItem' | 'setItem'>;
export const WELCOME_VISIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const key = (slug: string) => `shop:welcome-seen:v2:${encodeURIComponent(slug)}`;
const legacyKey = (slug: string) => `shop:welcome-seen:v1:${slug}`;
const defaultStorage = (kind: 'localStorage' | 'sessionStorage'): VisitStorage | null => {
  try { return globalThis[kind] ?? null; } catch { return null; }
};
function campaign(slug: string, coupon: WelcomeVisitCoupon): string | null {
  if (!slug || slug.length > 64 || !coupon.code || coupon.code.length > 64) return null;
  if (coupon.endsAt !== null && !Number.isFinite(Date.parse(coupon.endsAt))) return null;
  if (coupon.startsAt != null && !Number.isFinite(Date.parse(coupon.startsAt))) return null;
  return JSON.stringify([slug, coupon.code, coupon.startsAt ?? null, coupon.endsAt]);
}
export function markWelcomeCouponSeen(slug: string, coupon: WelcomeVisitCoupon, storage: VisitStorage | null = defaultStorage('localStorage'), now = Date.now()): void {
  const identity = campaign(slug, coupon);
  if (!identity || !storage || !Number.isFinite(now)) return;
  const expiresAt = Math.min(now + WELCOME_VISIT_TTL_MS, coupon.endsAt ? Date.parse(coupon.endsAt) : Infinity);
  if (expiresAt <= now) return;
  try { storage.setItem(key(slug), JSON.stringify({ version: 2, campaign: identity, seenAt: now, expiresAt })); } catch { /* Storage restrictions must never block the store. */ }
}
export function hasSeenWelcomeCoupon(slug: string, coupon: WelcomeVisitCoupon, storage: VisitStorage | null = defaultStorage('localStorage'), session: VisitStorage | null = defaultStorage('sessionStorage'), now = Date.now()): boolean {
  const identity = campaign(slug, coupon);
  if (!identity || !Number.isFinite(now)) return false;
  try {
    const raw = storage?.getItem(key(slug));
    if (raw) {
      const saved: unknown = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        const row = saved as Record<string, unknown>;
        if (row.version === 2 && typeof row.campaign === 'string' && typeof row.seenAt === 'number' && typeof row.expiresAt === 'number' && Number.isFinite(row.seenAt) && Number.isFinite(row.expiresAt) && row.seenAt <= now && row.expiresAt > row.seenAt && row.expiresAt <= row.seenAt + WELCOME_VISIT_TTL_MS) {
          // A different campaign is new even if an old per-tab marker remains.
          return row.campaign === identity && row.expiresAt > now;
        }
      }
    }
  } catch { /* Continue with the legacy per-tab marker when available. */ }
  try {
    if (session?.getItem(legacyKey(slug))) {
      markWelcomeCouponSeen(slug, coupon, storage, now);
      return true;
    }
  } catch { /* Private mode can deny both storage surfaces. */ }
  return false;
}
