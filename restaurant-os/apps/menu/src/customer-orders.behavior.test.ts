import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { CustomerOrder, CustomerSession } from './api-customer.ts';
import type { PastOrder } from './state/order-history.ts';
import { act, click, deferred, loadComponent, mount, waitFor } from '../../web/src/lib/test-support/component-harness.mjs';

const noop = () => {};
const account: CustomerSession = { token: 'private-session-proof-A', customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2', name: null, phoneMasked: '***1234', since: '2026-10-01T12:00:00Z', preferredBranchSlug: null, loyalty: null, addresses: [] };
const store = { slug: 'design', locale: 'pt-BR', currency: 'BRL', timezone: 'America/Sao_Paulo', capabilities: { reviews: true } };
const lines = [{ productId: 'fish', name: 'Peixe da conta', quantity: 2, note: 'Sem cebola', modifiers: [{ modifierId: 'side', quantity: 1 }] }];
const order: CustomerOrder = { trackingToken: 'account-order-token', branchSlug: 'design', branchLabel: 'Matriz', displayCode: '42', placedAt: '2026-10-01T12:00:00Z', totalCents: 4000, fulfillment: 'PICKUP', serviceMode: null, itemsText: '2× Peixe da conta', journeyStep: 'ENTREGUE', rating: null, lines };
const local: PastOrder = { slug: 'design', token: 'local-guest-token', placedAt: Date.parse(order.placedAt), totalCents: 100, lines: [{ productId: 'guest', name: 'Pedido de outra pessoa no aparelho', quantity: 1, note: null, modifiers: [] }] };
const button = (root: ParentNode, text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === text);
function setup(read: (...args: any[]) => Promise<CustomerOrder[]>, eligibility = { canReview: false, review: null as null | { rating: number } }) {
  const actions: Array<{ kind: string; order: PastOrder }> = [];
  const reads: string[] = [];
  const { OrdersScreen } = loadComponent(fileURLToPath(new URL('./screens/OrdersScreen.tsx', import.meta.url)), {
    '../api-customer': { apiCustomer: { orders: read } },
    '../api': { api: { track: async (_slug: string, token: string) => { reads.push(token); return { journeyStep: 'ENTREGUE', totalCents: 4000, placedAt: order.placedAt, fulfillment: 'PICKUP', review: null, items: [] }; } }, ShopError: class extends Error {} },
    '../api-review': { reviewApi: { receivedEligibility: async () => eligibility } },
  });
  const props = { account, store, orders: [local], activeOrders: [], onBack: noop, onForget: noop,
    onTrack: (order: PastOrder) => actions.push({ kind: 'track', order }), onReorder: (order: PastOrder) => actions.push({ kind: 'reorder', order }), onRate: (order: PastOrder) => actions.push({ kind: 'rate', order }) };
  return { OrdersScreen, props, actions, reads };
}

test('account history uses authenticated rows, active/previous cards and canonical replay lines without adopting device history', async () => {
  const calls: unknown[][] = [];
  const current = { ...order, trackingToken: 'active-account-token', journeyStep: 'EM_PREPARO', itemsText: 'Pedido atual da conta' };
  const testbed = setup(async (...args) => { calls.push(args); return [current, { ...order, rating: 5 }]; });
  const screen = await mount(testbed.OrdersScreen, testbed.props);
  try {
    assert.equal(calls[0][0], 'design'); assert.equal(calls[0][1], account.token);
    assert.match(screen.element.querySelector('.shop-orders__current')!.textContent!, /Em preparo/);
    assert.match(screen.element.querySelector('.shop-orders__list')!.textContent!, /Anteriores|Peixe da conta/);
    assert.doesNotMatch(screen.element.textContent!, /outra pessoa|Apagar histórico/);
    assert.equal(screen.element.querySelector('[aria-label="Avaliação: 5 de 5 estrelas"]')?.tagName, 'SPAN');
    await click(button(screen.element, 'Pedir de novo'));
    assert.equal(testbed.actions[0].kind, 'reorder'); assert.deepEqual(testbed.actions[0].order.lines, lines);
    assert.equal(testbed.actions[0].order.token, order.trackingToken);
    await click(screen.element.querySelector('button.shop-orders__current'));
    assert.equal(testbed.actions[1].kind, 'track'); assert.equal(testbed.actions[1].order.token, current.trackingToken);
    assert.deepEqual(testbed.reads, []); assert.deepEqual(testbed.props.orders, [local]);
  } finally { await screen.unmount(); }
});

test('rating needs current server eligibility; another branch links to its own order and never repeats here', async () => {
  const testbed = setup(async () => [order, { ...order, branchSlug: 'other', branchLabel: 'Outra filial', trackingToken: 'other-order-token' }], { canReview: true, review: null });
  const screen = await mount(testbed.OrdersScreen, testbed.props);
  try {
    await waitFor(() => Boolean(button(screen.element, 'Avaliar')));
    await click(button(screen.element, 'Avaliar'));
    assert.deepEqual(testbed.actions[0], { kind: 'rate', order: { slug: 'design', token: order.trackingToken, placedAt: Date.parse(order.placedAt), totalCents: 4000, lines } });
    assert.deepEqual(testbed.reads, [order.trackingToken]);
    const other = [...screen.element.querySelectorAll('.shop-orders__card')].find(card => card.textContent?.includes('Outra filial'))!;
    assert.equal(other.querySelector('a')!.getAttribute('href'), '/pedir/other/p/other-order-token');
    assert.equal(button(other, 'Pedir de novo'), undefined); assert.equal(button(other, 'Avaliar'), undefined);
  } finally { await screen.unmount(); }
});

test('legacy rows without repeatable lines stay readable; disabled review capability starts no review reads', async () => {
  const testbed = setup(async () => [{ ...order, lines: null }]);
  const screen = await mount(testbed.OrdersScreen, { ...testbed.props, store: { ...store, capabilities: { reviews: false } } });
  try {
    assert.match(screen.element.textContent!, /Peixe da conta/);
    assert.equal(button(screen.element, 'Pedir de novo'), undefined); assert.equal(button(screen.element, 'Avaliar'), undefined);
    await click(button(screen.element, 'Acompanhar')); assert.deepEqual(testbed.actions[0].order.lines, []);
    assert.deepEqual(testbed.reads, []);
  } finally { await screen.unmount(); }
});

test('failed account read never substitutes local orders, and retry uses the authenticated source again', async () => {
  let attempts = 0;
  const testbed = setup(async () => { if (++attempts === 1) throw new Error('offline'); return [{ ...order, rating: 4 }]; });
  const screen = await mount(testbed.OrdersScreen, testbed.props);
  try {
    assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /pedidos da conta/);
    assert.doesNotMatch(screen.element.textContent!, /outra pessoa|Peixe da conta/);
    await click(button(screen.element, 'Atualizar pedidos'));
    assert.match(screen.element.textContent!, /Peixe da conta/); assert.equal(attempts, 2);
  } finally { await screen.unmount(); }
});

test('switching account proof aborts late history and cannot restore the previous private list', async () => {
  const late = deferred(); let firstSignal: AbortSignal | undefined;
  const testbed = setup(async (_slug, token, signal) => { if (token === account.token) { firstSignal = signal; return late.promise; } return []; });
  const screen = await mount(testbed.OrdersScreen, testbed.props);
  try {
    await screen.render({ ...testbed.props, account: { ...account, token: 'new-private-session-proof-B', customerContextRef: 'account:v1:11111111-1111-4111-8111-111111111111' } });
    assert.equal(firstSignal?.aborted, true);
    await act(async () => late.resolve([order]));
    assert.doesNotMatch(screen.element.textContent!, /Peixe da conta|outra pessoa/);
    assert.match(screen.element.textContent!, /próximo pedido começa aqui/);
  } finally { await screen.unmount(); }
});

test('session restoration never flashes the device history as account orders', async () => {
  let requests = 0; const testbed = setup(async () => { requests++; return [order]; });
  const screen = await mount(testbed.OrdersScreen, { ...testbed.props, account: null, accountLoading: true });
  try {
    assert.match(screen.element.textContent!, /Abrindo seus pedidos/);
    assert.doesNotMatch(screen.element.textContent!, /outra pessoa|Peixe da conta/); assert.equal(requests, 0);
  } finally { await screen.unmount(); }
});
