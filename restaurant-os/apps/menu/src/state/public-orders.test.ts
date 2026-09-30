import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrackedOrder } from '../api';
import { currentOrderCard, orderCardFacts, orderReviewAvailable, type OrderCardRead } from './public-orders.ts';

const tracked = { journeyStep: 'ENTREGUE', placedAt: '2026-09-30T15:00:00Z', totalCents: 4200, fulfillment: 'PICKUP', items: null, review: null, paymentAction: { qrCodeText: 'secret-payment-code' }, deliveryCode: '1234' } as unknown as TrackedOrder;
const read: OrderCardRead = { facts: orderCardFacts(tracked), loading: false, error: null, eligibility: { canReview: true, review: null }, reviewError: false };
test('history projection omits payment and door secrets, address, notes and account data', () => {
  const facts = orderCardFacts({ ...tracked, items: [{ name: 'Peixe', quantity: 2, unitCents: 2100 }] });
  assert.deepEqual(facts.items, [{ name: 'Peixe', quantity: 2 }]);
  for (const key of ['paymentAction', 'paymentStatus', 'deliveryCode', 'destination', 'customerPhone', 'accountId']) assert.ok(!(key in facts));
});
test('a review needs the real terminal step, enabled capability and affirmative server eligibility', () => {
  assert.equal(orderReviewAvailable(read, true), true);
  assert.equal(orderReviewAvailable(read, false), false);
  assert.equal(orderReviewAvailable({ ...read, eligibility: null }, true), false);
  assert.equal(orderReviewAvailable({ ...read, error: 'failed' }, true), false);
  assert.equal(orderReviewAvailable({ ...read, eligibility: { canReview: false, review: null } }, true), false);
  assert.equal(orderReviewAvailable({ ...read, facts: { ...read.facts!, journeyStep: 'PRONTO_PARA_RETIRAR' } }, true), false);
});
test('unknown/failed reads keep an active card, whereas terminal and uniform404 retire it', () => {
  assert.equal(currentOrderCard(undefined), true);
  assert.equal(currentOrderCard({ ...read, facts: null, error: 'failed' }), true);
  assert.equal(currentOrderCard(read), false);
  assert.equal(currentOrderCard({ ...read, facts: { ...read.facts!, journeyStep: 'EM_PREPARO' } }), true);
  assert.equal(currentOrderCard({ ...read, facts: null, error: 'unavailable' }), false);
});
