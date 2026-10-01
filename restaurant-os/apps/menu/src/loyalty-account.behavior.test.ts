import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { apiLoyalty, parseLoyaltyCatalog, parseRewardReceipt } from './api-loyalty.ts';
import { acknowledgeLoyaltyCommand, canRetryLoyaltyCommand, clearLoyaltyCommand, prepareLoyaltyCommand, readLoyaltyCommand } from './state/loyalty-command.ts';
import * as apiModule from './api.ts';
import { React, act, click, deferred, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const storeMemory = () => { const data = new Map<string, string>(); return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); }, data }; };
const reward = { id: 'reward-a', name: 'Caldinho de peixe', emoji: '🥣', imageUrl: null, costPoints: 500, productId: 'product-a', amountOffCents: 1200, available: true, canRedeem: true };
const coupon = { code: 'CLUBE-TESTE', headline: reward.name, productId: reward.productId, amountOffCents: 1200, minSubtotalCents: 1200, expiresAt: '2026-10-31T12:00:00Z' };
const catalog = { name: 'Clube da casa', points: 600, pointsPerReal: 1, level: 'Maré', nextReward: null, rewards: [reward, { ...reward, id: 'reward-b', costPoints: 1000, canRedeem: false }], coupons: [coupon] };
const receipt = { couponCode: coupon.code, expiresAt: coupon.expiresAt, costPoints: 500, remainingPoints: 100 };
const account = { token: 'opaque-account-session-proof', customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2', name: 'Cliente', phoneMasked: '***1234', since: '2026-09-30T12:00:00Z', preferredBranchSlug: null, loyalty: { points: 600, level: 'Maré', nextReward: null }, addresses: [] };

test('reward command survives reload, is scoped by account/branch and cannot switch reward while unknown', () => {
  const store = storeMemory(); const command = prepareLoyaltyCommand('a:account-a', 'reward-a', store);
  assert.equal(prepareLoyaltyCommand('a:account-a', 'reward-a', store).key, command.key);
  assert.throws(() => prepareLoyaltyCommand('a:account-a', 'reward-b', store));
  assert.equal(readLoyaltyCommand('a:account-b', store), null);
  assert.equal(readLoyaltyCommand('b:account-a', store), null);
  clearLoyaltyCommand('a:account-a', 'other-key', store); assert.ok(readLoyaltyCommand('a:account-a', store));
  clearLoyaltyCommand('a:account-a', command.key, store); assert.equal(readLoyaltyCommand('a:account-a', store), null);
  assert.equal(canRetryLoyaltyCommand(command, command.createdAt + 24 * 60 * 60_000), false);
  assert.equal(canRetryLoyaltyCommand(command, command.createdAt - 1), false);
});

test('storage unavailable, invalid or silently discarding a command fails before redemption', () => {
  const store = storeMemory(); store.setItem('shop:loyalty-command:v1:a', 'invalid');
  assert.throws(() => prepareLoyaltyCommand('a', reward.id, store));
  assert.throws(() => prepareLoyaltyCommand('a', reward.id, { getItem: () => null, setItem: () => {}, removeItem: () => {} }));
});

test('catalog and receipt reject malformed money, identity and availability instead of claiming rewards', () => {
  assert.deepEqual(parseLoyaltyCatalog(catalog), catalog); assert.equal(parseLoyaltyCatalog(null), null); assert.deepEqual(parseRewardReceipt(receipt), receipt);
  for (const points of [-1, 1.5, Infinity, '500']) assert.throws(() => parseLoyaltyCatalog({ ...catalog, points }));
  assert.throws(() => parseLoyaltyCatalog({ ...catalog, rewards: [{ ...reward, canRedeem: 'true' }] }));
  assert.throws(() => parseLoyaltyCatalog({ ...catalog, enabled: 'false' }));
  assert.throws(() => parseLoyaltyCatalog({ ...catalog, coupons: [{ ...coupon, productId: '' }] }));
  assert.throws(() => parseRewardReceipt({ ...receipt, expiresAt: 'yesterday' }));
  assert.throws(() => parseLoyaltyCatalog({ ...catalog, rewards: [{ ...reward, imageUrl: 'javascript:alert(1)' }] }));
});

test('private catalog has no cookies/cache and redemption sends one POST with a stable key, even on 503', async () => {
  const original = globalThis.fetch; const requests: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url, init = {}) => { requests.push({ url: String(url), init }); return new Response(JSON.stringify(init.method === 'POST' ? { message: 'temporarily unavailable' } : catalog), { status: init.method === 'POST' ? 503 : 200, headers: { 'Content-Type': 'application/json' } }); }) as typeof fetch;
  try {
    assert.deepEqual(await apiLoyalty.catalog('design', account.token), catalog);
    await assert.rejects(apiLoyalty.redeem('design', account.token, reward.id, 'stable-key'));
    assert.equal(requests.length, 2); assert.equal(requests[0].init.cache, 'no-store'); assert.equal(requests[1].init.credentials, 'omit');
    assert.equal(new Headers(requests[0].init.headers).get('Authorization'), `Bearer ${account.token}`);
    assert.equal(new Headers(requests[1].init.headers).get('Idempotency-Key'), 'stable-key');
    assert.ok(requests[1].url.endsWith('/s/design/me/loyalty/redeem/reward-a'));
  } finally { globalThis.fetch = original; }
});

function component(api: object, shellPatch: object = {}, copy = async (_text: string) => true) {
  const shell = { store: { slug: 'design', name: 'Design', locale: 'pt-BR', currency: 'BRL', timezone: 'America/Sao_Paulo', capabilities: { loyalty: true, coupon: true } }, account, setAccount: () => {}, paymentOpen: false, categories: [], inCart: () => 0, ...shellPatch };
  return loadComponent(fileURLToPath(new URL('./components/AccountLoyalty.tsx', import.meta.url)), { '../api': apiModule, '../api.ts': apiModule,
    '../api-loyalty': { apiLoyalty: api }, '../state/shop-shell': { useShopShell: () => shell },
    '../state/copy-text': { copyText: copy },
    './Sheet': { Sheet: ({ title, children, onClose }: any) => React.createElement('section', { role: 'dialog' }, React.createElement('h2', null, title), children, React.createElement('button', { onClick: onClose }, 'Fechar')) },
  }).AccountLoyalty;
}
const button = (root: Element, text: string) => [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
function journal() { const store = storeMemory(); Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: store }); return store; }

test('redeem requires explicit confirmation; lost response and remount retry the original debit key', async () => {
  journal(); const keys: string[] = []; const api = { catalog: async () => catalog, redeem: async (_slug: string, _token: string, _reward: string, key: string) => { keys.push(key); if (keys.length === 1) throw new Error('lost'); return receipt; } };
  const Component = component(api); let screen = await mount(Component, { account });
  try {
    assert.equal(button(screen.element, 'Faltam 400').disabled, true);
    await click(button(screen.element, 'Resgatar')); assert.equal(keys.length, 0); assert.match(screen.element.querySelector('[role=dialog]')!.textContent!, /500 pontos/);
    await click(button(screen.element, 'Confirmar por 500 pontos')); assert.equal(keys.length, 1);
    assert.equal(screen.element.querySelector('[role=dialog]'), null, 'unknown result closes the confirmation sheet so recovery stays reachable');
    assert.equal(button(screen.element, 'Conferir meu resgate').disabled, false);
    await screen.unmount(); screen = await mount(Component, { account });
    await click(button(screen.element, 'Conferir meu resgate')); assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.match(screen.element.textContent!, /Recompensa resgatada/);
  } finally { await screen.unmount(); }
});

test('late redemption cannot set the next account or start a new command after unmount', async () => {
  const store = journal(); const pending = deferred(); const adopted: unknown[] = [];
  const Component = component({ catalog: async () => catalog, redeem: () => pending.promise }, { setAccount: (value: unknown) => adopted.push(value) });
  const screen = await mount(Component, { account }); await click(button(screen.element, 'Resgatar')); await click(button(screen.element, 'Confirmar por 500 pontos')); await screen.unmount();
  await act(async () => pending.resolve(receipt)); assert.equal(adopted.length, 0); assert.equal(store.data.size, 1);
});

test('using recovered reward adds its actual catalog product and keeps coupon for authoritative cart quote', async () => {
  journal(); const calls: unknown[] = []; const item = { id: reward.productId, available: true };
  const Component = component({ catalog: async () => catalog }, { categories: [{ items: [item] }], setCouponCode: (value: string) => calls.push(['coupon', value]), supportsQuickAdd: () => true, quickAdd: (value: unknown) => { calls.push(['add', value]); return true; }, goTo: (value: unknown) => calls.push(['route', value]) });
  const screen = await mount(Component, { account });
  try { await click(button(screen.element, 'Usar no pedido')); assert.deepEqual(calls, [['coupon', coupon.code], ['add', item], ['route', { step: 'cart' }]]); } finally { await screen.unmount(); }
});

test('closed coupon capability preserves points and saved coupons without allowing new redemption or use', async () => {
  journal(); let sent = 0;
  const Component = component({ catalog: async () => catalog, redeem: async () => { sent += 1; return receipt; } }, { store: { slug: 'design', name: 'Design', locale: 'pt-BR', currency: 'BRL', timezone: 'America/Sao_Paulo', capabilities: { loyalty: true, coupon: false } } });
  const screen = await mount(Component, { account });
  try {
    assert.match(screen.element.textContent!, /600 pontos/);
    assert.equal(button(screen.element, 'Indisponível').disabled, true);
    assert.equal(button(screen.element, 'Usar no pedido').disabled, true);
    await click(button(screen.element, 'Indisponível')); assert.equal(sent, 0);
  } finally { await screen.unmount(); }
});

test('closing confirmation during a slow redemption releases the sheet and keeps the original pending command', async () => {
  const storage = journal(); const response = deferred(); const keys: string[] = [];
  const Component = component({ catalog: async () => catalog, redeem: (_s: string, _t: string, _r: string, key: string) => { keys.push(key); return response.promise; } });
  const screen = await mount(Component, { account });
  try {
    await click(button(screen.element, 'Resgatar')); await click(button(screen.element, 'Confirmar por 500 pontos'));
    await click(button(screen.element, 'Fechar')); assert.equal(screen.element.querySelector('[role=dialog]'), null);
    assert.equal(button(screen.element, 'Conferindo…').disabled, true);
    assert.equal(readLoyaltyCommand(`design:${account.customerContextRef}`, storage)?.key, keys[0]);
    await act(async () => response.resolve(receipt)); assert.match(screen.element.textContent!, /Recompensa resgatada/);
    assert.equal(readLoyaltyCommand(`design:${account.customerContextRef}`, storage), null);
  } finally { await screen.unmount(); }
});

test('definitive unavailable/disabled refusals clear a command; ambiguous failures preserve it', async () => {
  for (const code of ['LOYALTY_REWARD_UNAVAILABLE', 'LOYALTY_REDEEM_DISABLED', 'unknown']) {
    const storage = journal();
    const Component = component({ catalog: async () => catalog, redeem: async () => { throw new apiModule.ShopError(409, code, null, 'validation', code); } });
    const screen = await mount(Component, { account });
    try {
      await click(button(screen.element, 'Resgatar')); await click(button(screen.element, 'Confirmar por 500 pontos'));
      assert.equal(Boolean(readLoyaltyCommand(`design:${account.customerContextRef}`, storage)), code === 'unknown');
      assert.equal(screen.element.querySelector('[role=dialog]'), null);
    } finally { await screen.unmount(); }
  }
});

test('expired uncertain command needs explicit review, preserves a reference and never replays the debit', async () => {
  const storage = journal(); const scope = `design:${account.customerContextRef}`;
  const command = prepareLoyaltyCommand(scope, reward.id, storage, Date.now() - 24 * 60 * 60_000); let sent = 0;
  const Component = component({ catalog: async () => catalog, redeem: async () => { sent += 1; return receipt; } });
  const screen = await mount(Component, { account });
  try {
    assert.equal(button(screen.element, 'Conferir meu resgate').disabled, true);
    assert.equal(button(screen.element, 'Resgatar').disabled, true);
    await click(button(screen.element, 'Já conferi meus cupons'));
    assert.match(screen.element.querySelector('[role=dialog]')!.textContent!, /não cancela o cupom nem devolve pontos/);
    assert.ok(readLoyaltyCommand(scope, storage));
    await click(button(screen.element, 'Já conferi; encerrar'));
    assert.equal(sent, 0); assert.equal(readLoyaltyCommand(scope, storage), null);
    assert.equal(button(screen.element, 'Resgatar').disabled, false);
    assert.ok([...storage.data.values()].some(value => value.includes(command.key) && value.includes('reviewedAt')));
  } finally { await screen.unmount(); }
});

test('failed archive cannot drop the pending reference; recent and wrong-key commands cannot be acknowledged', () => {
  const storage = storeMemory(); const command = prepareLoyaltyCommand('scope', reward.id, storage, 1000);
  assert.throws(() => acknowledgeLoyaltyCommand('scope', command.key, storage, 2000));
  assert.throws(() => acknowledgeLoyaltyCommand('scope', 'wrong', storage, 90_000_000));
  const discardsArchive = { ...storage, setItem: () => {} };
  assert.throws(() => acknowledgeLoyaltyCommand('scope', command.key, discardsArchive, 90_000_000));
  assert.equal(readLoyaltyCommand('scope', storage)?.key, command.key);
  const cannotRemove = { ...storage, removeItem: () => {} };
  assert.throws(() => acknowledgeLoyaltyCommand('scope', command.key, cannotRemove, 90_000_000));
  assert.equal(readLoyaltyCommand('scope', storage)?.key, command.key);
});

test('pending recovery remains reachable when the program is disabled or its catalog fails', async () => {
  for (const fails of [false, true]) {
    const storage = journal(); prepareLoyaltyCommand(`design:${account.customerContextRef}`, reward.id, storage, Date.now() - 24 * 60 * 60_000);
    const Component = component({ catalog: async () => { if (fails) throw new Error('offline'); return null; } });
    const screen = await mount(Component, { account });
    try { await click(button(screen.element, 'Já conferi meus cupons')); assert.ok(screen.element.querySelector('[role=dialog]')); }
    finally { await screen.unmount(); }
  }
});

test('previous benefits survive reload with Club and coupon gates off, remain copyable, and never expose a new redemption', async () => {
  journal(); const copies: string[] = []; let reads = 0; let debits = 0;
  const Component = component({ catalog: async () => { reads += 1; return { ...catalog, enabled: false, rewards: [] }; }, redeem: async () => { debits += 1; return receipt; } }, { store: { slug: 'design', name: 'Design', locale: 'pt-BR', currency: 'BRL', timezone: 'America/Sao_Paulo', capabilities: { loyalty: false, coupon: false } } }, async code => { copies.push(code); return true; });
  let screen = await mount(Component, { account });
  try {
    for (let pass = 0; pass < 2; pass += 1) {
      assert.match(screen.element.textContent!, /O Clube está pausado/);
      assert.match(screen.element.textContent!, /CLUBE-TESTE/);
      assert.equal(button(screen.element, 'Usar no pedido').disabled, true);
      assert.equal(button(screen.element, 'Resgatar'), undefined);
      await click(button(screen.element, 'Copiar código')); assert.match(screen.element.textContent!, /Código copiado/);
      if (pass === 0) { await screen.unmount(); screen = await mount(Component, { account }); }
    }
    assert.equal(reads, 2); assert.equal(debits, 0); assert.deepEqual(copies, [coupon.code, coupon.code]);
  } finally { await screen.unmount(); }
});
