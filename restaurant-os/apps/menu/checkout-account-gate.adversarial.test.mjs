import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createContext, runInContext } from 'node:vm';
import { ShopError, SHOP_REFUSED } from './src/api.ts';
import { couponSelectionState, normalizeCouponCode, rememberAskedCoupon, requestedCouponApplied } from './src/state/coupon.ts';

const ts = createRequire(import.meta.url)('typescript');
const source = readFileSync(new URL('./src/App.tsx', import.meta.url), 'utf8');
function executable(start, end, name) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return ts.transpileModule(source.slice(a, b) + `\nmodule.exports=${name};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
}
const submitCode = executable('// [freeze:submit:start]', '// [freeze:submit:end]', 'submit');
/*
 * O que o trecho recortado de `applyCoupon`/`removeCoupon` le do resto do App:
 * as regras REAIS do cupom (nao copias) e o contador de cotacoes no ar, que
 * aqui so devolve a promessa.
 */
const couponHelpers = {
  normalizeCouponCode, requestedCouponApplied, couponSelectionState, rememberAskedCoupon,
  trackQuote: (work) => work, submissionLockedRef: { current: false }, couponCode: '', quote: null,
  setCouponCheckFailed: () => {},
};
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
  const quote = { quoteToken: 'account-bound-quote' }, requests = [], adopted = [], selected = [], module = { exports: null };
  const marker = { current: null };
  const context = createContext({ module, useCallback: value => value, slug: 'design', tableSelected: false,
    store: { capabilities: { coupon: false, addressMap: false } }, fulfillment: 'DELIVERY',
    addressForm: { postalCode: '18070230', number: '111', complement: '', reference: '' }, cart: { subtotalCents: 2200 }, quoteItems: [{ productId: 'dish', quantity: 2 }],
    couponAttempt: { current: 0 }, couponContextRef: { current: 'authenticated-context' }, accountRef: { current: account }, accountAddressQuote: marker,
    quoteMemory: { quote: async (fetcher, request) => fetcher(request) },
    apiCustomer: { quote: async (_slug, proof, request) => { requests.push({ proof, request }); return quote; } },
    api: { quote: () => { throw new Error('must use verified context'); } }, setQuote: value => adopted.push(value), setCouponCode: value => selected.push(value),
    ...couponHelpers,
  });
  runInContext(code, context);
  assert.equal(await module.exports(''), true);
  assert.equal(requests.length, 1); assert.equal(requests[0].proof, account);
  assert.equal(requests[0].request.fulfillment, 'DELIVERY'); assert.equal(requests[0].request.couponCode, undefined);
  assert.deepEqual(adopted, [quote]); assert.equal(marker.current.token, quote.quoteToken);
  assert.equal(marker.current.context, account.customerContextRef);
  // Remover (codigo vazio) deixa a pessoa SEM cupom escolhido.
  assert.deepEqual(selected, ['']);
});

/*
 * O CUPOM ESCOLHIDO ATRAVESSA O LOGIN (02/10/2026). Em producao, o cadastro no
 * checkout zerou a cotacao e as recotacoes com o Bearer sairam SEM o codigo:
 * pedido pelo preco cheio. Aqui o trecho real de `applyCoupon` recota com a
 * conta e o codigo ESCOLHIDO; uma recusa da conta (1o pedido ja feito) deixa o
 * codigo escolhido — a tela mostra o motivo —, e uma resposta atrasada de uma
 * pergunta ja superada nao escreve nada.
 */
test('a recotacao com a conta leva o cupom escolhido, guarda a recusa a vista e descarta a resposta superada', async () => {
  const code = executable('  const applyCoupon = useCallback(', '  // A mesma autoridade de cupom', 'applyCoupon');
  const account = { token: 'verified-proof', customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2' };
  const requests = [], adopted = [], selected = [], module = { exports: null };
  const attempt = { current: 0 };
  let answer = async () => ({ quoteToken: 'with-coupon', coupon: { applied: true, code: 'BEMVINDO10', discountCents: 630, rule: null } });
  const context = createContext({ module, useCallback: value => value, slug: 'design', tableSelected: false,
    store: { capabilities: { coupon: true, addressMap: false } }, fulfillment: 'PICKUP', addressForm: null,
    cart: { subtotalCents: 2100 }, quoteItems: [{ productId: 'dish', quantity: 1 }],
    couponAttempt: attempt, couponContextRef: { current: 'authenticated-context' }, accountRef: { current: account }, accountAddressQuote: { current: null },
    quoteMemory: { quote: async (fetcher, request) => fetcher(request) },
    apiCustomer: { quote: async (_slug, proof, request) => { requests.push({ proof, request }); return answer(request); } },
    api: { quote: () => { throw new Error('must use verified context'); } }, setQuote: value => adopted.push(value), setCouponCode: value => selected.push(value),
    ...couponHelpers,
  });
  runInContext(code, context);
  assert.equal(await module.exports(' bemvindo10 '), true);
  assert.equal(requests[0].proof, account);
  assert.equal(requests[0].request.couponCode, 'BEMVINDO10', 'a cotacao com o Bearer leva o codigo escolhido');
  assert.deepEqual(selected, ['BEMVINDO10']);

  // A conta ja pediu: recusado — o codigo continua ESCOLHIDO (nao some calado).
  answer = async () => ({ quoteToken: 'without-coupon', coupon: { applied: false, code: null, discountCents: 0, rule: null, reason: 'FIRST_ORDER_ONLY' } });
  assert.equal(await module.exports('BEMVINDO10'), false);
  assert.deepEqual(selected, ['BEMVINDO10', 'BEMVINDO10']);
  assert.equal(adopted.at(-1).quoteToken, 'without-coupon');

  // Duas perguntas no ar: a ANTIGA responde por ultimo e nao escreve nada.
  let releaseOld;
  answer = () => new Promise((done) => { releaseOld = () => done({ quoteToken: 'old', coupon: null }); });
  const old = module.exports('');
  answer = async () => ({ quoteToken: 'new', coupon: { applied: true, code: 'BEMVINDO10', discountCents: 630, rule: null } });
  assert.equal(await module.exports('BEMVINDO10'), true);
  releaseOld();
  assert.equal(await old, false);
  assert.equal(adopted.at(-1).quoteToken, 'new');
  assert.equal(selected.at(-1), 'BEMVINDO10');
});

/*
 * "NAO CONSEGUIMOS CONFERIR" SO DEPOIS DE UMA FALHA DE VERDADE (revisao de UX
 * da onda R0, m9). O trecho real de `applyCoupon` registra o codigo cuja
 * conferencia caiu na rede — e limpa o registro quando uma conferencia volta.
 * Uma resposta superada (outra pergunta no ar) nao registra falha nenhuma.
 */
test('a conferencia que cai na rede fica registrada para o codigo; a que volta limpa o registro', async () => {
  const code = executable('  const applyCoupon = useCallback(', '  // A mesma autoridade de cupom', 'applyCoupon');
  const failed = [], module = { exports: null };
  let answer = async () => { throw new TypeError('Failed to fetch'); };
  const context = createContext({ module, useCallback: value => value, slug: 'design', tableSelected: false,
    store: { capabilities: { coupon: true, addressMap: false } }, fulfillment: 'PICKUP', addressForm: null,
    cart: { subtotalCents: 2100 }, quoteItems: [{ productId: 'dish', quantity: 1 }],
    couponAttempt: { current: 0 }, couponContextRef: { current: 'ctx' }, accountRef: { current: null }, accountAddressQuote: { current: null },
    quoteMemory: { quote: async (fetcher, request) => fetcher(request) },
    api: { quote: async (_slug, request) => answer(request) }, apiCustomer: { quote: () => { throw new Error('sem conta'); } },
    setQuote: () => {}, setCouponCode: () => {},
    ...couponHelpers, setCouponCheckFailed: value => failed.push(value),
  });
  runInContext(code, context);
  assert.equal(await module.exports('BEMVINDO10'), false);
  assert.deepEqual(failed, ['BEMVINDO10'], 'a falha de rede fica registrada para o codigo perguntado');
  answer = async () => ({ quoteToken: 't', coupon: { applied: true, code: 'BEMVINDO10', discountCents: 630, rule: null } });
  assert.equal(await module.exports('BEMVINDO10'), true);
  assert.deepEqual(failed, ['BEMVINDO10', ''], 'a conferencia que volta limpa o registro');
});
