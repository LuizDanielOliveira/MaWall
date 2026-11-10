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
  await waitFor(() => ui.element.querySelector('.cash-message'));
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
  await click(ui.method());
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
  await click(voidButton());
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
