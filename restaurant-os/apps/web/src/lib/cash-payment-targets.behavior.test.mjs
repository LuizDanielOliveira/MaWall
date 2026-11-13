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

const apiErrors = loadComponent('lib/api-error.ts');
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
      const own = currentBill.status === 'CLOSED' || currentBill.status === 'CANCELLED' ? [] : [{ ...currentBill, remainingCents: Math.max(0, currentBill.totalCents - currentBill.paidCents) }];
      // `others`: contas paradas ao lado (antes, com `othersFirst`), so para a lista.
      const others = (options.others ?? []).map((bill) => ({ ...bill, remainingCents: Math.max(0, bill.totalCents - bill.paidCents) }));
      const bills = options.othersFirst ? [...others, ...own] : [...own, ...others];
      return { bills, count: bills.length, remainingCents: bills.reduce((sum, bill) => sum + bill.remainingCents, 0) };
    },
    bill: async (_token, id) => {
      reads.push(id);
      if (options.rereadFails && closes.length > 0) throw new Error('reread failed');
      return structuredClone(id === currentBill.id ? currentBill : (options.others ?? []).find((bill) => bill.id === id));
    },
    registerBillPayment: async (_token, id, payment) => {
      payments.push({ id, payment: structuredClone(payment) });
      if (id !== currentBill.id) return { bill: structuredClone((options.others ?? []).find((bill) => bill.id === id)), idempotencyKey: 'other-intent' };
      if (options.paymentError) {
        // `goneOnRefusal`: a conta foi fechada por fora; a recusa chega e ela sai da lista.
        if (options.goneOnRefusal) currentBill.status = 'CLOSED';
        throw options.paymentError;
      }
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
      if (options.closeDelay) await options.closeDelay.promise;
      if (options.closeError) {
        // `closedAnyway`: a resposta se perdeu e a conta saiu das pendentes —
        // 'void' (cancelada, sem pagamento) ou 'paid' (outro caixa recebeu e fechou).
        if (options.goneOnRefusal) currentBill.status = 'CLOSED';
        if (options.closedAnyway === 'paid') Object.assign(currentBill, { status: 'CLOSED', paidCents: currentBill.totalCents });
        else if (options.closedAnyway) currentBill.status = 'CANCELLED';
        throw options.closeError;
      }
      if (closeFailure) throw new Error('Closure refused');
      currentBill.status = body?.voidCancelledDelivery ? 'CANCELLED' : 'CLOSED';
      return structuredClone(currentBill);
    },
  };
  const { CashCenter } = loadComponent('components/cash/CashCenter.tsx', {
    ...commonStubs,
    // A MESMA ApiError que o teste lanca: `operatorErrorMessage` reconhece por instanceof.
    './api-error.ts': apiErrors,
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
    async setTotal(cents) {
      currentBill.totalCents = cents;
      await act(async () => { await client.refetchQueries({ queryKey: ['cash-register-pending-bills'] }); });
      await flush();
    },
  };
}

test('cash receives an unsplit bill with payment permission independently of cash-register manage', async (t) => {
  const ui = await setup(t);
  await ui.expand();
  assert.deepEqual(ui.reads, ['bill-A']);
  assert.ok(ui.element.querySelector('.cash-pending-methods select') === null);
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
  assert.ok(ui.method() === null);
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
  assert.ok(ui.action() === null);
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
  assert.ok(ui.method() === null);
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
  // O rotulo nao muda (nada se desloca): o nome acessivel e a dica dizem o 2o toque.
  assert.equal(ui.method().textContent, 'cash.paymentMethod.cash');
  assert.match(ui.method().getAttribute('aria-label'), /^cash\.pending\.confirmMethod cash\.paymentMethod\.cash$/);
  assert.match(ui.element.querySelector('.cash-pending-methods small').textContent, /^cash\.pending\.armedHint cash\.paymentMethod\.cash \$100\.00$/);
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
  assert.ok(ui.element.querySelector('.cash-pending-void') === null);
  assert.ok(ui.element.querySelector('.cash-pending-cancelled') === null);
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
  assert.ok(opener().getAttribute('aria-disabled') === 'true', 'the opener is not marked off while confirming');
  assert.ok(opener().disabled === false, 'a really disabled opener throws focus out on mousedown');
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

/* ---- recusas: a ApiError de verdade, dos dois lados (receber e fechar) ---- */

const RAW = 'Texto cru do servidor que nunca deveria aparecer na linha';
const apiError = (status, payload) => new apiErrors.ApiError(RAW, status, payload);

/** Recusa no lado pedido; devolve a tela, o botao de origem e a frase da linha. */
async function refuse(t, side, error, bill = cancelledBill(), extra = {}) {
  const ui = await setup(t, bill, { ...(side === 'close' ? { closeError: error } : { paymentError: error }), ...extra });
  let origin;
  if (side === 'close') {
    origin = ui.element.querySelector('.cash-pending-void');
    await tap(origin);
    await sleep(450);
    await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  } else {
    await ui.expand();
    origin = ui.method();
    await tap(origin);
    await sleep(450);
    await tap(origin);
  }
  await waitFor(() => ui.element.querySelector('.cash-pending-row .cash-pending-notice'), 'no notice on the row');
  return { ui, origin, notice: () => ui.element.querySelector('.cash-pending-notice')?.textContent ?? null };
}

const FAMILIES = [
  ['BILL_HAS_PAYMENT (also the lost CAS)', apiError(409, { code: 'BILL_HAS_PAYMENT', message: RAW }), 'cash.pending.errors.hasPayment'],
  ['BILL_REFUND_IN_PROGRESS', apiError(409, { code: 'BILL_REFUND_IN_PROGRESS', message: RAW }), 'cash.pending.errors.refundInProgress'],
  ['an unknown payment outcome (check the bill, never "try again")', apiError(409, { code: 'IDEMPOTENCY_OUTCOME_UNKNOWN', message: RAW }), 'cash.pending.paymentErrors.commandUnknown'],
  ['a command still running (wait)', apiError(409, { code: 'IDEMPOTENCY_COMMAND_PENDING', message: RAW }), 'cash.pending.paymentErrors.commandPending'],
  ['no open register', apiError(409, { code: 'CASH_REGISTER_REQUIRED', message: RAW }), 'cash.pending.paymentErrors.cashRegisterRequired'],
  ['409 without a code', apiError(409, { message: RAW }), 'cash.pending.errors.billChanged'],
  // Codigo que a linha nao conhece: o tradutor de sempre da tela (operatorErrors.codes.<codigo>), nunca "a conta mudou".
  ['409 with a code the row does not know', apiError(409, { code: 'TERMINAL_CHARGE_LIVE_LOCK', message: RAW }), 'operatorErrors.codes.TERMINAL_CHARGE_LIVE_LOCK '],
  ['a network failure', apiError(0, null), 'cash.common.operationError'],
];
for (const side of ['receive', 'close']) {
  for (const [label, error, expected] of FAMILIES) {
    test(`P3 (${side}): ${label} is said on the bill row and focus returns to the button that acted`, async (t) => {
      const { ui, origin, notice } = await refuse(t, side, error);
      assert.equal(notice(), expected);
      assert.ok(ui.element.querySelector('.cash-message') === null, 'the refusal went to the top message');
      assert.ok(ui.element.querySelector('.cash-pending-notice').getAttribute('role') === 'alert');
      await waitFor(() => document.activeElement === origin, 'focus did not return to the button that acted');
      if (side === 'close') assert.ok(ui.element.querySelector('.cash-pending-void').disabled === false, 'the row stayed broken');
      else assert.ok(armedChip(ui) === null, 'the refused chip stayed armed');
    });
  }
}

for (const [code, key] of [
  ['DELIVERY_NOT_CANCELLED', 'cash.pending.errors.deliveryNotCancelled'],
  ['PIX_CHARGE_ACTIVE', 'cash.pending.errors.onlineChargeActive'],
  ['ORDER_EDIT_CHANNEL', 'cash.pending.errors.channelOrder'],
  ['ORDER_EDIT_PREPAID', 'cash.pending.errors.prepaidOrder'],
  ['ORDER_EDIT_ITEM_DELIVERED', 'cash.pending.errors.itemDelivered'],
]) {
  test(`P3 (close): ${code} has its own row phrase`, async (t) => {
    const { notice } = await refuse(t, 'close', apiError(409, { code, message: RAW }));
    assert.equal(notice(), key);
  });
}

test('notice ages: after a reload where the bill changed, the old refusal is no longer shown', async (t) => {
  const { ui, notice } = await refuse(t, 'close', apiError(409, { code: 'BILL_REFUND_IN_PROGRESS', message: RAW }));
  await sleep(30);
  assert.equal(notice(), 'cash.pending.errors.refundInProgress', 'the same bill keeps its refusal');
  await ui.externalReceipt(1000);
  await waitFor(() => ui.element.querySelector('.cash-pending-notice') === null, 'the stale refusal is still shown');
});

const counterBill = (id, overrides = {}) => fixture({ id, orderCode: id, ...overrides });

test('focus after a successful close lands on the next row main action', async (t) => {
  const ui = await setup(t, cancelledBill(), { others: [counterBill('bill-B', { totalCents: 2000 })] });
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  await waitFor(() => ui.element.querySelectorAll('.cash-pending-row').length === 1);
  const next = () => ui.element.querySelector('[data-bill-id="bill-B"] .cash-pending-settle');
  await waitFor(() => document.activeElement === next(), 'focus did not land on the next row');
});

test('focus after a successful close with no next row lands on the section title', async (t) => {
  const ui = await setup(t, cancelledBill(), { others: [counterBill('bill-B', { totalCents: 2000 })], othersFirst: true });
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  await waitFor(() => ui.element.querySelectorAll('.cash-pending-row').length === 1);
  const title = () => ui.element.querySelector('#cash-pending-title');
  await waitFor(() => document.activeElement === title(), 'focus did not land on the title');
  assert.ok(title().getAttribute('tabindex') === '-1');
});

test('a held Enter/Space (auto-repeat) never acts on a button; a fresh press does', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  await tap(ui.method());
  const press = (target, key, repeat) => {
    const event = new globalThis.window.KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const seen = {};
  await act(async () => {
    seen.held = press(ui.method(), 'Enter', true);
    seen.space = press(ui.method(), ' ', true);
    seen.fresh = press(ui.method(), 'Enter', false);
    seen.opener = press(ui.element.querySelector('.cash-pending-void'), 'Enter', true);
  });
  assert.ok(seen.held === true, 'a repeated Enter was not prevented');
  assert.ok(seen.space === true, 'a repeated Space was not prevented');
  assert.ok(seen.fresh === false, 'a fresh Enter was prevented');
  assert.ok(seen.opener === true, 'a repeated Enter on "close without collecting" was not prevented');
});

test('arming changes no chip label (nothing moves): the hint line says what the 2nd tap does', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  const labels = () => [...ui.element.querySelectorAll('.cash-pending-methods > div > button')].map((chip) => chip.textContent);
  const before = labels();
  const hint = () => ui.element.querySelector('.cash-pending-methods small');
  assert.ok(hint().getAttribute('data-armed') === null);
  await tap(ui.method());
  assert.deepEqual(labels(), before, 'arming changed a chip label');
  assert.ok(hint().getAttribute('data-armed') === 'true');
  assert.match(hint().textContent, /^cash\.pending\.armedHint cash\.paymentMethod\.cash \$100\.00$/);
});

test('the void confirmation is tied to the amount it showed: if the bill changes it closes and does not come back armed', async (t) => {
  const ui = await setup(t, cancelledBill());
  await tap(ui.element.querySelector('.cash-pending-void'));
  assert.match(ui.element.querySelector('.cash-pending-confirm p').textContent, /voidConfirm \$100\.00/);
  await ui.setTotal(9000);
  await waitFor(() => ui.element.querySelector('.cash-pending-confirm') === null, 'a changed bill kept the confirmation open');
  await ui.setTotal(10000);
  await sleep(30);
  assert.ok(ui.element.querySelector('.cash-pending-confirm') === null, 'the confirmation came back armed');
  assert.equal(ui.closes.length, 0);
});

test('an armed chip expires after 8 s: a tap after that only arms again', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  await tap(ui.method());
  const realNow = Date.now;
  Date.now = () => realNow() + 8100;
  try {
    await tap(ui.method());
    await sleep(30);
    assert.equal(ui.payments.length, 0, 'an expired arm confirmed money');
    assert.ok(armedChip(ui) === ui.method(), 'the late tap did not arm again');
  } finally {
    Date.now = realNow;
  }
});

test('confirm keeps the group mounted and busy until the reply (spinner on Confirm, both disabled)', async (t) => {
  const delay = deferred();
  const ui = await setup(t, cancelledBill(), { closeDelay: delay });
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  const group = ui.element.querySelector('.cash-pending-confirm');
  assert.ok(group !== null, 'the group unmounted before the reply');
  assert.ok(group.getAttribute('aria-busy') === 'true');
  assert.ok(ui.element.querySelector('.cash-pending-confirm-go .ndl-spin') !== null, 'no spinner on Confirm');
  assert.ok(ui.element.querySelector('.cash-pending-confirm-go').disabled === true);
  assert.ok(ui.element.querySelector('.cash-pending-confirm-back').disabled === true);
  await act(async () => delay.resolve());
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
  assert.equal(ui.closes.length, 1);
});

test('two bills: arming on A and acting on B disarms A, and B needs its own first tap', async (t) => {
  const ui = await setup(t, cancelledBill(), { others: [cancelledBill({ id: 'bill-B', orderCode: 'B202', totalCents: 3000 })] });
  const settle = (id) => ui.element.querySelector(`[data-bill-id="${id}"] .cash-pending-settle`);
  const chip = (id) => ui.element.querySelector(`[data-bill-id="${id}"] .cash-pending-methods button`);
  await click(settle('bill-A'));
  await waitFor(() => chip('bill-A'));
  await tap(chip('bill-A'));
  assert.ok(chip('bill-A').getAttribute('aria-pressed') === 'true');
  await click(settle('bill-B'));
  await waitFor(() => chip('bill-B'));
  assert.ok(ui.element.querySelector('[aria-pressed="true"]') === null, 'A stayed armed');
  await sleep(450);
  await tap(chip('bill-B'));
  await sleep(30);
  assert.equal(ui.payments.length, 0, 'one tap on B registered money');
  assert.ok(chip('bill-B').getAttribute('aria-pressed') === 'true', 'the tap on B did not arm B');
});

// A1: sair das pendentes nao prova "fechada sem receber" (ela tambem sai quando RECEBEU).
for (const [label, extra, expected] of [
  ['left by our close (cancelled, unpaid): affirmed', { closedAnyway: 'void' }, /^cash\.pending\.voidedSuccess$/],
  ['left by a PAYMENT (closed and paid): neutral, never "closed unpaid"', { closedAnyway: 'paid' }, /^cash\.pending\.voidedUncertain$/],
  ['left, but the bill cannot be re-read: neutral', { closedAnyway: 'void', rereadFails: true }, /^cash\.pending\.voidedUncertain$/],
]) {
  test(`A1: an ambiguous close (no reply) whose bill ${label}`, async (t) => {
    const ui = await setup(t, cancelledBill(), { closeError: apiError(0, null), ...extra });
    await tap(ui.element.querySelector('.cash-pending-void'));
    await sleep(450);
    await tap(ui.element.querySelector('.cash-pending-confirm-go'));
    await waitFor(() => ui.element.querySelector('.cash-message'));
    assert.match(ui.element.querySelector('.cash-message span').textContent, expected);
    assert.ok(ui.element.querySelector('.cash-pending-notice') === null);
  });
}

test('A2: a reply never steals focus from a field outside the panel; inside the panel it lands as planned', async (t) => {
  const delay = deferred();
  const ui = await setup(t, cancelledBill(), { closeDelay: delay, others: [counterBill('bill-B', { totalCents: 2000 })] });
  const outside = document.createElement('input');
  document.body.appendChild(outside);
  t.after(() => outside.remove());
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  // Enquanto a resposta vem, a pessoa vai digitar um valor em outro lugar.
  outside.focus();
  assert.ok(document.activeElement === outside);
  await act(async () => delay.resolve());
  await waitFor(() => ui.element.querySelectorAll('.cash-pending-row').length === 1);
  await sleep(50);
  assert.ok(document.activeElement === outside, 'the reply stole focus from the field outside');
});

test('A2: with focus still inside the panel, the reply moves it to the planned target', async (t) => {
  const delay = deferred();
  const ui = await setup(t, cancelledBill(), { closeDelay: delay, others: [counterBill('bill-B', { totalCents: 2000 })] });
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-back'));
  // Reabre e confirma com o foco DENTRO da secao (no Voltar).
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  ui.element.querySelector('.cash-pending-confirm-back').focus();
  await act(async () => delay.resolve());
  const next = () => ui.element.querySelector('[data-bill-id="bill-B"] .cash-pending-settle');
  await waitFor(() => document.activeElement === next(), 'focus inside the panel did not move to the next row');
});

test('A3: when the LAST bill leaves, focus goes to the Cash message (not the body)', async (t) => {
  const ui = await setup(t, cancelledBill());
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  await waitFor(() => ui.element.querySelector('.cash-pending') === null);
  const message = () => ui.element.querySelector('.cash-message');
  await waitFor(() => message() !== null && document.activeElement === message(), 'focus fell on the body');
  assert.ok(message().getAttribute('tabindex') === '-1');
});

test('A4: only the armed instruction is live; the static hint is not announced again on disarm', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  const live = () => ui.element.querySelector('.cash-pending-methods [aria-live]');
  assert.ok(ui.element.querySelectorAll('.cash-pending-methods [aria-live]').length === 1);
  assert.ok(ui.element.querySelector('.cash-pending-methods small').getAttribute('aria-live') === null, 'the static hint is live');
  assert.equal(live().textContent, '');
  await tap(ui.method());
  assert.match(live().textContent, /^cash\.pending\.armedHint cash\.paymentMethod\.cash \$100\.00$/);
  await act(async () => {
    ui.method().dispatchEvent(new globalThis.window.FocusEvent('focusout', { bubbles: true }));
  });
  await flush();
  assert.equal(live().textContent, '', 'disarming re-announced text');
});

test('texts: same keys in both languages; every row phrase, hint, confirmation and armed instruction fits two lines', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const pending = (source) => source.slice(source.indexOf('    pending: {'), source.indexOf('\n    wallet: {'));
  const block = (source, name) => new RegExp(`\\n {6}${name}: \\{\\n([\\s\\S]*?)\\n {6}\\},`).exec(pending(source))?.[1] ?? '';
  const phrases = (text) => Object.fromEntries([...text.matchAll(/^ {8}(\w+): "([^"]*)",$/gm)].map((m) => [m[1], m[2]]));
  const top = (source, key) => new RegExp(`\\n {6}${key}: "([^"]*)",`).exec(pending(source))?.[1] ?? '';
  const longestMethod = (source) => [...source.matchAll(/^ {6}(?:cash|creditMachine|debitMachine|pixExternal): "([^"]*)",$/gm)]
    .map((m) => m[1]).sort((a, b) => b.length - a.length)[0];
  const fill = (text, method) => text.replace('{{amount}}', 'R$ 1.234,56').replace('{{method}}', method);
  const sides = {};
  for (const lang of ['pt-BR', 'en-US']) {
    const source = read(`../i18n/locales/parts/${lang}.cash.ts`);
    const errors = phrases(block(source, 'errors'));
    const payment = phrases(block(source, 'paymentErrors'));
    sides[lang] = { errors: Object.keys(errors).sort(), payment: Object.keys(payment).sort() };
    const method = longestMethod(source);
    assert.ok(method && method.length > 5, `${lang}: no method label`);
    const texts = [...Object.values(errors), ...Object.values(payment), top(source, 'cancelledHint'),
      fill(top(source, 'voidConfirm'), method), fill(top(source, 'armedHint'), method)];
    for (const text of texts) {
      assert.ok(text.length > 10, `${lang}: missing text`);
      assert.ok(text.length <= 80, `${lang}: longer than two lines: ${text}`);
    }
  }
  assert.deepEqual(sides['en-US'], sides['pt-BR']);
  const { paymentErrorMessageName, classifiedPaymentErrorCodes } = await import('./payment-error-code.js');
  for (const code of classifiedPaymentErrorCodes()) {
    const name = paymentErrorMessageName({ payload: { code } });
    assert.ok(sides['pt-BR'].payment.includes(name), `no row phrase for ${code} (${name})`);
  }
});

test('CSS: V2 tokens only, no !important, 44 px targets, every row text >= 12 px, a narrow LIST stacks the actions', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../components/cash/pending-bills-v2.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.doesNotMatch(css.replace(/var\(--ros-[a-z0-9-]+\)/g, ''), /var\(--/, 'only V2 tokens');
  assert.doesNotMatch(css, /!important/);
  assert.doesNotMatch(css, /font-size:\s*[\d.]+px/);
  assert.match(css, /\.cash-pending \.cash-pending-actions button,\n\.cash-pending \.cash-pending-methods button \{\n {2}min-height: 44px;/);
  assert.match(css, /\.cash-pending \.cash-pending-confirm button \{[^}]*min-height: 44px;/);
  assert.match(css, /\.cash-pending \.cash-pending-methods small \{[^}]*min-height: calc\(2 \* 1\.4em\);[^}]*font-size: var\(--ros-text-xs\);/);
  // B1: o "falta" (10 px no legado) e a linha "Total · ja pago" (11 px) sobem para 12 px.
  assert.match(css, /\.cash-pending \.cash-pending-info span,\n\.cash-pending \.cash-pending-remaining em \{\n {2}font-size: var\(--ros-text-xs\);/);
  // B2: o Caixa nao existe abaixo de 768 px de janela; quem decide e a largura da LISTA (container),
  // e o corte fica acima da soma informacao + falta + tres botoes (~867 px).
  assert.doesNotMatch(css, /@media \([a-z-]*width/, 'a window-width media query is dead code on this screen');
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/calc\([^)]*\)/g, '');
  assert.doesNotMatch(rules, /\*/, 'no universal selector');
  assert.match(css, /\.cash-pending \.cash-pending-list \{\n {2}container: cashpending \/ inline-size;/);
  const stack = /@container cashpending \(max-width: ([\d.]+)px\) \{([\s\S]*?)\n\}/.exec(css);
  assert.ok(stack && Number(stack[1]) >= 867, 'the stacking cut must sit above the measured sum');
  assert.match(stack[2], /\.cash-pending \.cash-pending-row \{\n {4}grid-template-columns: minmax\(0, 1fr\) auto;/);
  assert.match(stack[2], /\.cash-pending \.cash-pending-actions \{\n {4}grid-column: 1 \/ -1;\n {4}flex-wrap: wrap;/);
  assert.match(css, /\.cash-pending \.cash-pending-confirm button:focus-visible \{\n {2}outline: none;\n {2}box-shadow: var\(--ros-focus-ring\);/);
  assert.match(readFileSync(new URL('../design-system/v2/tokens.css', import.meta.url), 'utf8'), /--ros-text-xs: 0\.75rem;/);
});

/* ---- 5a rodada: E1 (duplo clique no "Fechar sem receber"), E2 (recusa que some), E3 (resposta perdida) ---- */

test('E1: with the confirmation open, a mousedown on the opener keeps focus on Back, the click is ignored, and Esc from the body undoes', async (t) => {
  const ui = await setup(t, cancelledBill());
  const opener = () => ui.element.querySelector('.cash-pending-void');
  const back = () => ui.element.querySelector('.cash-pending-confirm-back');
  await tap(opener());
  await waitFor(() => document.activeElement === back(), 'focus did not go to Back');
  let prevented = null;
  await act(async () => {
    const down = new globalThis.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 2 });
    opener().dispatchEvent(down);
    prevented = down.defaultPrevented;
  });
  assert.ok(prevented === true, 'the mousedown on the opener was not prevented (focus would leave)');
  assert.ok(document.activeElement === back(), 'focus left Back');
  await tap(opener(), 2);
  assert.ok(ui.element.querySelector('.cash-pending-confirm') !== null, 'the click on the opener changed the confirmation');
  // O foco foi parar no main (ou no body): o Esc continua desfazendo.
  document.activeElement?.blur();
  await act(async () => {
    document.body.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  await flush();
  assert.ok(ui.element.querySelector('.cash-pending-confirm') === null, 'Esc from the body did not undo');
  await waitFor(() => document.activeElement === opener(), 'focus did not return to the opener');
  assert.equal(ui.closes.length, 0);
});

test('E1: Esc does not undo the confirmation while a modal dialog is on top', async (t) => {
  const ui = await setup(t, cancelledBill());
  await tap(ui.element.querySelector('.cash-pending-void'));
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  document.body.appendChild(dialog);
  t.after(() => dialog.remove());
  await act(async () => {
    dialog.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  await flush();
  assert.ok(ui.element.querySelector('.cash-pending-confirm') !== null, 'Esc of the dialog undid the confirmation');
});

for (const side of ['receive', 'close']) {
  test(`E2 (${side}): a refusal whose bill left the list after the reload goes to the Cash message`, async (t) => {
    const error = apiError(400, { code: 'BILL_CANCELLED', message: RAW });
    const ui = await setup(t, cancelledBill(), { ...(side === 'close' ? { closeError: error } : { paymentError: error }), goneOnRefusal: true });
    if (side === 'close') {
      await tap(ui.element.querySelector('.cash-pending-void'));
      await sleep(450);
      await tap(ui.element.querySelector('.cash-pending-confirm-go'));
    } else {
      await ui.expand();
      await tap(ui.method());
      await sleep(450);
      await tap(ui.method());
    }
    await waitFor(() => ui.element.querySelector('.cash-message'), 'the refusal vanished with the row');
    assert.equal(ui.element.querySelector('.cash-message span').textContent, 'operatorErrors.codes.BILL_CANCELLED ');
    assert.ok(ui.element.querySelector('.cash-pending') === null);
  });
}

test('E3: a reply cut in the middle of the body (malformed) is ambiguous too: the re-read decides', async (t) => {
  const cut = new apiErrors.ApiError(RAW, 200, null, 'malformed');
  const ui = await setup(t, cancelledBill(), { closeError: cut, closedAnyway: 'void' });
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  await waitFor(() => ui.element.querySelector('.cash-message'));
  assert.equal(ui.element.querySelector('.cash-message span').textContent, 'cash.pending.voidedSuccess');
});

test('E3: a money message about a pending bill stays until dismissed (it does not vanish after 6 s)', async (t) => {
  const ui = await setup(t, cancelledBill(), { closeError: apiError(0, null), closedAnyway: 'void' });
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  await waitFor(() => ui.element.querySelector('.cash-message'));
  await sleep(6400);
  assert.ok(ui.element.querySelector('.cash-message') !== null, 'the money message vanished on its own');
  await click(ui.element.querySelector('.cash-message button'));
  assert.ok(ui.element.querySelector('.cash-message') === null, 'the message could not be dismissed');
});

/* ---- F1: o Esc do documento nao atende o Esc dos outros; F2: so o que nao pode passar batido fica fixo ---- */

test('F1: Esc inside an open popover (role=dialog, no aria-modal) neither closes the confirmation nor moves focus', async (t) => {
  const ui = await setup(t, cancelledBill());
  await tap(ui.element.querySelector('.cash-pending-void'));
  const bell = document.createElement('div');
  bell.setAttribute('role', 'dialog');
  const button = document.createElement('button');
  bell.appendChild(button);
  document.body.appendChild(bell);
  t.after(() => bell.remove());
  button.focus();
  assert.ok(document.activeElement === button);
  await act(async () => {
    button.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  await flush();
  await sleep(30);
  assert.ok(ui.element.querySelector('.cash-pending-confirm') !== null, 'the popover Esc closed the confirmation');
  assert.ok(document.activeElement === button, 'focus was pulled out of the popover');
});

test('F1: Esc typed in a field elsewhere in the Cash screen does not close the confirmation', async (t) => {
  const ui = await setup(t, cancelledBill());
  await tap(ui.element.querySelector('.cash-pending-void'));
  const field = document.createElement('input');
  document.body.appendChild(field);
  t.after(() => field.remove());
  field.focus();
  await act(async () => {
    field.dispatchEvent(new globalThis.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  await flush();
  await sleep(30);
  assert.ok(ui.element.querySelector('.cash-pending-confirm') !== null, 'the field Esc closed the confirmation');
  assert.ok(document.activeElement === field, 'focus left the field');
});

test('F2: a common success (closed without collecting) vanishes on its own like before', async (t) => {
  const ui = await setup(t, cancelledBill());
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  await waitFor(() => ui.element.querySelector('.cash-message'));
  assert.equal(ui.element.querySelector('.cash-message span').textContent, 'cash.pending.voidedSuccess');
  await sleep(6400);
  assert.ok(ui.element.querySelector('.cash-message') === null, 'a common success stayed fixed');
});

test('F2: a refusal that moved to the Cash message (the row left) stays until dismissed', async (t) => {
  const ui = await setup(t, cancelledBill(), { closeError: apiError(400, { code: 'BILL_CANCELLED', message: RAW }), goneOnRefusal: true });
  await tap(ui.element.querySelector('.cash-pending-void'));
  await sleep(450);
  await tap(ui.element.querySelector('.cash-pending-confirm-go'));
  await waitFor(() => ui.element.querySelector('.cash-message'));
  await sleep(6400);
  assert.ok(ui.element.querySelector('.cash-message') !== null, 'the refusal vanished on its own');
});

/* ---- G1: a janela compara HORA DE EVENTO com HORA DE EVENTO, nunca a hora do handler ---- */

/** Um toque cujo `timeStamp` e o dado (o jsdom da epoca; a CPU lenta e simulada adiantando o Date.now). */
async function tapAt(element, stamp, detail = 1) {
  assert.ok(element, 'tap target exists');
  const { window } = globalThis;
  const make = (type) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, detail });
    Object.defineProperty(event, 'timeStamp', { value: stamp });
    return event;
  };
  await act(async () => {
    element.dispatchEvent(make('mousedown'));
    element.dispatchEvent(make('mouseup'));
    if (!element.disabled) element.dispatchEvent(make('click'));
  });
  await flush();
}

/** Simula a maquina lenta: o handler do 2o toque roda `ms` depois (o relogio de parede anda). */
function slowMachine(t, ms) {
  const realNow = Date.now;
  Date.now = () => realNow() + ms;
  t.after(() => { Date.now = realNow; });
}

test('G1 (chip): a 2nd tap 100 ms after arming, HANDLED 1 s later, does not register; 500 ms after arming does', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  await tapAt(ui.method(), 1000);
  assert.ok(armedChip(ui) === ui.method());
  slowMachine(t, 1000);
  await tapAt(ui.method(), 1100);
  await sleep(30);
  assert.equal(ui.payments.length, 0, 'a tap 100 ms after arming registered money because the handler ran late');
  await tapAt(ui.method(), 1500);
  await waitFor(() => ui.payments.length === 1, 'a tap 500 ms after arming did not register');
});

test('G1 (chip): an event OLDER than the arming one (a queued 2nd tap) is swallowed', async (t) => {
  const ui = await setup(t, cancelledBill());
  await ui.expand();
  await tapAt(ui.method(), 5000);
  slowMachine(t, 2000);
  await tapAt(ui.method(), 4900);
  await sleep(30);
  assert.equal(ui.payments.length, 0, 'a queued older event confirmed money');
});

test('G1 (close without collecting): Confirm 100 ms after opening, HANDLED 1 s later, does not void; 500 ms after does', async (t) => {
  const ui = await setup(t, cancelledBill());
  await tapAt(ui.element.querySelector('.cash-pending-void'), 1000);
  assert.ok(ui.element.querySelector('.cash-pending-confirm') !== null);
  slowMachine(t, 1000);
  await tapAt(ui.element.querySelector('.cash-pending-confirm-go'), 1100);
  await sleep(30);
  assert.equal(ui.closes.length, 0, 'Confirm 100 ms after opening voided the bill because the handler ran late');
  await tapAt(ui.element.querySelector('.cash-pending-confirm-go'), 1500);
  await waitFor(() => ui.closes.length === 1, 'Confirm 500 ms after opening did not void');
});

/* ---- G2: carimbo anomalo so no gesto que confirma recai na hora do handler (parede) ---- */

for (const side of ['chip', 'close']) {
  test(`G2 (${side}): a confirming stamp on the epoch ruler, with the wall clock only 100 ms after arming, does nothing`, async (t) => {
    const ui = await setup(t, cancelledBill());
    const opener = () => (side === 'chip' ? ui.method() : ui.element.querySelector('.cash-pending-void'));
    const confirm = () => (side === 'chip' ? ui.method() : ui.element.querySelector('.cash-pending-confirm-go'));
    if (side === 'chip') await ui.expand();
    await tapAt(opener(), 1000);
    slowMachine(t, 100);
    await tapAt(confirm(), Date.now());
    await sleep(30);
    assert.equal(side === 'chip' ? ui.payments.length : ui.closes.length, 0, 'an epoch-ruler stamp confirmed at once');
  });

  test(`G2 (${side}): the normal case (stamp +500 ms and wall clock +500 ms) confirms once`, async (t) => {
    const ui = await setup(t, cancelledBill());
    const opener = () => (side === 'chip' ? ui.method() : ui.element.querySelector('.cash-pending-void'));
    const confirm = () => (side === 'chip' ? ui.method() : ui.element.querySelector('.cash-pending-confirm-go'));
    if (side === 'chip') await ui.expand();
    await tapAt(opener(), 1000);
    slowMachine(t, 500);
    await tapAt(confirm(), 1500);
    await waitFor(() => (side === 'chip' ? ui.payments.length : ui.closes.length) === 1, 'the normal case did not confirm');
  });
}
