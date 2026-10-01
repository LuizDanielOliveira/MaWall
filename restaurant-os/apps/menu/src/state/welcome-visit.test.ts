import assert from 'node:assert/strict';
import test from 'node:test';
import { hasSeenWelcomeCoupon, markWelcomeCouponSeen, WELCOME_VISIT_TTL_MS } from './welcome-visit.ts';

const now = Date.parse('2026-10-01T12:00:00Z');
const coupon = { code: 'BEMVINDO10', endsAt: '2026-11-30T12:00:00Z' };
function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, values };
}
test('a dismissed public campaign stays seen in a new tab without any customer data', () => {
  const local = storage();
  assert.equal(hasSeenWelcomeCoupon('design', coupon, local, storage(), now), false);
  markWelcomeCouponSeen('design', { ...coupon, customerPhone: 'must-not-store', token: 'must-not-store' } as typeof coupon, local, now);
  assert.equal(hasSeenWelcomeCoupon('design', coupon, local, storage(), now + 1000), true);
  assert.doesNotMatch(JSON.stringify([...local.values]), /must-not-store|customerPhone|token/);
  assert.equal(hasSeenWelcomeCoupon('other', coupon, local, storage(), now + 1000), false);
});
test('a changed code or validity period is a new campaign even with an old per-tab marker', () => {
  const local = storage(); const session = storage();
  session.setItem('shop:welcome-seen:v1:design', '1');
  markWelcomeCouponSeen('design', coupon, local, now);
  for (const changed of [{ ...coupon, code: 'BEMVINDO20' }, { ...coupon, endsAt: '2026-12-01T12:00:00Z' }, { ...coupon, startsAt: '2026-10-01T00:00:00Z' }]) {
    assert.equal(hasSeenWelcomeCoupon('design', changed, local, session, now + 1000), false);
  }
});
test('legacy session markers migrate only their branch and survive subsequent fresh tabs', () => {
  const local = storage(); const session = storage(); session.setItem('shop:welcome-seen:v1:design', '1');
  assert.equal(hasSeenWelcomeCoupon('design', coupon, local, session, now), true);
  assert.equal(hasSeenWelcomeCoupon('design', coupon, local, storage(), now + 1000), true);
  assert.equal(hasSeenWelcomeCoupon('other', coupon, local, session, now), false);
});
test('seen lifetime is bounded by 30 days and campaign expiration', () => {
  const local = storage(); markWelcomeCouponSeen('design', coupon, local, now);
  assert.equal(hasSeenWelcomeCoupon('design', coupon, local, null, now + WELCOME_VISIT_TTL_MS - 1), true);
  assert.equal(hasSeenWelcomeCoupon('design', coupon, local, null, now + WELCOME_VISIT_TTL_MS), false);
  const short = { ...coupon, endsAt: new Date(now + 1000).toISOString() }; markWelcomeCouponSeen('design', short, local, now);
  assert.equal(hasSeenWelcomeCoupon('design', short, local, null, now + 999), true);
  assert.equal(hasSeenWelcomeCoupon('design', short, local, null, now + 1000), false);
});
test('blocked storage, malformed receipts and invalid dates cannot block store entry', () => {
  const denied = { getItem: () => { throw Error('Storage disabled'); }, setItem: () => { throw Error('Storage disabled'); } };
  assert.doesNotThrow(() => markWelcomeCouponSeen('design', coupon, denied, now));
  assert.equal(hasSeenWelcomeCoupon('design', coupon, denied, denied, now), false);
  const local = storage(); local.setItem('shop:welcome-seen:v2:design', '{broken');
  assert.equal(hasSeenWelcomeCoupon('design', coupon, local, null, now), false);
  local.setItem('shop:welcome-seen:v2:design', JSON.stringify({ version: 2, campaign: 'x', seenAt: now + 100, expiresAt: now + 200 }));
  assert.equal(hasSeenWelcomeCoupon('design', coupon, local, null, now), false);
  markWelcomeCouponSeen('new', { ...coupon, endsAt: 'not-a-date' }, local, now);
  assert.equal(local.getItem('shop:welcome-seen:v2:new'), null);
});
