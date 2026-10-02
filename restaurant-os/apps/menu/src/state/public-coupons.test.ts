import assert from 'node:assert/strict';
import test from 'node:test';
import type { Quote } from '../api';
import { couponChoice, couponDate, couponIneligibility, parsePublicCoupons, type PublicCoupon } from './public-coupons.ts';

const coupon: PublicCoupon = { code: 'PUBLIC15', headline: '15% de desconto', description: null, type: 'PERCENT', percentOff: 15, amountOffCents: null, minSubtotalCents: 2000, appliesToPickup: true, appliesToDelivery: true, endsAt: null, isWelcome: true, firstOrderOnly: true };
test('public catalog accepts real values and a genuine empty branch', () => {
  assert.deepEqual(parsePublicCoupons({ coupons: [coupon] }), { coupons: [coupon] });
  assert.deepEqual(parsePublicCoupons({ coupons: [] }), { coupons: [] });
  assert.equal(parsePublicCoupons({ coupons: [{ ...coupon, type: 'FREE_SHIPPING', percentOff: null }] }).coupons[0].type, 'FREE_SHIPPING');
});
test('private fields and redemption counters cannot be projected accidentally', () => {
  for (const key of ['id', 'storeCustomerAccountId', 'maxRedemptions', 'redeemedCount', 'maxRedemptionsPerPhone']) assert.throws(() => parsePublicCoupons({ coupons: [{ ...coupon, [key]: 'private' }] }));
  assert.throws(() => parsePublicCoupons({ coupons: [], account: 'private' }));
});
test('invalid monetary value, coupon type, expiry, duplicated code or excessive catalog fails closed', () => {
  for (const patch of [{ percentOff: 101 }, { amountOffCents: 1 }, { type: 'FIXED', percentOff: null, amountOffCents: -1 }, { endsAt: '2026-10-31' }, { minSubtotalCents: 1.5 }, { firstOrderOnly: 'yes' }]) assert.throws(() => parsePublicCoupons({ coupons: [{ ...coupon, ...patch }] }));
  assert.throws(() => parsePublicCoupons({ coupons: [coupon, coupon] }));
  assert.throws(() => parsePublicCoupons({ coupons: Array.from({ length: 51 }, () => coupon) }));
});
test('selected code never means applied; automatic fallback from another code does not qualify', () => {
  assert.equal(couponChoice(coupon.code, coupon.code, null), 'selected');
  const quote = { coupon: { applied: true, code: 'OTHER', discountCents: 300 } } as Quote;
  assert.equal(couponChoice(coupon.code, coupon.code, quote), 'selected');
  assert.equal(couponChoice(coupon.code, '', { ...quote, coupon: { ...quote.coupon!, code: coupon.code } }), 'applied');
  assert.equal(couponChoice(coupon.code, '', null), 'available');
});
test('expiry uses the branch timezone, and no expiry stays unpublished', () => {
  assert.equal(couponDate('2026-11-01T00:00:00Z', 'pt-BR', 'America/Sao_Paulo'), '31/10');
  assert.equal(couponDate(null, 'pt-BR', 'America/Sao_Paulo'), null);
  assert.equal(couponDate('not-a-date', 'pt-BR', 'America/Sao_Paulo'), null);
});
test('com a conta, a lista diz se o cupom ainda vale para ela — e so essa chave extra passa', () => {
  // Contrato de 02/10/2026: `eligibility` so vem na lista lida com o Bearer.
  const used = parsePublicCoupons({ coupons: [{ ...coupon, eligibility: 'FIRST_ORDER_USED' }] }).coupons[0];
  assert.equal(used.eligibility, 'FIRST_ORDER_USED');
  assert.equal(couponIneligibility(used), 'FIRST_ORDER_USED');
  assert.equal(couponIneligibility(parsePublicCoupons({ coupons: [{ ...coupon, eligibility: 'LIMIT_REACHED' }] }).coupons[0]), 'LIMIT_REACHED');
  assert.equal(couponIneligibility(parsePublicCoupons({ coupons: [{ ...coupon, eligibility: 'ELIGIBLE' }] }).coupons[0]), null);
  // Sem conta (sem a chave) e o cupom de sempre: quem decide e a cotacao.
  assert.equal(couponIneligibility(coupon), null);
  // Um motivo que esta tela nao conhece (API futura) vira "sem informacao" em
  // vez de derrubar a lista inteira.
  const future = parsePublicCoupons({ coupons: [{ ...coupon, eligibility: 'NOVO_ESTADO' }] }).coupons[0];
  assert.equal('eligibility' in future, false);
  assert.equal(couponIneligibility(future), null);
  // Contador ou dono continuam reprovando, com ou sem a chave nova.
  assert.throws(() => parsePublicCoupons({ coupons: [{ ...coupon, eligibility: 'ELIGIBLE', redeemedCount: 3 }] }));
});
