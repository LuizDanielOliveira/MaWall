import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as apiModule from './api.ts';
import * as customerMemory from './state/customer.ts';
import { React, act, click, loadComponent, mount, waitFor } from '../../web/src/lib/test-support/component-harness.mjs';

const { MobileOrderBar } = loadComponent(fileURLToPath(new URL('./components/BagBar.tsx', import.meta.url)), {});
test('bag hides for text typing but returns on a radio or button focus', async () => {
  const app = await mount(MobileOrderBar, { count: 1, subtotalCents: 15470, currency: 'BRL', locale: 'pt-BR', minimum: { reached: true, missingCents: 0 }, onOpen() {} });
  const field = document.createElement('input'); const choice = document.createElement('input'); choice.type = 'radio'; document.body.append(field, choice);
  try {
    await act(async () => field.focus()); assert.ok(app.element.querySelector('.is-suppressed'));
    await act(async () => choice.focus()); assert.equal(app.element.querySelector('.is-suppressed'), null);
    await act(async () => field.focus());
    await act(async () => app.element.querySelector('button').focus()); assert.equal(app.element.querySelector('.is-suppressed'), null);
  } finally { field.remove(); choice.remove(); await app.unmount(); }
});

test('cart back labelled cardapio goes to menu even after editing creates repeated history', async () => {
  const navigation: unknown[] = []; let historyBack = 0;
  const shell = { store: { name: 'Design', slug: 'design', currency: 'BRL', locale: 'pt-BR', minOrderCents: 0, maxOrderCents: 100000, maxItems: 100, capabilities: {} }, categories: [], table: { selected: false }, cart: { lines: [], count: 0, subtotalCents: 0 }, totals: { subtotalCents: 0, discountCents: 0, totalCents: 0 }, canOrder: true, goTo: (route: unknown) => navigation.push(route), back: () => historyBack++, inCart: () => 0, customer: { addresses: [] } };
  const { CartScreen } = loadComponent(fileURLToPath(new URL('./screens/CartScreen.tsx', import.meta.url)), { '../state/shop-shell': { useShopShell: () => shell }, '../state/catalog-footer': { useCatalogFooter: () => ({ footerRef: null, footerInFlow: false, footerHeight: 0 }) } });
  const app = await mount(CartScreen, { onStepQuantity() {} });
  try { await click(app.element.querySelector('button[aria-label="Voltar ao cardápio"]')); assert.deepEqual(navigation, [{ step: 'menu' }]); assert.equal(historyBack, 0); } finally { await app.unmount(); }
});

test('removing a configured line commits the basket before leaving, without an undo action, and survives reopening', async () => {
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (media: string) => ({ media, matches: true, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => true });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: window.localStorage });
  const slug = 'removal-persistence';
  const key = `shop:cart:v1:${slug}`;
  const otherKey = 'shop:cart:v1:other-branch';
  const configured = { productId: 'dueto', name: 'Dueto de petiscos', priceCents: 5400, quantity: 1,
    note: null, modifiers: [{ modifierId: 'fish-half', quantity: 1 }, { modifierId: 'shrimp-half', quantity: 1 }], modifierSummary: 'Tilápia + camarão' };
  const retained = [{ ...configured, note: 'Sem cebola' }, { productId: 'juice', name: 'Suco de laranja', priceCents: 1000, quantity: 1, note: null }];
  window.localStorage.setItem(key, JSON.stringify([configured, ...retained]));
  window.localStorage.setItem(otherKey, JSON.stringify([configured]));
  const otherBefore = window.localStorage.getItem(otherKey);
  const { useCart } = loadComponent(fileURLToPath(new URL('./state/cart.ts', import.meta.url)), {
    '../telemetry.ts': { reachedFunnelRung() {} },
  });
  let basket: ReturnType<typeof useCart>;
  let shell: object;
  const { CartScreen } = loadComponent(fileURLToPath(new URL('./screens/CartScreen.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell },
    '../state/catalog-footer': { useCatalogFooter: () => ({ footerRef: null, footerInFlow: false, footerHeight: 0 }) },
  });
  function Probe() {
    basket = useCart(slug);
    shell = { store: { slug, name: 'Design', currency: 'BRL', locale: 'pt-BR', minOrderCents: 0, maxOrderCents: 100000, maxItems: 100, capabilities: {} },
      categories: [], table: { selected: false }, cart: basket, canOrder: true, paymentOpen: false, reducedMotion: true,
      fulfillment: 'PICKUP', feeLabel: 'Retirada', totals: { subtotalCents: basket.subtotalCents, discountCents: 0, feeCents: 0, totalCents: basket.subtotalCents },
      customer: { addresses: [] }, goTo() {}, editLine() {}, inCart: () => 0, removeLine: (index: number) => basket.removeAt(index) };
    return React.createElement(CartScreen, { onStepQuantity: (index: number, delta: 1 | -1) => { basket.stepQuantity(index, delta); return true; } });
  }
  let app = await mount(Probe);
  const stored = () => JSON.parse(window.localStorage.getItem(key)!).lines;
  const noUndo = () => assert.equal([...app.element.querySelectorAll('button')].some(button => button.textContent?.trim() === 'Desfazer'), false);
  try {
    assert.equal(basket.count, 3);
    await click(app.element.querySelector('[aria-label="Remover Dueto de petiscos do pedido"]'));
    assert.deepEqual(basket.lines, retained);
    assert.deepEqual(stored(), retained, 'storage is committed without waiting for a toast or its timeout');
    assert.equal(basket.subtotalCents, 6400);
    noUndo();
    await app.unmount();
    app = await mount(Probe);
    assert.deepEqual(basket.lines, retained, 'reopening during the old undo window cannot restore the removed line');
    await click(app.element.querySelector('[aria-label="Remover Dueto de petiscos do pedido"]'));
    assert.deepEqual(stored(), [retained[1]]);
    await click(app.element.querySelector('[aria-label="Remover Suco de laranja do pedido"]'));
    assert.deepEqual(stored(), []);
    assert.equal(basket.subtotalCents, 0);
    assert.match(app.element.textContent ?? '', /Sua sacola está vazia/);
    assert.equal(app.element.querySelector('footer'), null);
    noUndo();
    assert.equal(window.localStorage.getItem(otherKey), otherBefore, 'removal stays scoped to this branch');
    await app.unmount();
    app = await mount(Probe);
    assert.equal(basket.count, 0);
    noUndo();
  } finally {
    await app.unmount();
    window.localStorage.removeItem(key);
    window.localStorage.removeItem(otherKey);
    window.matchMedia = originalMatchMedia;
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
  }
});

test('the real App initializes customer memory once, preserves edits, and announces consecutive removals through a stable live region', async () => {
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const sessionDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const originalPath = window.location.pathname;
  const originalMatchMedia = window.matchMedia;
  const originalScrollTo = window.scrollTo;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: window.localStorage });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: window.sessionStorage });
  window.matchMedia = (media: string) => ({ media, matches: true, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => true });
  window.scrollTo = () => {};
  const slug = 'app-removal-status';
  const key = `shop:cart:v1:${slug}`;
  window.history.replaceState(null, '', `/pedir/${slug}/sacola`);
  window.localStorage.setItem(key, JSON.stringify([
    { productId: 'dueto', name: 'Dueto de petiscos', priceCents: 1200, quantity: 1, note: 'Sem cebola' },
    { productId: 'dueto', name: 'Dueto de petiscos', priceCents: 1200, quantity: 1, note: 'Sem alho' },
  ]));
  const noop = () => {};
  const nothing = () => null;
  let shell: any;
  let customerReads = 0;
  let shellRenders = 0;
  const initialCustomer = { name: 'Primeiro nome', phone: '11987654321', remembered: true,
    address: { postalCode: '18010000', number: '12', complement: '', reference: '' }, addresses: [] };
  customerMemory.writeCustomer(initialCustomer, undefined, true);
  const store = { slug, name: 'Design', currency: 'BRL', locale: 'pt-BR', timezone: 'America/Sao_Paulo', accentColor: null,
    minOrderCents: 0, maxOrderCents: 100000, maxItems: 100, capabilities: {}, fulfillment: { pickup: true, delivery: false, table: false },
    schedule: { enabled: false }, prepMinutes: { min: 20, max: 40 }, variants: { menu: 'FEED', checkout: 'STEPS' },
    onlinePayment: { pix: 'disabled', card: { mode: 'hidden' } }, onDeliveryPayment: { cash: true, card: false, pix: false, voucher: false } };
  const menu = { categories: [{ id: 'pratos', name: 'Pratos', items: [{ id: 'dueto', name: 'Dueto de petiscos', priceCents: 1200, available: true, modifierGroups: [] }] }] };
  function CartFixture() {
    return React.createElement('main', null, shell.cart.lines.map((line: { name: string; note: string }, index: number) =>
      React.createElement('button', { key: line.note, type: 'button', 'data-remove-line': index, onClick: () => shell.removeLine(index) }, line.name)));
  }
  const telemetry = { currentTrafficOrigin: () => 'direct', reachedFunnelRung: noop, recordPublicError: noop };
  const { App } = loadComponent(fileURLToPath(new URL('./App.tsx', import.meta.url)), {
    './api': { ...apiModule, api: { store: async () => store, menu: async () => menu, status: async () => ({ availability: 'open' }) } },
    '../api': apiModule, '../api.ts': apiModule, './api.ts': apiModule,
    './api-customer': { apiCustomer: {} },
    './state/customer-session': { useCustomerSession: () => ({ account: null, setAccount: noop, loading: false, restoreIssue: null, retryRestore: noop, continueAsVisitor: noop, expireAccount: noop, logout: async () => true }) },
    './state/shop-shell': { ShopShellProvider: ({ value, children }: any) => { shell = value; shellRenders += 1; return children; } },
    './state/customer': { ...customerMemory, readCustomer: () => { customerReads += 1; return customerMemory.readCustomer(); } },
    './state/checkout-captcha': { CaptchaCancelled: class extends Error {}, useCheckoutCaptcha: () => ({ request: async () => null, pending: false, dialog: null }) },
    './state/lazy-screens': { CartScreen: CartFixture, prefetchAfterOrder: noop, prefetchCheckout: noop, prefetchWelcomeCoupon: noop },
    './components/StoreIdentity': { StoreBar: nothing, StoreHero: nothing, useStickyHeader: () => ({ compact: false, sentinelRef: { current: null } }) },
    './components/HomeContent': { HomeContent: nothing }, './components/LoyaltyTeaser': { LoyaltyTeaser: nothing },
    './components/RecentOrders': { RecentOrderList: nothing, RecentOrderStrip: nothing }, './components/ActiveOrders': { ActiveOrderStrips: nothing },
    './components/TabBar': { TabBar: nothing }, './components/NotificationBanner': { NotificationBanner: nothing },
    './components/PublicErrorBoundary': { PublicErrorBoundary: ({ children }: any) => children },
    './components/Toast': { ToastHost: nothing, OfflineBanner: nothing }, './screens/MenuScreen': { MenuScreen: nothing }, './screens/FulfillmentPicker': { FulfillmentPicker: nothing },
    './state/accent': { ACCENT_STYLE_ID: 'test-accent-style', accentStyleSheet: () => null, applyTheme: noop, resolveTheme: () => 'light' },
    './state/visual-viewport': { installViewportSettle: () => noop }, './state/fonts': { fontsSettled: async () => {} },
    './state/viewport': { useMediaQuery: () => false, useOnline: () => true },
    './state/serial-poll': { startSerialPolling: (run: () => unknown) => { void run(); return noop; } },
    './state/store-availability': { UNKNOWN_AVAILABILITY: { state: 'open' }, observeAvailability: () => ({ state: 'open', staleAt: null }), canScheduleFromClosedStore: () => false, staleAvailability: (value: unknown) => value },
    './telemetry': telemetry, '../telemetry': telemetry, '../telemetry.ts': telemetry,
  });
  let app: Awaited<ReturnType<typeof mount>> | undefined;
  try {
    app = await mount(App);
    await waitFor(() => app!.element.querySelectorAll('[data-remove-line]').length === 2);
    assert.equal(shell.customer.name, initialCustomer.name);
    assert.equal(shell.customer.phone, initialCustomer.phone);
    assert.equal(shell.customer.remembered, true);
    assert.deepEqual(shell.customer.address, initialCustomer.address);
    const readsBefore = customerReads;
    const rendersBefore = shellRenders;
    customerMemory.writeCustomer({ ...initialCustomer, name: 'Outro valor salvo' }, undefined, true);
    await app.render({});
    assert.ok(shellRenders > rendersBefore);
    assert.equal(customerReads - readsBefore, shellRenders - rendersBefore,
      'rerenders keep only the current shell read; the initial snapshot is not read again');
    assert.equal(shell.customer.name, initialCustomer.name, 'later storage changes do not replace initialized form state');
    await act(async () => shell.updateDeviceProfile({ name: 'Nome atualizado' }));
    await app.render({});
    assert.equal(shell.customer.name, 'Nome atualizado', 'profile edits survive later rerenders');
    assert.equal(customerMemory.readCustomer().name, 'Nome atualizado');
    assert.deepEqual(shell.customer.address, initialCustomer.address);
    const region = app.element.querySelector('.shop-sr[role="status"][aria-live="polite"]')!;
    assert.ok(region);
    assert.equal(region.getAttribute('aria-atomic'), 'true');
    await click(app.element.querySelector('[data-remove-line]'));
    assert.equal(shell.cart.count, 1);
    assert.equal(region.textContent, 'Dueto de petiscos removido do pedido.');
    const firstAnnouncement = region.firstElementChild;
    await click(app.element.querySelector('[data-remove-line]'));
    assert.equal(shell.cart.count, 0);
    assert.equal(app.element.querySelector('.shop-sr[role="status"][aria-live="polite"]'), region, 'the live region stays mounted for assistive technology');
    assert.equal(region.textContent, 'Dueto de petiscos removido do pedido.');
    assert.notEqual(region.firstElementChild, firstAnnouncement, 'identical removal text creates a new child mutation for the second announcement');
    assert.deepEqual(JSON.parse(window.localStorage.getItem(key)!).lines, []);
    assert.equal(app.element.querySelector('.shop-cart__undo'), null);
    assert.equal([...app.element.querySelectorAll('button')].some(button => button.textContent?.trim() === 'Desfazer'), false);
  } finally {
    await app?.unmount();
    customerMemory.forgetCustomer();
    window.localStorage.removeItem(key);
    window.history.replaceState(null, '', originalPath);
    window.matchMedia = originalMatchMedia;
    window.scrollTo = originalScrollTo;
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
    else delete (globalThis as { localStorage?: Storage }).localStorage;
    if (sessionDescriptor) Object.defineProperty(globalThis, 'sessionStorage', sessionDescriptor);
    else delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
  }
});
