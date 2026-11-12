import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { React, act, click, deferred, flush, input, loadComponent, mount, waitFor } from './test-support/component-harness.mjs';

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const translate = (key, values) => values ? `${key} ${Object.values(values).join(' ')}` : key;
const formatting = loadComponent('ui/formatters.ts', { '../i18n': { __esModule: true, default: { t: translate } } });
formatting.configureFormatting({ locale: 'en-US', currency: 'USD', timeZone: 'UTC' });
const fixture = (overrides = {}) => ({
  id: 'bill-A', status: 'PAYMENT_REQUESTED', totalCents: 10000, paidCents: 0,
  createdAt: '2026-09-05T10:00:00Z', tableSessionId: null, tableId: null,
  tableCode: null, orderCode: 'A101', channel: 'COUNTER', payments: [], splits: [], ...overrides,
});
const commonStubs = {
  'react-i18next': { useTranslation: () => ({ t: translate }) },
  '../../i18n': { __esModule: true, default: { t: translate } },
  '../../ui/formatters': formatting,
  './CashDialogs': { CashMovementDialog: () => null, CloseCashDialog: () => null, OpenCashDialog: () => null },
  '../documents/PrintButton': { PrintButton: () => null },
  './UnlinkedPaymentsDialog': { UnlinkedPaymentsDialog: () => null },
  '../reports/GatewayPanel': { StuckChargesSection: () => null },
  '../remote-data/RemoteDataBoundary': { RemoteDataBoundary: ({ children }) => children },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Um toque de ponteiro de verdade: pointerdown → mousedown → pointerup →
 * mouseup → click, com o `detail` do clique (2 = o 2o clique de um duplo).
 * Botao desligado nao recebe o clique, como no navegador.
 */
async function tap(element, detail = 1) {
  assert.ok(element, 'tap target exists');
  const { window } = globalThis;
  const Pointer = window.PointerEvent ?? window.MouseEvent;
  await act(async () => {
    element.dispatchEvent(new Pointer('pointerdown', { bubbles: true, cancelable: true, detail }));
    element.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true, detail }));
    element.dispatchEvent(new Pointer('pointerup', { bubbles: true, cancelable: true, detail }));
    element.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, cancelable: true, detail }));
    if (!element.disabled) element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  });
  await flush();
}

async function setup(t, initial = fixture(), options = {}) {
  let currentBill = structuredClone(initial);
  let closeFailure = options.closeFailure ?? false;
  const payments = [];
  const closes = [];
  const closeBodies = [];
  const confirms = [];
  const reads = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  const permissions = options.permissions ?? ['bill.view', 'bill.payment.register', 'bill.close'];
  const api = {
    cashRegisterCurrent: async () => null,
    cashRegisters: async () => ({ data: [], total: 0 }),
    cashRegisterUnlinkedPayments: async () => ({ count: 0, amountCents: 0, records: [] }),
    cashWallet: async () => ({ entries: [], balanceCents: 0, heldCount: 0, byMethod: [] }),
    cashRegisterPendingBills: async () => {
      const bills = currentBill.status === 'CLOSED' || currentBill.status === 'CANCELLED' ? [] : [{ ...currentBill, remainingCents: Math.max(0, currentBill.totalCents - currentBill.paidCents) }];
      return { bills, count: bills.length, remainingCents: bills.reduce((sum, bill) => sum + bill.remainingCents, 0) };
    },
    bill: async (_token, id) => { reads.push(id); return structuredClone(currentBill); },
    registerBillPayment: async (_token, id, payment) => {
      payments.push({ id, payment: structuredClone(payment) });
      if (options.paymentError) throw options.paymentError;
      if (options.paymentFailure) throw new Error('Rejected');
      if (options.paymentDelay) await options.paymentDelay.promise;
      currentBill.paidCents += payment.amountCents;
      const target = currentBill.splits.find((split) => split.id === payment.billSplitId);
      if (target) target.payments.push({ id: 'received', method: payment.method, amountCents: payment.amountCents });
      currentBill.status = currentBill.paidCents >= currentBill.totalCents ? 'PAID' : 'PARTIALLY_PAID';
      return { bill: structuredClone(currentBill), idempotencyKey: 'fixture-intent' };
    },
    confirmBillPaymentIntent: async (...args) => confirms.push(args),
    closeBill: async (_token, id, body) => {
      closes.push(id);
      closeBodies.push(body ?? null);
      if (options.closeError) throw options.closeError;
      if (closeFailure) throw new Error('Closure refused');
      currentBill.status = body?.voidCancelledDelivery ? 'CANCELLED' : 'CLOSED';
      return structuredClone(currentBill);
    },
  };
  const { CashCenter } = loadComponent('components/cash/CashCenter.tsx', {
    ...commonStubs,
    '../../lib/api': { api },
    '../../auth/use-auth': { useAuth: () => ({ user: { permissions } }) },
  });
  const props = { token: 'fixture', canView: true, canManage: options.canManage ?? false,
    canWithdraw: false, canAdjust: false, canViewShifts: false, canManageShifts: false, realtimeActive: true };
  const ui = await mount(CashCenter, props, (child) => React.createElement(QueryClientProvider, { client }, child));
  t.after(async () => { await ui.unmount(); client.clear(); });
  await waitFor(() => ui.element.querySelector('.cash-pending'));
  const action = () => ui.element.querySelector('.cash-pending-settle');
  const method = () => ui.element.querySelector('.cash-pending-methods button');
  async function expand() {
    await click(action());
    await waitFor(() => method());
  }
  return { ...ui, payments, closes, closeBodies, confirms, reads, client, action, method, expand,
    permitClose: () => { closeFailure = false; },
    async externalReceipt(cents) {
      currentBill.paidCents += cents;
      await act(async () => { await client.refetchQueries({ queryKey: ['cash-register-pending-bills'] }); });
      await flush();
    },
  };
}

test('cash receives an unsplit bill with payment permission independently of cash-register manage', async (t) => {
  const ui = await setup(t);
  await ui.expand();
  assert.deepEqual(ui.reads, ['bill-A']);
  assert.equal(ui.element.querySelector('.cash-pending-methods select'), null);
  await click(ui.method());
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
  assert.deepEqual(ui.payments, [{ id: 'bill-A', payment: { method: 'CASH', amountCents: 10000, note: 'cash.pending.paymentNote' } }]);
  assert.deepEqual(ui.closes, ['bill-A']);
  assert.equal(ui.confirms[0][2], 'fixture-intent');
});

for (const paidCents of [0, 2000]) {
  test(`cash sends only the selected split, including a partially paid share (${paidCents})`, async (t) => {
    const splits = [
      { id: 'part-A', name: 'Alice', totalCents: 5000, isPaid: false, payments: [] },
      { id: 'part-B', name: 'Bob', totalCents: 5000, isPaid: false, payments: paidCents ? [{ id: 'old', method: 'PIX_ONLINE', amountCents: paidCents }] : [] },
    ];
    const ui = await setup(t, fixture({ paidCents, splits }));
    await ui.expand();
    await input(ui.element.querySelector('.cash-pending-methods select'), 'part-B');
    await click(ui.method());
    await waitFor(() => ui.payments.length === 1 && !ui.action().disabled);
    assert.equal(ui.payments[0].payment.billSplitId, 'part-B');
    assert.equal(ui.payments[0].payment.amountCents, 5000 - paidCents);
    assert.equal(ui.closes.length, 0, 'one paid share does not close the whole bill');
    assert.match(ui.element.querySelector('.cash-message').textContent, /recordedSuccess/);
  });
}

test('resumed consumption has an explicit unallocated target while a PENDING share remains selectable', async (t) => {
  const splits = [{ id: 'part-A', name: 'Alice', totalCents: 5000, isPaid: true,
    payments: [{ id: 'debt', method: 'PENDING', amountCents: 5000 }] }];
  const ui = await setup(t, fixture({ totalCents: 7000, splits }));
  await ui.expand();
  const selector = ui.element.querySelector('.cash-pending-methods select');
  assert.equal(selector.options.length, 2);
  assert.equal(selector.value, 'part-A');
  await input(selector, '');
  await click(ui.method());
  await waitFor(() => ui.payments.length === 1);
  assert.equal(ui.payments[0].payment.amountCents, 2000);
  assert.equal(Object.hasOwn(ui.payments[0].payment, 'billSplitId'), false);
  assert.equal(ui.closes.length, 0);
});

test('receipt success and close failure keep zero remaining with a close-only recovery', async (t) => {
  const ui = await setup(t, fixture(), { closeFailure: true });
  await ui.expand();
  await click(ui.method());
  await waitFor(() => ui.element.querySelector('.cash-message') && !ui.action()?.disabled);
  assert.match(ui.element.querySelector('.cash-message').textContent, /closePending/);
  assert.match(ui.action().textContent, /closeBill/);
  assert.match(ui.element.querySelector('.cash-pending-remaining').textContent, /0\.00/);
  assert.equal(ui.method(), null);
  ui.permitClose();
  await click(ui.action());
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
  assert.equal(ui.payments.length, 1, 'recovery must never register payment again');
  assert.equal(ui.closes.length, 2);
});

test('a reopened PAID account offers only closing, and financial permissions remain independent', async (t) => {
  const ui = await setup(t, fixture({ status: 'PAID', paidCents: 10000 }), { permissions: ['bill.close'] });
  assert.match(ui.action().textContent, /closeBill/);
  await click(ui.action());
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
  assert.equal(ui.payments.length, 0);
});

test('cash-register manage alone does not offer a receipt or a bill close', async (t) => {
  const ui = await setup(t, fixture(), { permissions: ['cash_register.manage'], canManage: true });
  assert.equal(ui.action(), null);
  assert.ok(ui.element.querySelector('.cash-pending-open'));
});

test('a receipt rejection keeps the exact selected target open for correction or retry', async (t) => {
  const ui = await setup(t, fixture(), { paymentFailure: true });
  await ui.expand();
  await click(ui.method());
  // A recusa e dita NA LINHA da conta, nunca no aviso do topo.
  await waitFor(() => ui.element.querySelector('.cash-pending-notice'));
  assert.match(ui.element.querySelector('.cash-pending-notice').textContent, /cash\.common\.operationError/);
  assert.ok(ui.element.querySelector('.cash-message') === null, 'a recusa subiu para o aviso do topo');
  assert.ok(ui.method());
  assert.equal(ui.closes.length, 0);
  assert.equal(ui.confirms.length, 0);
});

test('pending receipt disables target/method controls and a background balance change requires reloading the target', async (t) => {
  const delay = deferred();
  const ui = await setup(t, fixture(), { paymentDelay: delay });
  await ui.expand();
  await ui.externalReceipt(2000);
  assert.equal(ui.method(), null);
  assert.match(ui.element.querySelector('.cash-pending-methods').textContent, /balanceChanged/);
  await click(ui.action());
  await ui.expand();
  await click(ui.method());
  assert.equal(ui.method().disabled, true);
  await click(ui.method());
  assert.equal(ui.payments.length, 1);
  assert.equal(ui.payments[0].payment.amountCents, 8000);
  await act(async () => delay.resolve());
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
});

test('a cancelled delivery is named in place and "receive anyway" pays only after confirming on the chip', async (t) => {
  const ui = await setup(t, fixture({ channel: 'DELIVERY', deliveryCancelled: true }));
  assert.match(ui.element.querySelector('.cash-pending-cancelled').textContent, /deliveryCancelled/);
  assert.match(ui.action().textContent, /receiveAnyway/);
  await ui.expand();
  await click(ui.method());
  assert.equal(ui.payments.length, 0, 'the first tap only arms the method');
  assert.match(ui.method().textContent, /confirmMethod/);
  await sleep(450);
  await tap(ui.method());
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
  assert.equal(ui.payments.length, 1);
  assert.equal(ui.payments[0].payment.acknowledgeCancelledDelivery, true);
  assert.deepEqual(ui.closes, ['bill-A']);
});

test('"close without collecting" voids an unpaid cancelled-delivery bill after an in-place confirmation', async (t) => {
  const ui = await setup(t, fixture({ channel: 'DELIVERY', deliveryCancelled: true }));
  const voidButton = () => ui.element.querySelector('.cash-pending-void');
  await click(voidButton());
  assert.equal(ui.closes.length, 0, 'the first tap only asks for confirmation');
  assert.match(ui.element.querySelector('.cash-pending-confirm').textContent, /voidConfirm/);
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
  assert.equal(ui.payments.length, 0);
  assert.deepEqual(ui.closeBodies, [{ voidCancelledDelivery: true }]);
});

test('a live delivery keeps the plain receipt and never offers closing without collecting', async (t) => {
  const ui = await setup(t, fixture({ channel: 'DELIVERY', deliveryCancelled: false }));
  assert.equal(ui.element.querySelector('.cash-pending-void'), null);
  assert.equal(ui.element.querySelector('.cash-pending-cancelled'), null);
  await ui.expand();
  await click(ui.method());
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
  assert.equal(Object.hasOwn(ui.payments[0].payment, 'acknowledgeCancelledDelivery'), false);
});

test('legacy PENDING wallet entries cannot be selected or withdrawn as received money', async (t) => {
  const { CashWalletPanel } = loadComponent('components/cash/CashWalletPanel.tsx', commonStubs);
  const requests = [];
  const entry = { id: 'received', method: 'CASH', amountCents: 1000, status: 'HELD', createdAt: '2026-09-05T10:00:00Z', reason: 'Received cash' };
  const wallet = { entries: [{ ...entry, id: 'pending', method: 'PENDING' }, entry],
    balanceCents: 1000, heldCount: 1, byMethod: [{ method: 'CASH', amountCents: 1000, count: 1 }] };
  const ui = await mount(CashWalletPanel, { wallet, canManage: true, canRemoveCash: true,
    busy: false, hasOpenRegister: true, onSettle() {}, onWithdraw: (ids) => requests.push(ids) });
  t.after(() => ui.unmount());
  assert.equal(ui.element.querySelectorAll('.cash-wallet-row').length, 1);
  assert.doesNotMatch(ui.element.querySelector('.cash-wallet-list').textContent, /cash.paymentMethod.pending/);
  await click(ui.element.querySelector('.cash-wallet-row input'));
  await click(ui.element.querySelector('.cash-wallet-withdraw-toggle'));
  await input(ui.element.querySelector('.cash-wallet-withdraw input'), 'Move to safe');
  await click(ui.element.querySelector('.cash-wallet-withdraw button'));
  assert.deepEqual(requests, [['received']]);
});

test('a legacy unlinked PENDING record disables wallet custody with an explicit explanation', async (t) => {
  const { UnlinkedPaymentsDialog } = loadComponent('components/cash/UnlinkedPaymentsDialog.tsx', {
    ...commonStubs,
    './CashDialogs': { CashDialog: ({ children }) => React.createElement('div', null, children) },
  });
  const requests = [];
  const entry = { id: 'cash', method: 'CASH', amountCents: 1000, createdAt: '2026-09-05T10:00:00Z' };
  const ui = await mount(UnlinkedPaymentsDialog, {
    records: [{ ...entry, id: 'pending', method: 'PENDING' }, entry], registers: [], busy: false,
    onLink() {}, onReviewOutside() {}, onIgnore() {}, onClose() {}, onHoldInWallet: (ids) => requests.push(ids),
  });
  t.after(() => ui.unmount());
  await click(ui.element.querySelector('.cash-unlinked-allrow input'));
  await input(ui.element.querySelector('.cash-unlinked-ignore input'), 'No open register');
  const hold = ui.element.querySelector('.cash-unlinked-wallet-btn');
  assert.equal(hold.disabled, true);
  assert.match(hold.title, /pendingCannotWallet/);
  await click(hold);
  assert.equal(requests.length, 0);
  await click(ui.element.querySelectorAll('.cash-unlinked-row input')[1]);
  assert.equal(hold.disabled, false);
  await click(hold);
  assert.deepEqual(requests, [['cash']]);
});

/* ---- #523: o duplo clique nao registra dinheiro; a recusa e dita na linha ---- */

const cancelledBill = (overrides = {}) => fixture({ channel: 'DELIVERY', deliveryCancelled: true, ...overrides });
const armedChip = (ui) => ui.element.querySelector('.cash-pending-methods button[aria-pressed="true"]');

test('P2: armed chip ignores taps at 80 ms and 250 ms and registers only at 450 ms', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  await tap(ui.method());
  assert.ok(armedChip(ui) === ui.method(), 'the first tap arms the chip');
  await sleep(80);
  await tap(ui.method());
  assert.equal(ui.payments.length, 0, '80 ms after arming must not register');
  await sleep(170);
  await tap(ui.method());
  assert.equal(ui.payments.length, 0, '250 ms after arming must not register');
  await sleep(200);
  await tap(ui.method());
  await waitFor(() => ui.payments.length === 1);
  assert.equal(ui.payments[0].payment.acknowledgeCancelledDelivery, true);
});

test('P2: the second click of a double click never registers, even after the window', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  await tap(ui.method(), 1);
  await sleep(450);
  await tap(ui.method(), 2);
  await sleep(50);
  assert.equal(ui.payments.length, 0, 'detail 2 registered money');
  assert.ok(armedChip(ui) === ui.method(), 'the chip stays armed for a deliberate tap');
});

test('P2: arming on share A and switching to share B disarms (one tap on B only arms)', async (t) => {
  const splits = [
    { id: 'part-A', name: 'Alice', totalCents: 5000, isPaid: false, payments: [] },
    { id: 'part-B', name: 'Bob', totalCents: 5000, isPaid: false, payments: [] },
  ];
  const ui = await setup(t, cancelledBill({ splits }));
  await ui.expand();
  await tap(ui.method());
  assert.ok(armedChip(ui) !== null);
  await input(ui.element.querySelector('.cash-pending-methods select'), 'part-B');
  assert.ok(armedChip(ui) === null, 'switching the share kept the chip armed');
  await sleep(450);
  await tap(ui.method());
  await sleep(50);
  assert.equal(ui.payments.length, 0, 'one tap on share B registered money');
  assert.ok(armedChip(ui) === ui.method(), 'the tap on B only arms');
});

test('P2: losing focus disarms the chip', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  await tap(ui.method());
  assert.ok(armedChip(ui) !== null);
  await act(async () => {
    ui.method().dispatchEvent(new globalThis.window.FocusEvent('focusout', { bubbles: true }));
  });
  await flush();
  assert.ok(armedChip(ui) === null, 'blur kept the chip armed');
});

test('void confirmation: exact amount, a double click from the opener never confirms, Esc and Back undo with no effect', async (t) => {
  const ui = await setup(t, cancelledBill({ totalCents: 4390 }));
  const opener = () => ui.element.querySelector('.cash-pending-void');
  const go = () => ui.element.querySelector('.cash-pending-confirm-go');
  const back = () => ui.element.querySelector('.cash-pending-confirm-back');
  // Duplo clique no botao que abre: o 2o cai no proprio botao (agora desligado), nunca no Confirmar.
  await tap(opener(), 1);
  await tap(opener(), 2);
  assert.match(ui.element.querySelector('.cash-pending-confirm p').textContent, /voidConfirm \$43\.90/);
  assert.ok(opener().disabled === true, 'the opener left its place (the 2nd click would slide)');
  await tap(go(), 2);
  await tap(go(), 1);
  assert.equal(ui.closes.length, 0, 'a tap inside the window (or a 2nd click) confirmed');
  await waitFor(() => document.activeElement === back(), 'focus did not go to Back');
  await act(async () => {
    back().dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await flush();
  assert.ok(ui.element.querySelector('.cash-pending-confirm') === null, 'Esc did not undo');
  await waitFor(() => document.activeElement === opener(), 'focus did not return to the opener');
  await tap(opener());
  await waitFor(() => back());
  await tap(back());
  assert.ok(ui.element.querySelector('.cash-pending-confirm') === null, 'Back did not undo');
  assert.equal(ui.closes.length, 0);
  assert.equal(ui.payments.length, 0);
});

test('P3: a refund in progress refuses "collect anyway" on the row, and the armed chip is gone', async (t) => {
  const ui = await setup(t, cancelledBill(), { paymentError: Object.assign(new Error('cru'), { status: 409, payload: { code: 'BILL_REFUND_IN_PROGRESS' } }) });
  await ui.expand();
  await tap(ui.method());
  await sleep(450);
  await tap(ui.method());
  await waitFor(() => ui.element.querySelector('.cash-pending-notice'));
  assert.equal(ui.element.querySelector('.cash-pending-notice').textContent, 'cash.pending.errors.refundInProgress');
  assert.ok(ui.element.querySelector('.cash-message') === null);
  assert.ok(armedChip(ui) === null, 'the refused chip stayed armed');
  assert.equal(ui.payments.length, 1);
});

const refusal = (status, payload) => Object.assign(new Error('Texto cru do servidor em portugues com mais de cem caracteres que nunca deveria aparecer'), { status, payload });
for (const [label, error, key] of [
  ['BILL_HAS_PAYMENT', refusal(409, { code: 'BILL_HAS_PAYMENT' }), 'cash.pending.errors.hasPayment'],
  ['DELIVERY_NOT_CANCELLED', refusal(409, { code: 'DELIVERY_NOT_CANCELLED' }), 'cash.pending.errors.deliveryNotCancelled'],
  ['BILL_REFUND_IN_PROGRESS', refusal(409, { code: 'BILL_REFUND_IN_PROGRESS' }), 'cash.pending.errors.refundInProgress'],
  ['PIX_CHARGE_ACTIVE', refusal(409, { code: 'PIX_CHARGE_ACTIVE' }), 'cash.pending.errors.onlineChargeActive'],
  ['ORDER_EDIT_CHANNEL', refusal(409, { code: 'ORDER_EDIT_CHANNEL' }), 'cash.pending.errors.channelOrder'],
  ['ORDER_EDIT_PREPAID', refusal(409, { code: 'ORDER_EDIT_PREPAID' }), 'cash.pending.errors.prepaidOrder'],
  ['ORDER_EDIT_ITEM_DELIVERED', refusal(409, { code: 'ORDER_EDIT_ITEM_DELIVERED' }), 'cash.pending.errors.itemDelivered'],
  ['409 with an unknown code (the CAS)', refusal(409, { code: 'ALGO_NOVO' }), 'cash.pending.errors.billChanged'],
  ['409 without a code', refusal(409, {}), 'cash.pending.errors.billChanged'],
]) {
  test(`P3: ${label} is said on the bill row, never as the raw server text`, async (t) => {
    const ui = await setup(t, cancelledBill(), { closeError: error });
    await tap(ui.element.querySelector('.cash-pending-void'));
    await sleep(450);
    await tap(ui.element.querySelector('.cash-pending-confirm-go'));
    await waitFor(() => ui.element.querySelector('.cash-pending-row .cash-pending-notice'));
    assert.equal(ui.element.querySelector('.cash-pending-notice').textContent, key);
    assert.doesNotMatch(ui.element.textContent, /Texto cru do servidor/);
    assert.ok(ui.element.querySelector('.cash-message') === null, 'the refusal went to the top message');
    assert.ok(ui.element.querySelector('.cash-pending-void').disabled === false, 'the row stayed broken');
  });
}

test('P3/P4: pt-BR and en-US carry the same row phrases, each short enough for two lines at 360 px; the hint is never under 12 px', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const block = (source) => /\n {6}errors: \{\n([\s\S]*?)\n {6}\},/.exec(source.slice(source.indexOf('    pending: {')))?.[1] ?? '';
  const phrases = (source) => Object.fromEntries([...block(source).matchAll(/^ {8}(\w+): "([^"]*)",$/gm)].map((m) => [m[1], m[2]]));
  const pt = phrases(read('../i18n/locales/parts/pt-BR.cash.ts'));
  const en = phrases(read('../i18n/locales/parts/en-US.cash.ts'));
  assert.deepEqual(Object.keys(pt).sort(), ['billChanged', 'channelOrder', 'deliveryCancelledBlocked', 'deliveryNotCancelled',
    'hasPayment', 'itemDelivered', 'onlineChargeActive', 'prepaidOrder', 'refundInProgress']);
  assert.deepEqual(Object.keys(en).sort(), Object.keys(pt).sort());
  for (const text of [...Object.values(pt), ...Object.values(en)]) assert.ok(text.length <= 80, `longer than two lines: ${text}`);
  const css = read('../components/cash/pending-bills-v2.css');
  assert.match(read('../design-system/v2/tokens.css'), /--ros-text-xs: 0\.75rem;/);
  assert.match(css, /\.cash-pending \.cash-pending-methods small \{\n {2}font-size: var\(--ros-text-xs\);/);
  assert.doesNotMatch(css.replace(/var\(--ros-[a-z0-9-]+\)/g, ''), /var\(--/, 'only V2 tokens');
  assert.match(css, /\.cash-pending-confirm button \{[^}]*min-height: 44px;/);
  assert.match(css, /\.cash-pending-confirm button:focus-visible \{\n {2}outline: none;\n {2}box-shadow: var\(--ros-focus-ring\);/);
});
