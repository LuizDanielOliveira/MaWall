import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { newClientRequestId, ShopError } from './api.ts';
import { apiWallet, parseWallet, walletSaveRejection } from './api-wallet.ts';
import { React, act, click, deferred, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const card = { id: 'provider-card-42', brand: 'Visa', last4: '4821', expirationMonth: 12, expirationYear: 2030, paymentMethodId: 'visa', issuerId: '1', securityCodeLength: 3 };
const policy = { offered: true, provider: 'mercadopago', publicKey: 'TEST-MERCHANT-A', maxInstallments: 3, minInstallmentCents: 500 };
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;

test('wallet parser preserves provider display fields, including cards that remain removable while new use is disabled', () => {
  assert.deepEqual(parseWallet({ available: true, cards: [{ ...card, pan: 'must-not-cross', cvv: 'must-not-cross' }] }), { available: true, cards: [card] });
  assert.deepEqual(parseWallet({ available: false, reason: 'DISABLED', cards: [card] }), { available: false, reason: 'DISABLED', cards: [card] });
  assert.throws(() => parseWallet({ available: true, cards: [{ ...card, last4: '1234567890123456' }] }));
  assert.throws(() => parseWallet({ available: true, cards: [card, card] }));
});

test('wallet commands send verified Bearer and the same explicit command key; never raw card fields', async () => {
  const previous = globalThis.fetch; const calls: RequestInit[] = [];
  globalThis.fetch = (async (_url, init) => { calls.push(init!); return new Response(JSON.stringify({ available: true, cards: [card] }), { status: 200, headers: { "Content-Type": "application/json" } }); }) as typeof fetch;
  try {
    await apiWallet.save('design', 'verified-proof', 'one-use-provider-token', 'stable-key');
    await apiWallet.save('design', 'verified-proof', 'one-use-provider-token', 'stable-key');
    assert.equal(calls.length, 2);
    for (const call of calls) { assert.equal(new Headers(call.headers).get('authorization'), 'Bearer verified-proof'); assert.equal(new Headers(call.headers).get('idempotency-key'), 'stable-key'); assert.deepEqual(JSON.parse(String(call.body)), { token: 'one-use-provider-token', consent: true }); }
  } finally { globalThis.fetch = previous; }
});

function formHarness(load?: () => Promise<unknown>, tokenize?: (data: unknown) => Promise<unknown>) {
  const created: string[] = []; const calls: unknown[] = []; const events: Record<string, (data: unknown) => void> = {};
  let unmounts = 0;
  const { SavedCardPaymentForm } = loadComponent(fileURLToPath(new URL('./components/SavedCardPaymentForm.tsx', import.meta.url)), {
    './Card3D': { Card3D: () => null },
    '../state/card-tokenization': {
      loadCardSdk: load ?? (async () => class LocalSdk {}),
      createCardSdk: (_sdk: unknown, key: string) => { created.push(key); return { fields: {
        create: (kind: string) => { assert.equal(kind, 'securityCode'); return { update: (value: unknown) => assert.deepEqual(value, { settings: { mode: 'mandatory', length: 3 } }), mount: () => {}, unmount: () => { unmounts++; }, on: (name: string, callback: (data: unknown) => void) => { events[name] = callback; } }; },
        createCardToken: async (data: unknown) => { calls.push(data); return tokenize ? tokenize(data) : { id: `fresh-token-${calls.length}` }; },
      } }; }, esperarPerfilDeDispositivo: async () => null,
    },
  });
  return { SavedCardPaymentForm, created, calls, events, unmounts: () => unmounts };
}

test('saved-card confirmation requires provider validity and does not tokenize; each submission obtains a fresh CVV token', async () => {
  const testbed = formHarness(); const ref = React.createRef(); const pages: boolean[] = [];
  const screen = await mount(testbed.SavedCardPaymentForm, { card, policy, ref, cardChoices: React.createElement('div', { 'data-card-choices': true }, 'Visa'), totalCents: 3000, currency: 'BRL', locale: 'pt-BR', cardPage: true, onCardPageChange: (open: boolean) => pages.push(open) });
  try {
    const cardNodes = [...screen.element.querySelector('.shop-cardpay').children];
    assert.ok(cardNodes.findIndex(node => node.matches('.shop-cardpay__page-head')) < cardNodes.findIndex(node => node.matches('[data-card-choices]')));
    assert.ok(cardNodes.findIndex(node => node.matches('[data-card-choices]')) < cardNodes.findIndex(node => node.matches('.shop-cardpay__editor')));
    await click(button(screen.element, 'Confirmar cartão')); assert.deepEqual(pages, []); assert.equal(testbed.calls.length, 0);
    await act(async () => testbed.events.validityChange({ errorMessages: [] }));
    await click(button(screen.element, 'Confirmar cartão')); assert.deepEqual(pages, [false]); assert.equal(testbed.calls.length, 0);
    await act(async () => { const first = await ref.current.seal(); const next = await ref.current.seal(); assert.equal(first.savedCardId, card.id); assert.notEqual(first.token, next.token); assert.equal(first.payerDocument, undefined); });
    assert.deepEqual(testbed.calls, [{ cardId: card.id }, { cardId: card.id }]);
    assert.equal(screen.element.querySelectorAll('input:not([type="radio"])').length, 0, 'our DOM never has a CVV/PAN input');
    assert.doesNotMatch(JSON.stringify(window.sessionStorage ?? {}), /fresh-token|4821/);
  } finally { await screen.unmount(); }
});

test('a deferred SDK for merchant A cannot mount after the policy changes to merchant B', async () => {
  const first = deferred(); const second = deferred(); let loads = 0;
  const testbed = formHarness(() => ++loads === 1 ? first.promise : second.promise); const props = { card, policy, totalCents: 3000, currency: 'BRL', locale: 'pt-BR', cardPage: true };
  const screen = await mount(testbed.SavedCardPaymentForm, props);
  try {
    await screen.render({ ...props, policy: { ...policy, publicKey: 'TEST-MERCHANT-B' } });
    await act(async () => first.resolve(class OldSdk {})); assert.deepEqual(testbed.created, []);
    await act(async () => second.resolve(class NewSdk {})); assert.deepEqual(testbed.created, ['TEST-MERCHANT-B']);
  } finally { await screen.unmount(); }
  assert.equal(testbed.unmounts(), 1);
});

test('a token response after card or merchant replacement is discarded', async () => {
  const token = deferred(); const testbed = formHarness(undefined, () => token.promise); const ref = React.createRef();
  const props = { card, policy, ref, totalCents: 3000, currency: 'BRL', locale: 'pt-BR', cardPage: true };
  const screen = await mount(testbed.SavedCardPaymentForm, props); let result: Promise<unknown>;
  try {
    await act(async () => testbed.events.validityChange({ errorMessages: [] }));
    await act(async () => { result = ref.current.seal(); });
    await screen.render({ ...props, card: { ...card, id: 'other-card' } });
    await act(async () => token.resolve({ id: 'old-card-token' })); assert.equal(await result!, null);
  } finally { await screen.unmount(); }
});

function checkoutWalletHarness(save: (...args: unknown[]) => Promise<unknown>) {
  const calls: string[] = []; let tokens = 0; const account = { token: 'account-A-proof' };
  const { AccountCardPaymentForm } = loadComponent(fileURLToPath(new URL('./components/AccountCardPaymentForm.tsx', import.meta.url)), {
    '../api': { newClientRequestId },
    '../api-wallet': { apiWallet: { list: async () => ({ available: true, cards: [] }), save }, walletSaveRejection },
    './SavedCardPaymentForm': { SavedCardPaymentForm: () => null },
    './CardPaymentForm': { CardPaymentForm: ({ ref, cardFooter }: any) => { React.useImperativeHandle(ref, () => ({ validateHolder: () => true, seal: async () => { calls.push('token'); return { token: `exclusive-token-${++tokens}`, paymentMethodId: 'visa', installments: 1 }; } })); return React.createElement('div', { 'data-mounted-fields': true }, cardFooter); } },
  });
  return { Component: AccountCardPaymentForm, calls, props: { account, slug: 'design', policy, totalCents: 3000, currency: 'BRL', locale: 'pt-BR', cardPage: true }, tokens: () => tokens };
}

test('saving the filled card is opt-in, preserves fields, and never reuses its token for payment', async () => {
  const savedTokens: unknown[] = []; const harness = checkoutWalletHarness(async (_slug, _proof, token) => { savedTokens.push(token); return { available: true, cards: [card] }; });
  const ref = React.createRef(); const screen = await mount(harness.Component, { ...harness.props, ref });
  try {
    const fields = screen.element.querySelector('[data-mounted-fields]');
    const toggle = screen.element.querySelector<HTMLInputElement>('input[type="checkbox"]')!; assert.equal(toggle.checked, false);
    await click(toggle);
    await act(async () => { const sealed = await ref.current.seal(); assert.equal(sealed.token, 'exclusive-token-2'); });
    assert.deepEqual(savedTokens, ['exclusive-token-1']); assert.equal(harness.tokens(), 2);
    assert.equal(screen.element.querySelector('[data-mounted-fields]'), fields);
  } finally { await screen.unmount(); }
});

test('unknown vault response stops payment and retries exactly the same save before a fresh charge token', async () => {
  const commands: unknown[][] = []; const harness = checkoutWalletHarness(async (...args) => { commands.push(args); if (commands.length === 1) throw new Error('lost response'); return { available: true, cards: [card] }; });
  const ref = React.createRef(); const screen = await mount(harness.Component, { ...harness.props, ref });
  try {
    await click(screen.element.querySelector('input[type="checkbox"]'));
    await act(async () => { assert.equal(await ref.current.seal(), null); }); assert.equal(harness.tokens(), 1);
    await act(async () => { assert.equal((await ref.current.seal()).token, 'exclusive-token-2'); });
    assert.equal(commands.length, 2); assert.deepEqual(commands[0], commands[1]); assert.equal(harness.tokens(), 2);
  } finally { await screen.unmount(); }
});

test('an account switch during vault save cannot issue a charge token or overwrite the new wallet', async () => {
  const saved = deferred(); const harness = checkoutWalletHarness(() => saved.promise); const ref = React.createRef();
  const screen = await mount(harness.Component, { ...harness.props, ref }); let result: Promise<unknown>;
  try {
    await click(screen.element.querySelector('input[type="checkbox"]'));
    await act(async () => { result = ref.current.seal(); });
    await screen.render({ ...harness.props, ref, account: { token: 'account-B-proof' } });
    await act(async () => saved.resolve({ available: true, cards: [card] }));
    assert.equal(await result!, null); assert.equal(harness.tokens(), 1); assert.doesNotMatch(screen.element.textContent!, /Cartão salvo na sua conta/);
  } finally { await screen.unmount(); }
});


test('a definitive pre-save rejection unlocks editing and clears consent without charging', async () => {
  const harness = checkoutWalletHarness(async () => { throw new ShopError(400, 'Invalid', null, 'validation', 'CUSTOMER_CARD_INVALID'); });
  const ref = React.createRef(); const screen = await mount(harness.Component, { ...harness.props, ref });
  try {
    await click(screen.element.querySelector('input[type="checkbox"]'));
    await act(async () => { assert.equal(await ref.current.seal(), null); });
    const consent = screen.element.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    assert.equal(consent.disabled, false); assert.equal(consent.checked, false); assert.equal(harness.tokens(), 1);
    assert.match(screen.element.textContent!, /Confira os dados ou escolha outro cartão/);
    await act(async () => { assert.equal((await ref.current.seal()).token, 'exclusive-token-2'); });
  } finally { await screen.unmount(); }
});

test('only explicit pre-save 400 verdicts release a vault command; provider 503 stays uncertain', () => {
  for (const code of ['CUSTOMER_CARD_INVALID', 'CUSTOMER_CARD_CONSENT_REQUIRED', 'CUSTOMER_CARD_LIMIT', 'CUSTOMER_CARD_EMAIL_VERIFICATION_REQUIRED']) assert.ok(walletSaveRejection(new ShopError(400, '', null, 'validation', code)));
  for (const code of ['CUSTOMER_CARDS_UNAVAILABLE', 'IDEMPOTENCY_COMMAND_PENDING', 'http_503']) assert.equal(walletSaveRejection(new ShopError(503, '', null, 'unavailable', code)), null);
  assert.equal(walletSaveRejection(new Error('timeout')), null);
});

/*
 * "CORRIGIR DADOS" DESFAZ O "CONFIRMAR" TAMBEM NO CARTAO SALVO E NA CONTA
 * (nota N1 da revisao final de pagamento da R4). O checkout chama `reopen` na
 * saida da recusa por dado: o formulario volta a "nao pronto" e o "Confirmar"
 * seguinte muda estado de verdade (sem isso ele seria um toque sem efeito e o
 * rodape ficaria preso em "Adicionar cartao"). Nada sela nem envia.
 */
test('reopen undoes the saved-card confirmation without tokenizing, and the account wrapper forwards it (N1 R4)', async () => {
  const testbed = formHarness(); const ref = React.createRef(); const prepared: boolean[] = [];
  const screen = await mount(testbed.SavedCardPaymentForm, { card, policy, ref, totalCents: 3000, currency: 'BRL', locale: 'pt-BR', cardPage: true, onCardPageChange: () => {}, onPreparedChange: (ready: boolean) => prepared.push(ready) });
  try {
    await act(async () => testbed.events.validityChange({ errorMessages: [] }));
    await click(button(screen.element, 'Confirmar cartão'));
    assert.equal(prepared.at(-1), true);
    await act(async () => { ref.current.reopen(); });
    assert.equal(prepared.at(-1), false, 'the checkout footer stops offering to pay');
    await click(button(screen.element, 'Confirmar cartão'));
    assert.equal(prepared.at(-1), true, 'confirming again is not a dead end');
    assert.equal(testbed.calls.length, 0, 'reopening and confirming never tokenize');
  } finally { await screen.unmount(); }

  let reopened = 0;
  const { AccountCardPaymentForm } = loadComponent(fileURLToPath(new URL('./components/AccountCardPaymentForm.tsx', import.meta.url)), {
    '../api': { newClientRequestId },
    '../api-wallet': { apiWallet: { list: async () => ({ available: true, cards: [] }), save: async () => ({ available: true, cards: [] }) }, walletSaveRejection },
    './SavedCardPaymentForm': { SavedCardPaymentForm: () => null },
    './CardPaymentForm': { CardPaymentForm: ({ ref }: any) => { React.useImperativeHandle(ref, () => ({ validateHolder: () => true, seal: async () => null, reopen: () => { reopened += 1; } })); return null; } },
  });
  const accountRef = React.createRef(); const account = await mount(AccountCardPaymentForm, { account: { token: 'account-A-proof' }, slug: 'design', policy, totalCents: 3000, currency: 'BRL', locale: 'pt-BR', cardPage: true, ref: accountRef });
  try {
    await act(async () => { accountRef.current.reopen(); });
    assert.equal(reopened, 1, 'the mounted card form is the one reopened');
  } finally { await account.unmount(); }
});
