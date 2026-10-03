import assert from 'node:assert/strict';
import test from 'node:test';
import { apiCustomer, parseCustomerOrders, parseCustomerProfile } from './api-customer.ts';
import { apiOrderContext } from './api-order-context.ts';
import { createOrderTransaction, markAttempt } from './state/public-order-transaction.ts';
import { prepareTableOrder, tableSnapshotOf, type TableContextRef } from './state/table-order.ts';
import { customerContextOf } from './state/customer-context.ts';
import { customerSessionRequest } from './customer-session-request.ts';

// A PORTA DO COOKIE E MINIMA (revisao de engenharia da R3, E6): o `otp/verify`
// saiu junto com a entrada por SMS. Ele e recusado ANTES da rede; as rotas da
// senha e da sessao seguem passando pela mesma porta.
test('the cookie session transport refuses the removed SMS route before any network call', async () => {
  const original = globalThis.fetch; const requests: string[] = [];
  globalThis.fetch = (async (url) => { requests.push(String(url));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
  try {
    await assert.rejects(customerSessionRequest('/s/design/auth/otp/verify', { method: 'POST', body: '{}' }), (error: unknown) => error instanceof TypeError && error.message === 'customer:session-route');
    assert.deepEqual(requests, []);
    await customerSessionRequest('/s/design/auth/password/login', { method: 'POST', body: '{}' });
    assert.equal(requests.length, 1);
    assert.match(requests[0], /\/api\/public\/v1\/s\/design\/auth\/password\/login$/);
  } finally { globalThis.fetch = original; }
});

const context = 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2';
const account = { customerContextRef: context, token: 'opaque-verified-session-proof' };
const id = '927d0d79-664d-4af2-b730-21c716f7246e';
const tableRef: TableContextRef = 'table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:e60621b1-75c1-4e4a-947f-ddf7e96b9729';
const tableToken = 'q'.repeat(43);
const receipt = { trackingToken: 't'.repeat(43), status: 'PENDING_REVIEW', totalCents: 3000 };
const profile = { customerContextRef: context, name: 'Cliente', phoneMasked: '(11) *****-1234', since: '2026-09-30T12:00:00Z', preferredBranchSlug: null, loyalty: null, addresses: [] };
const draft = { customerName: 'Cliente', customerPhone: '11987654321', items: [{ productId: 'a1a31731-d86c-4e10-bc87-b82b378ed150', quantity: 1 }], paymentIntent: 'CARD_ON_DELIVERY' as const, elapsedMs: 4000 };

// O SMS saiu da loja (D-R3-1, 02/10/2026): o cliente nao tem mais as duas
// chamadas OTP; a entrada e so por senha (ponte do cookie).
test('the SMS login calls are gone; private reads use only the verified Bearer and no cache', async () => {
  assert.equal('requestOtp' in apiCustomer, false); assert.equal('verifyOtp' in apiCustomer, false);
  const original = globalThis.fetch; const requests: Array<{url: string; init: RequestInit}> = [];
  globalThis.fetch = (async (url, init = {}) => { requests.push({ url: String(url), init });
    return new Response(JSON.stringify(profile), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    assert.deepEqual(await apiCustomer.me('design', account.token), profile);
    assert.equal(new Headers(requests[0].init.headers).get('Authorization'), `Bearer ${account.token}`); assert.equal(requests[0].init.cache, 'no-store');
    assert.ok(requests.every(request => request.init.credentials === 'omit'));
  } finally { globalThis.fetch = original; }
});

test('account recovery keeps canonical bytes and rejects missing/different identity without guest fallback', async () => {
  const original = globalThis.fetch; const requests: RequestInit[] = [];
  globalThis.fetch = (async (_url, init = {}) => { requests.push(init); return new Response(JSON.stringify(receipt), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
  try {
    const transaction = markAttempt(await createOrderTransaction(clientRequestId => ({ ...draft, clientRequestId, fulfillment: 'PICKUP', orderProtocol: 'v5', customerContextRef: context }), { id }));
    assert.equal(customerContextOf(transaction.snapshot), context); assert.equal(tableSnapshotOf(transaction.snapshot), null);
    await assert.rejects(apiCustomer.placeSnapshot('design', null, transaction));
    await assert.rejects(apiCustomer.placeSnapshot('design', { ...account, customerContextRef: 'account:v1:11111111-1111-4111-8111-111111111111' }, transaction));
    assert.equal(requests.length, 0);
    await apiCustomer.placeSnapshot('design', account, transaction);
    assert.equal(requests.length, 1); assert.equal(requests[0].body, transaction.snapshot);
    const headers = new Headers(requests[0].headers); assert.equal(headers.get('Authorization'), `Bearer ${account.token}`); assert.equal(headers.get('Idempotency-Key'), id); assert.equal(headers.get('x-public-order-protocol'), 'v5');
  } finally { globalThis.fetch = original; }
});

test('TABLE recovery requires both the original QR context and account; anonymous TABLE stays anonymous', async () => {
  const original = globalThis.fetch; const requests: RequestInit[] = [];
  globalThis.fetch = (async (url, init = {}) => { requests.push(init); return new Response(JSON.stringify(String(url).endsWith('/receipt') ? { state: 'ABSENT' } : receipt), { status: 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
  try {
    const transaction = markAttempt(await prepareTableOrder({ ...draft, customerContextRef: context }, tableRef, id));
    const proof = { token: tableToken, contextRef: tableRef };
    await assert.rejects(apiOrderContext.placeTableSnapshot('design', transaction, proof));
    await assert.rejects(apiOrderContext.receipt('design', transaction, proof));
    await assert.rejects(apiOrderContext.placeTableSnapshot('design', transaction, { ...proof, contextRef: 'table:v1:11111111-1111-4111-8111-111111111111:e60621b1-75c1-4e4a-947f-ddf7e96b9729' }, undefined, account));
    assert.equal(requests.length, 0);
    await apiOrderContext.placeTableSnapshot('design', transaction, proof, undefined, account);
    await apiOrderContext.receipt('design', transaction, proof, undefined, account);
    assert.ok(requests.every(request => new Headers(request.headers).get('Authorization') === `Bearer ${account.token}`));
    assert.equal(JSON.parse(String(requests[1].body)).customerContextRef, context);
    const guest = markAttempt(await prepareTableOrder(draft, tableRef, id));
    await apiOrderContext.placeTableSnapshot('design', guest, proof, undefined, account);
    assert.equal(new Headers(requests[2].headers).get('Authorization'), null); assert.equal(JSON.parse(String(requests[2].body)).customerContextRef, undefined);
  } finally { globalThis.fetch = original; }
});

test('malformed account data fails at the boundary instead of rendering an invalid identity/date', () => {
  assert.throws(() => parseCustomerProfile({ ...profile, customerContextRef: '11987654321' }));
  assert.throws(() => parseCustomerProfile({ ...profile, addresses: Array(6).fill({}) }));
  assert.throws(() => parseCustomerOrders({ orders: [{ placedAt: 'yesterday', totalCents: 1, fulfillment: 'PICKUP' }] }));
  assert.throws(() => customerContextOf(JSON.stringify({ customerContextRef: context })));
});

test('authenticated history accepts legacy read-only rows and projects only bounded repeatable item choices', () => {
  const order = { trackingToken: 't'.repeat(43), branchSlug: 'design', branchLabel: 'Design', displayCode: '42', placedAt: '2026-10-01T12:00:00Z', totalCents: 4200, fulfillment: 'PICKUP', serviceMode: null, itemsText: '2x Peixe', journeyStep: 'ENTREGUE', rating: null };
  const line = { productId: 'fish', name: 'Peixe', quantity: 2, note: 'Sem cebola', modifiers: [{ modifierId: 'side', quantity: 1 }], unitCents: 1, paymentReference: 'must-not-project' };
  assert.equal(parseCustomerOrders({ orders: [order] })[0].lines, undefined);
  assert.equal(parseCustomerOrders({ orders: [{ ...order, lines: null }] })[0].lines, null);
  assert.deepEqual(parseCustomerOrders({ orders: [{ ...order, lines: [line] }] })[0].lines, [{ productId: 'fish', name: 'Peixe', quantity: 2, note: 'Sem cebola', modifiers: [{ modifierId: 'side', quantity: 1 }] }]);
  for (const malformed of [[], Array(51).fill(line), [{ ...line, quantity: 21 }], [{ ...line, modifiers: [{ modifierId: 'side', quantity: 11 }] }], [{ ...line, modifiers: [line.modifiers[0], line.modifiers[0]] }], [{ ...line, note: 'x'.repeat(281) }], [{ ...line, productId: '' }]]) {
    assert.throws(() => parseCustomerOrders({ orders: [{ ...order, lines: malformed }] }));
  }
});
