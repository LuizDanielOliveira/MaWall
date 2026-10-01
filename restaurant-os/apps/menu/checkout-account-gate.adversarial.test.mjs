import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import { ShopError, SHOP_REFUSED } from './src/api.ts';

const ts = createRequire(import.meta.url)('typescript');
const source = readFileSync(new URL('./src/App.tsx', import.meta.url), 'utf8');
function executable(start, end, name) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return ts.transpileModule(source.slice(a, b) + `\nmodule.exports=${name};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
}
const submitCode = executable('// [freeze:submit:start]', '// [freeze:submit:end]', 'submit');
test('new account gate refuses a new anonymous command while replay preserves the old frozen command', async () => {
  for (const stored of [null, { id: 'original-key', snapshot: 'original-bytes' }]) {
    let reads = 0; const dispatched = [], module = { exports: null };
    const context = createContext({ module, slug: 'design', useCallback: value => value, ShopError, SHOP_REFUSED,
      cart: null, fulfillment: 'PICKUP', quote: null, couponCode: '', addressForm: null, goTo: () => {},
      accountLoading: false, accountRestoreIssue: null, accountRef: { current: null },
      withOrderSubmissionLock: async (_slug, action) => action(), readOrderTransaction: () => stored,
      transactionRef: { current: null }, setTransaction: () => {}, setTransactionState: () => {}, tableSnapshotOf: () => null,
      sendFrozen: async command => dispatched.push(command),
      api: { store: async () => { reads++; return { requireCustomerAccountBeforePayment: true }; }, menu: async () => { reads++; return { categories: [] }; }, status: async () => { reads++; return {}; } },
      observeAvailability: () => ({ state: 'open' }), performance: { now: () => 0 },
      setStore: () => {}, setCategories: () => {}, setAvailability: () => {},
    });
    runInContext(submitCode, context);
    if (stored) {
      await module.exports({}); assert.deepEqual(dispatched, [stored]); assert.equal(reads, 0);
    } else {
      await assert.rejects(module.exports({}), error => error instanceof ShopError && error.code === 'CUSTOMER_SESSION_REQUIRED');
      assert.equal(reads, 3); assert.equal(dispatched.length, 0);
    }
  }
});

test('delivery re-quote after authentication remains possible when coupons are disabled', async () => {
  const code = executable('  const applyCoupon = useCallback(', '  // A mesma autoridade de cupom', 'applyCoupon');
  const account = { token: 'verified-proof', customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2' };
  const quote = { quoteToken: 'account-bound-quote' }, requests = [], adopted = [], module = { exports: null };
  const marker = { current: null };
  const context = createContext({ module, useCallback: value => value, slug: 'design', tableSelected: false,
    store: { capabilities: { coupon: false, addressMap: false } }, fulfillment: 'DELIVERY',
    addressForm: { postalCode: '18070230', number: '111', complement: '', reference: '' }, cart: { subtotalCents: 2200 }, quoteItems: [{ productId: 'dish', quantity: 2 }],
    couponAttempt: { current: 0 }, couponContextRef: { current: 'authenticated-context' }, accountRef: { current: account }, accountAddressQuote: marker,
    quoteMemory: { quote: async (fetcher, request) => fetcher(request) },
    apiCustomer: { quote: async (_slug, proof, request) => { requests.push({ proof, request }); return quote; } },
    api: { quote: () => { throw new Error('must use verified context'); } }, setQuote: value => adopted.push(value), setCouponCode: () => {},
  });
  runInContext(code, context);
  assert.equal(await module.exports(''), true);
  assert.equal(requests.length, 1); assert.equal(requests[0].proof, account);
  assert.equal(requests[0].request.fulfillment, 'DELIVERY'); assert.equal(requests[0].request.couponCode, undefined);
  assert.deepEqual(adopted, [quote]); assert.equal(marker.current.token, quote.quoteToken);
  assert.equal(marker.current.context, account.customerContextRef);
});
