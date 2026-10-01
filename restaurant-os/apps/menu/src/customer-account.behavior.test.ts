import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { React, act, click, deferred, input, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const noop = () => {};
const account = { token: 'verified-session-proof-one', customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2', name: 'Cliente', phoneMasked: '***1234', since: '2026-09-30T12:00:00Z', preferredBranchSlug: null, loyalty: null, addresses: [] };
function shellOf(enabled: boolean) {
  return { store: { slug: 'design', name: 'Design', currency: 'BRL', locale: 'pt-BR', timezone: 'America/Sao_Paulo', fulfillment: { delivery: true }, capabilities: { customerLogin: enabled }, captcha: { provider: 'turnstile', siteKey: 'fixture' } },
    customer: { name: '', phone: '11987654321', remembered: false, addresses: [] }, cart: { count: 0 }, account: null, paymentOpen: false,
    setAccount: noop, updateDeviceProfile: noop, updateCustomer: noop, forgetDeviceProfile: noop, back: noop, goTo: noop, toast: noop };
}
function login(shell: object, api: object) {
  return loadComponent(fileURLToPath(new URL('./screens/LoginScreen.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule, '../api-customer': { apiCustomer: api },
    '../components/CaptchaDialog': { CaptchaDialog: ({ action, onProof }: any) => React.createElement('button', { type: 'button', 'data-action': action, onClick: () => onProof('captcha-proof') }, 'Captcha fixture') },
  }).LoginScreen;
}
const button = (root: Element, text: string) => [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;

test('SMS disabled offers visitor details explicitly, never an account or private network request', async () => {
  let sessions = 0, profiles = 0; const shell = { ...shellOf(false), setAccount: () => sessions++, updateDeviceProfile: () => profiles++ };
  const Component = login(shell, { requestOtp: () => { throw new Error('Disabled feature must not request SMS'); } });
  const screen = await mount(Component);
  try { assert.match(screen.element.textContent!, /não confirma|nao confirma|neste aparelho/); assert.equal(button(screen.element, 'Receber código por SMS'), undefined);
    await click(screen.element.querySelector('button[type="submit"]')); assert.equal(profiles, 1); assert.equal(sessions, 0);
  } finally { await screen.unmount(); }
});

test('challenge acceptance and invalid OTP cannot become login; verification uses customer-login CAPTCHA', async () => {
  const sessions: unknown[] = []; const contacts: any[] = []; const requests: unknown[][] = []; let invalid = true;
  const shell = { ...shellOf(true), setAccount: (session: unknown) => sessions.push(session), updateDeviceProfile: (value: object) => contacts.push(value) };
  const Component = login(shell, { requestOtp: async (...args: unknown[]) => { requests.push(args); return { challengeId: 'fixture-challenge', resendAfterSeconds: 30 }; },
    verifyOtp: async () => { if (invalid) throw new apiModule.ShopError(400, 'invalid', null, 'validation', 'CUSTOMER_OTP_INVALID'); return account; }, me: async () => account });
  const screen = await mount(Component);
  try {
    await input(screen.element.querySelector('input[type="tel"]'), '21999998888');
    await click(button(screen.element, 'Receber código por SMS')); const proof = document.querySelector('[data-action="customer-login"]'); assert.ok(proof); await click(proof);
    assert.equal(requests.length, 1); assert.equal(requests[0][2], 'captcha-proof'); assert.equal(sessions.length, 0);
    await input(screen.element.querySelector('[autocomplete="one-time-code"]'), '123456'); await click(button(screen.element, 'Entrar na minha conta'));
    assert.equal(sessions.length, 0); assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /Código inválido/);
    invalid = false; await click(button(screen.element, 'Entrar na minha conta')); assert.equal(sessions.length, 2); assert.equal((sessions[0] as any).customerContextRef, account.customerContextRef);
    assert.deepEqual(contacts[0].addresses, []); assert.equal(contacts[0].address, null); assert.equal(contacts[0].name, 'Cliente');
  } finally { await screen.unmount(); }
});

test('an address can be added without products; retry after an unknown response keeps the command key', async () => {
  const keys: string[] = []; const shell = { ...shellOf(true), account };
  const { AccountAddressManager } = loadComponent(fileURLToPath(new URL('./components/AccountAddressManager.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
    '../state/lazy-screens': { AddressStep: ({ cart, account: owner, onConfirm, confirmLabel }: any) => { assert.equal(cart.subtotalCents, 0); assert.deepEqual(cart.items, []); assert.equal(owner.token, account.token); return React.createElement('button', { type: 'button', onClick: () => onConfirm({}, { quoteToken: 'signed-address-quote' }) }, confirmLabel); } },
    '../api-customer': { apiCustomer: { me: async () => account, saveAddress: async (_slug: string, _token: string, _label: string, _quote: string, key: string) => { keys.push(key); if (keys.length === 1) throw new Error('response lost'); } } },
  });
  const screen = await mount(AccountAddressManager, { account, onClose: noop });
  try { await click(button(screen.element, 'Adicionar endereço'));
    await click(button(screen.element, 'Salvar endereço')); await click(button(screen.element, 'Salvar endereço')); assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]);
  } finally { await screen.unmount(); }
});

test('a late private refresh from an unmounted Account screen cannot overwrite the next account', async () => {
  const pending = deferred(); const adopted: unknown[] = [];
  const shell = { ...shellOf(true), account, setAccount: (value: unknown) => adopted.push(value) };
  const { VerifiedAccountScreen } = loadComponent(fileURLToPath(new URL('./screens/VerifiedAccountScreen.tsx', import.meta.url)), {
    '../components/AccountLoyalty': { AccountLoyalty: () => null },
    '../components/AccountAddressManager': { AccountAddressManager: () => null },
    '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
    '../api-customer': { apiCustomer: { me: () => pending.promise } },
  });
  const screen = await mount(VerifiedAccountScreen, { account });
  await click([...screen.element.querySelectorAll('button')].find(item => item.textContent?.includes('Meus endereços'))!);
  await screen.unmount(); await act(async () => pending.resolve(account)); assert.equal(adopted.length, 0);
});
