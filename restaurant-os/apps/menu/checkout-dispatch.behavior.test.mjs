import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import { ShopError, SHOP_REFUSED } from './src/api.ts';
import { hasServerVerdict } from './src/state/checkout-failure.ts';
import { createOrderTransaction, markAttempt, markConfirmed, markUnknown, markRejected } from './src/state/public-order-transaction.ts';
import { prepareTableOrder, tableSnapshotOf, tableFailureDisposition, tableBodyInFlight } from './src/state/table-order.ts';
import { sealCaptchaIntoBody } from './src/state/turnstile.ts';
import { customerContextOf } from './src/state/customer-context.ts';

// Execute the production coordinator itself. Only I/O and the widget boundary are doubles.
const require = createRequire(import.meta.url);
const ts = require('typescript');
const app = readFileSync(new URL('./src/App.tsx', import.meta.url), 'utf8');
const start = app.indexOf('// [freeze:sendFrozen:start]');
const end = app.indexOf('// [freeze:sendFrozen:end]', start);
assert.ok(start >= 0 && end > start);
const compiled = ts.transpileModule(app.slice(app.indexOf('\n', start) + 1, end) + '\nmodule.exports = sendFrozen;', {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const ref = 'table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:e60621b1-75c1-4e4a-947f-ddf7e96b9729';
const id = '927d0d79-664d-4af2-b730-21c716f7246e';
const proof = { token: 'a'.repeat(43), contextRef: ref };
const result = { trackingToken: 't'.repeat(43), status: 'PENDING_REVIEW', totalCents: 3200 };
const descriptor = { provider: 'turnstile', siteKey: 'test-public-key' };
class CaptchaCancelled extends Error {}

async function transaction(mode, attempted = false) {
  const draft = { customerName: 'Pessoa Fixture', customerPhone: '11987654321', paymentIntent: 'CASH_ON_DELIVERY', elapsedMs: 4000,
    items: [{ productId: 'a1a31731-d86c-4e10-bc87-b82b378ed150', quantity: 1 }] };
  const tx = mode === 'TABLE' ? await prepareTableOrder(draft, ref, id)
    : await createOrderTransaction(clientRequestId => ({ clientRequestId, fulfillment: 'PICKUP', ...draft }), { id });
  return attempted ? markUnknown(markAttempt(tx)) : tx;
}

function harness(tx, options = {}) {
  const events = [], writes = [], commands = [], states = [], descriptors = [];
  const current = { current: tx };
  const accountRef = { current: options.account ?? null }; const accounts = [];
  const place = async (mode, ...args) => {
    events.push('dispatch'); commands.push({ mode, args });
    assert.equal(writes.at(-1)?.outcome.attempts, tx.outcome.attempts + commands.length, 'each attempt must be durable before dispatch');
    if (options.dispatch) return options.dispatch();
    if (options.dispatchError) throw options.dispatchError;
    return options.result ?? result;
  };
  const module = { exports: null };
  const context = createContext({ module, slug: 'fixture-shop', useCallback: fn => fn,
    tableSnapshotOf, markAttempt, markConfirmed, markUnknown, markRejected, ShopError, SHOP_REFUSED, CaptchaCancelled,
    hasServerVerdict, tableFailureDisposition,
    customerContextOf, accountRef, expireAccount: () => accounts.push(null),
    apiCustomer: { placeSnapshot: (...args) => place('ACCOUNT', ...args) },
    requestCaptcha: async value => {
      events.push('captcha'); descriptors.push(value);
      return options.request ? options.request(value) : value ? 'fresh-proof' : null;
    },
    api: { store: async () => { events.push('store'); return { captcha: options.currentDescriptor ?? descriptor }; }, placeOrderSnapshot: (...args) => place('PICKUP', ...args) },
    require: name => { assert.equal(name, './api-order-context'); return { apiOrderContext: { placeTableSnapshot: (...args) => place('TABLE', ...args) } }; },
    ta: { table: { proofRequired: 'required' } }, t: { errors: { storageRequired: 'storage', notPlaced: 'not placed' } }, tcap: { cancelled: 'cancelled' },
    writeOrderTransaction: (slug, value) => { assert.equal(slug, 'fixture-shop'); events.push('persist'); if (options.storageFailure) return false; writes.push(value); return true; },
    transactionRef: current, setTransaction: value => { current.current = value; }, setTransactionState: value => states.push(value),
    completePlacement: async () => { events.push('complete'); if (options.presentationError) throw options.presentationError; },
  });
  runInContext(compiled, context);
  return { send: module.exports, events, writes, commands, states, descriptors, current, accountRef, accounts };
}

test('a late 401 for an older authenticated attempt cannot clear a newer verified session', async () => {
  const identity = 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2';
  const tx = await createOrderTransaction(clientRequestId => ({ clientRequestId, fulfillment: 'PICKUP', orderProtocol: 'v5', customerContextRef: identity }), { id });
  let reject; const response = new Promise((_resolve, no) => { reject = no; });
  const h = harness(tx, { account: { customerContextRef: identity, token: 'older-verified-proof' }, dispatch: () => response });
  const sending = h.send(tx, null, undefined, null); await new Promise(resolve => setImmediate(resolve));
  h.accountRef.current = { customerContextRef: identity, token: 'newer-verified-proof' };
  reject(new ShopError(401, 'expired'));
  await assert.rejects(sending); assert.equal(h.accounts.length, 0); assert.equal(h.commands.length, 1);
});

test('changing identity during CAPTCHA cannot dispatch or clear the newly signed-in account', async () => {
  const identity = 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2';
  const tx = await createOrderTransaction(clientRequestId => ({ clientRequestId, fulfillment: 'PICKUP', orderProtocol: 'v5', customerContextRef: identity }), { id });
  let accept; const captcha = new Promise(resolve => { accept = resolve; });
  const h = harness(tx, { account: { customerContextRef: identity, token: 'older-verified-proof' }, request: () => captcha });
  const sending = h.send(tx, null, undefined, descriptor); await new Promise(resolve => setImmediate(resolve));
  h.accountRef.current = { customerContextRef: 'account:v1:11111111-1111-4111-8111-111111111111', token: 'new-identity-proof' };
  accept('captcha-proof'); await assert.rejects(sending); assert.equal(h.accounts.length, 0); assert.equal(h.commands.length, 0); assert.equal(h.writes.length, 0);
});

test('production submit blocks unresolved account restoration before any new order command', async () => {
  const a = app.indexOf('// [freeze:submit:start]'), b = app.indexOf('// [freeze:submit:end]', a);
  const source = ts.transpileModule(app.slice(app.indexOf('\n', a) + 1, b) + '\nmodule.exports=submit;', { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  for (const state of [{ accountLoading: true, accountRestoreIssue: null }, { accountLoading: false, accountRestoreIssue: 'unavailable' }, { accountLoading: false, accountRestoreIssue: 'expired' }]) {
    let commands = 0; const module = { exports: null };
    runInContext(source, createContext({ module, slug: 'design', useCallback: fn => fn, ShopError, SHOP_REFUSED,
      cart: null, fulfillment: 'PICKUP', quote: null, couponCode: '', addressForm: null, sendFrozen: () => {}, goTo: () => {},
      withOrderSubmissionLock: () => { commands++; }, accountRef: { current: null }, ...state }));
    await assert.rejects(module.exports({}), /Confirme sua conta/); assert.equal(commands, 0);
  }
});

for (const mode of ['PICKUP', 'TABLE']) {
  const tableProof = mode === 'TABLE' ? proof : undefined;
  test(`${mode}: proof precedes durable attempt, remains transient and preserves original UUID/body`, async () => {
    const tx = await transaction(mode);
    let accept;
    const gate = new Promise(resolve => { accept = resolve; });
    const h = harness(tx, { request: () => gate });
    const sending = h.send(tx, null, tableProof, descriptor);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.events, ['captcha']); assert.equal(h.commands.length, 0); assert.equal(h.writes.length, 0);
    accept('fresh-proof'); await sending;
    assert.deepEqual(h.events, ['captcha', 'persist', 'dispatch', 'persist', 'complete']);
    assert.equal(h.commands.length, 1); assert.equal(h.commands[0].mode, mode);
    const args = h.commands[0].args;
    if (mode === 'TABLE') {
      assert.equal(args[1].snapshot, tx.snapshot); assert.equal(args[1].key, id); assert.equal(args[3], 'fresh-proof');
      const wire = JSON.parse(sealCaptchaIntoBody(tableBodyInFlight(args[1], args[2].token, args[2].contextRef), args[3]));
      assert.equal(wire.captchaToken, 'fresh-proof'); assert.equal(wire.tableToken, proof.token); assert.equal(wire.clientRequestId, id);
    } else { assert.equal(args[1], tx.snapshot); assert.equal(args[2], id); assert.equal(args[3], null); assert.equal(args[4], 'fresh-proof'); }
    assert.equal(h.writes[0].snapshot, tx.snapshot);
    assert.doesNotMatch(JSON.stringify(h.writes), /fresh-proof|captchaToken|tableToken/);
    assert.equal(h.current.current.outcome.state, 'confirmed');
  });

  test(`${mode}: cancellation before first dispatch never sends or creates a attempted command`, async () => {
    const tx = await transaction(mode); const h = harness(tx, { request: () => Promise.reject(new CaptchaCancelled()) });
    await assert.rejects(h.send(tx, null, tableProof, descriptor), error => error instanceof ShopError && error.status === SHOP_REFUSED);
    assert.equal(h.commands.length, 0); assert.equal(h.writes.length, 1);
    assert.equal(h.current.current.outcome.state, 'rejected'); assert.equal(tx.outcome.attempts, 0); assert.equal(h.states.at(-1), 'idle');
    assert.equal(h.writes.some(value => value.outcome.attempts > 0), false);
  });

  test(`${mode}: cancellation of a recovery keeps the original unknown command and its UUID`, async () => {
    const tx = await transaction(mode, true); const h = harness(tx, { request: () => Promise.reject(new CaptchaCancelled()) });
    await assert.rejects(h.send(tx, null, tableProof));
    assert.deepEqual(h.events, ['store', 'captcha']); assert.equal(h.commands.length, 0); assert.equal(h.writes.length, 0);
    assert.equal(h.current.current, tx); assert.equal(h.states.at(-1), 'unknown');
  });

  test(`${mode}: a lost response retries the same canonical command with a new single-use proof`, async () => {
    const tx = await transaction(mode);
    let proofs = 0;
    const options = { request: async () => `proof-${++proofs}`, dispatchError: new ShopError(0, 'response lost', null, 'timeout') };
    const h = harness(tx, options);
    await assert.rejects(h.send(tx, null, tableProof, descriptor));
    assert.equal(h.current.current.outcome.state, 'unknown');
    options.dispatchError = null;
    await h.send(h.current.current, null, tableProof);
    assert.equal(h.commands.length, 2);
    const [first, second] = h.commands.map(command => command.args);
    assert.equal(mode === 'TABLE' ? first[1].snapshot : first[1], tx.snapshot);
    assert.equal(mode === 'TABLE' ? second[1].snapshot : second[1], tx.snapshot);
    assert.equal(mode === 'TABLE' ? first[1].key : first[2], id);
    assert.equal(mode === 'TABLE' ? second[1].key : second[2], id);
    assert.equal(first[mode === 'TABLE' ? 3 : 4], 'proof-1');
    assert.equal(second[mode === 'TABLE' ? 3 : 4], 'proof-2');
    assert.deepEqual(h.descriptors, [descriptor, descriptor]);
    assert.equal(h.current.current.outcome.state, 'confirmed');
    assert.doesNotMatch(JSON.stringify(h.writes), /proof-1|proof-2|captchaToken|tableToken/);
  });

  for (const status of [400, 403, 409, 429, 503]) test(`${mode}: prior unknown survives admission refusal ${status} without another UUID`, async () => {
    const tx = await transaction(mode, true); const denied = new ShopError(status, 'admission refused', null, 'validation', 'PUBLIC_ORDER_CAPTCHA_REQUIRED');
    const h = harness(tx, { dispatchError: denied });
    await assert.rejects(h.send(tx, null, tableProof), error => error === denied);
    assert.equal(h.commands.length, 1); assert.equal(h.current.current.id, id); assert.equal(h.current.current.snapshot, tx.snapshot);
    assert.equal(h.current.current.outcome.state, 'unknown'); assert.equal(h.current.current.outcome.attempts, tx.outcome.attempts + 1);
    assert.equal(h.writes.some(value => value.outcome.state === 'rejected'), false);
  });

  test(`${mode}: opaque zero response cannot erase an earlier unknown command`, async () => {
    const tx = await transaction(mode, true); const h = harness(tx, { result: { ...result, totalCents: 0 } });
    await assert.rejects(h.send(tx, null, tableProof, null));
    assert.equal(h.current.current.outcome.state, 'unknown'); assert.equal(h.current.current.id, id);
  });

  test(`${mode}: confirmed response survives presentation failure`, async () => {
    const tx = await transaction(mode); const failure = new Error('presentation failure'); const h = harness(tx, { presentationError: failure });
    await assert.rejects(h.send(tx, null, tableProof, null), error => error === failure);
    assert.equal(h.commands.length, 1); assert.equal(h.current.current.outcome.state, 'confirmed');
    assert.equal(h.current.current.outcome.result.trackingToken, result.trackingToken);
    assert.equal(h.writes.some(value => ['unknown', 'rejected'].includes(value.outcome.state)), false);
  });

  test(`${mode}: failed durable write sends no command even after a valid proof`, async () => {
    const tx = await transaction(mode); const h = harness(tx, { storageFailure: true });
    await assert.rejects(h.send(tx, null, tableProof, descriptor)); assert.equal(h.commands.length, 0); assert.equal(h.current.current, tx);
  });
}
