import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { click, input, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const noop = () => {};
window.matchMedia = (media: string) => ({ media, matches: true, onchange: null, addEventListener: noop, removeEventListener: noop });
const address = { id: 'local-a', label: 'Casa', postalCode: '01001000', number: '12', complement: '', reference: '' };
let navigations = 0;
const shell = {
  store: { slug: 'local-proof', name: 'Loja de prova', capabilities: { branches: false }, fulfillment: { delivery: true } },
  customer: { name: 'Cliente local', phone: '11987654321', remembered: false, address: null, addresses: [address] },
  goTo: () => { navigations += 1; }, back: noop, useSavedAddress: noop, toast: noop,
  notificationsEnabled: true, setNotificationsEnabled: noop, cart: { lines: [] }, enterCheckout: async () => {},
  paymentOpen: false, forgetDeviceProfile: noop,
  updateDeviceProfile(patch: object) { Object.assign(shell.customer, patch); },
};
const { AccountScreen } = loadComponent(fileURLToPath(new URL('./screens/AccountScreen.tsx', import.meta.url)), {
  './VerifiedAccountScreen': { VerifiedAccountScreen: () => null },
  '../state/shop-shell': { useShopShell: () => shell }, '../components/BranchSwitcher': { BranchSwitcher: () => null },
  '../api': apiModule, '../api-customer': { apiCustomer: {} },
});
const { LoginScreen } = loadComponent(fileURLToPath(new URL('./screens/LoginScreen.tsx', import.meta.url)), {
  '../state/shop-shell': { useShopShell: () => shell },
  '../api': apiModule, '../api-customer': { apiCustomer: {} },
});
function reset() { shell.customer = { name: 'Cliente local', phone: '11987654321', remembered: false, address: null, addresses: [{ ...address }] }; navigations = 0; }

test('guest Club invitation shows no inferred balance and only opens real account login when enabled', async () => {
  const initial = shell.store.capabilities;
  try {
    for (const customerLogin of [false, true]) {
      reset(); shell.store.capabilities = { ...initial, customerLogin, loyalty: false } as typeof initial;
      const screen = await mount(AccountScreen, {});
      try {
        const club = screen.element.querySelector('.shop-club')!;
        assert.match(club.textContent!, /Clube indisponível/);
        assert.doesNotMatch(club.textContent!, /\b(?:0|340)\s*pontos|Resgatar/);
        const entry = club.querySelector<HTMLButtonElement>('button');
        assert.equal(Boolean(entry), customerLogin);
        if (customerLogin) {
          assert.equal(screen.element.querySelector('h1').textContent, 'Minha conta');
          assert.doesNotMatch(screen.element.querySelector('.shop-account__identity').textContent, /Cliente local|4321/);
        }
        if (entry) { await click(entry); assert.equal(navigations, 1); }
        assert.equal(shell.customer.phone, '11987654321');
      } finally { await screen.unmount(); }
    }
  } finally { shell.store.capabilities = initial; }
});

test('cancel/save address editor returns focus to still-open Sheet and keeps address identity', async () => {
  reset(); const screen = await mount(AccountScreen, {});
  try {
    await click(screen.element.querySelector('.shop-account__row'));
    for (const save of [false, true]) {
      await click(screen.element.querySelector('.shop-account__address button[aria-label^="Editar"]'));
      assert.ok(document.activeElement?.closest('.shop-account__form'));
      if (save) await input(screen.element.querySelector('.shop-account__form input[maxlength="24"]'), 'Casa editada');
      await click(save ? screen.element.querySelector('.shop-account__form-actions button[type=submit]')
        : screen.element.querySelector('.shop-account__form-actions button[type=button]'));
      assert.ok(document.activeElement?.closest('.shop-sheet'));
      assert.equal(document.activeElement?.tagName, 'H2');
    }
    assert.equal(shell.customer.addresses[0].id, 'local-a');
    assert.equal(shell.customer.addresses[0].label, 'Casa editada');
  } finally { await screen.unmount(); }
});

test('same previously formatted phone enters locally without replacement confirmation or data loss', async () => {
  reset(); shell.customer.phone = '(11) 98765-4321';
  const screen = await mount(LoginScreen, {});
  try {
    await click(screen.element.querySelector('.shop-entry__submit'));
    assert.equal(screen.element.querySelector('.shop-sheet'), null);
    assert.equal(navigations, 1);
    assert.equal(shell.customer.phone, '11987654321');
    assert.equal(shell.customer.name, 'Cliente local'); assert.equal(shell.customer.addresses.length, 1);
  } finally { await screen.unmount(); }
});

test('different phone requires explicit confirmation before clearing previous local identity', async () => {
  reset(); const screen = await mount(LoginScreen, {});
  try {
    await input(screen.element.querySelector('.shop-entry__phone input'), '21999998888');
    await click(screen.element.querySelector('.shop-entry__submit'));
    assert.ok(screen.element.querySelector('.shop-sheet')); assert.equal(navigations, 0);
    assert.equal(shell.customer.phone, '11987654321'); assert.equal(shell.customer.addresses.length, 1);
    await click(screen.element.querySelector('.shop-sheet .shop-action'));
    assert.equal(navigations, 1); assert.equal(shell.customer.phone, '21999998888');
    assert.equal(shell.customer.name, ''); assert.deepEqual(shell.customer.addresses, []);
  } finally { await screen.unmount(); }
});

test('invalid phone does not update local profile or navigate', async () => {
  reset(); const screen = await mount(LoginScreen, {});
  try {
    await input(screen.element.querySelector('.shop-entry__phone input'), '11999');
    await click(screen.element.querySelector('.shop-entry__submit'));
    assert.ok(screen.element.querySelector('[role=alert]')); assert.equal(navigations, 0);
    assert.equal(shell.customer.phone, '11987654321');
  } finally { await screen.unmount(); }
});
