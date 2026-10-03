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

test('new phone/password accounts do not offer email resend; legacy recovery email remains usable', async () => {
  for (const recoveryEmailMasked of [null, 'c***@example.test']) {
    let sends = 0;
    const owner = { ...account, name: null, recoveryEmailMasked, recoveryEmailVerified: false };
    const shell = { ...shellOf(true), account: owner };
    Object.assign(shell.store.capabilities, { customerPasswordLogin: true });
    shell.customer.name = 'Pessoa anterior no aparelho';
    const { VerifiedAccountScreen } = loadComponent(fileURLToPath(new URL('./screens/VerifiedAccountScreen.tsx', import.meta.url)), {
      '../components/AccountLoyalty': { AccountLoyalty: () => null }, '../components/AccountAddressManager': { AccountAddressManager: () => null },
      '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
      '../api-customer': { apiCustomer: { resendEmail: async () => { sends++; return { delivery: 'SENT' }; } } },
    });
    const screen = await mount(VerifiedAccountScreen, { account: owner });
    try {
      assert.equal(screen.element.querySelector('h1')!.textContent, 'Sua conta');
      assert.doesNotMatch(screen.element.textContent!, /Pessoa anterior/);
      await click([...screen.element.querySelectorAll('button')].find(item => item.textContent?.includes('Acesso e recuperação'))!);
      const resend = button(screen.element, 'Enviar link de confirmação');
      if (recoveryEmailMasked) { assert.ok(resend); await click(resend); assert.equal(sends, 1); assert.match(screen.element.textContent!, /Enviamos o link/); }
      else { assert.equal(resend, undefined); assert.match(screen.element.textContent!, /não tem e-mail de recuperação/); assert.equal(sends, 0); }
    } finally { await screen.unmount(); }
  }
});

test('optional recovery email needs an explicit action and current password, clears it, and keeps legacy identity', async () => {
  const calls: unknown[][] = []; const profiles: unknown[] = [];
  const owner = { ...account, name: null, phone: '+5511987654321', recoveryEmailMasked: null, recoveryEmailVerified: false };
  const updated = { ...owner, recoveryEmailMasked: 'c***@example.test' };
  const shell = { ...shellOf(true), account: owner, setAccount: (value: unknown) => profiles.push(value) };
  Object.assign(shell.store.capabilities, { customerPasswordLogin: true });
  const { VerifiedAccountScreen } = loadComponent(fileURLToPath(new URL('./screens/VerifiedAccountScreen.tsx', import.meta.url)), {
    '../components/AccountLoyalty': { AccountLoyalty: () => null }, '../components/AccountAddressManager': { AccountAddressManager: () => null },
    '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
    '../api-customer': { apiCustomer: { addRecoveryEmail: async (...args: unknown[]) => { calls.push(args); return { delivery: 'SENT' }; }, me: async () => updated } },
  });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await click([...screen.element.querySelectorAll('button')].find(item => item.textContent?.includes('Acesso e recuperação'))!);
    assert.equal(screen.element.querySelector('input[type="email"]'), null); assert.deepEqual(calls, []);
    await click(button(screen.element, 'Adicionar e-mail opcional'));
    await input(screen.element.querySelector('input[type="email"]'), 'cliente@example.test');
    await input(screen.element.querySelector('input[type="password"]'), 'existing-password-123');
    await click(button(screen.element, 'Adicionar e enviar confirmação'));
    assert.deepEqual(calls, [['design', owner.token, 'cliente@example.test', 'existing-password-123']]);
    assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="password"]')!.value, '');
    assert.equal((profiles[0] as any).customerContextRef, owner.customerContextRef);
    await screen.render({ account: updated });
    assert.equal(screen.element.querySelector('input[type="email"]'), null);
    // UX da R1, m4: logo depois do envio o botao principal nao convida a
    // mandar de novo — vira o secundario "Reenviar link".
    const resend = button(screen.element, 'Reenviar link');
    assert.ok(resend); assert.equal(resend.className, 'shop-account__edit');
    assert.equal(button(screen.element, 'Enviar link de confirmação'), undefined);
  } finally { await screen.unmount(); }
});

test('adding an optional recovery email accepts 5-to-128 codepoints and rejects other lengths without changing the password', async () => {
  for (const password of ['12345', 'abcde', '     ', '😀'.repeat(5), '😀'.repeat(128), '♥️♥️a']) {
    const calls: unknown[][] = [];
    const owner = { ...account, recoveryEmailMasked: null, recoveryEmailVerified: false };
    const shell = { ...shellOf(true), account: owner };
    Object.assign(shell.store.capabilities, { customerPasswordLogin: true });
    const { VerifiedAccountScreen } = loadComponent(fileURLToPath(new URL('./screens/VerifiedAccountScreen.tsx', import.meta.url)), {
      '../components/AccountLoyalty': { AccountLoyalty: () => null }, '../components/AccountAddressManager': { AccountAddressManager: () => null },
      '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
      '../api-customer': { apiCustomer: { addRecoveryEmail: async (...args: unknown[]) => { calls.push(args); return { delivery: 'SENT' }; }, me: async () => owner } },
    });
    const screen = await mount(VerifiedAccountScreen, { account: owner });
    try {
      await click([...screen.element.querySelectorAll('button')].find(item => item.textContent?.includes('Acesso e recuperação'))!);
      await click(button(screen.element, 'Adicionar e-mail opcional'));
      await input(screen.element.querySelector('input[type="email"]'), 'cliente@example.test');
      const field = screen.element.querySelector<HTMLInputElement>('input[type="password"]')!;
      assert.equal(field.hasAttribute('minlength'), false); assert.equal(field.hasAttribute('maxlength'), false);
      assert.equal(field.required, true); assert.equal(field.getAttribute('pattern'), null);
      for (const invalid of ['1234', '😀'.repeat(4), '♥️♥️', 'a'.repeat(129), '😀'.repeat(129), '♥️'.repeat(64) + 'a']) {
        await input(field, invalid); await click(button(screen.element, 'Adicionar e enviar confirmação'));
        assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /5 a 128 caracteres/);
        assert.deepEqual(calls, []); assert.equal(field.value, invalid);
      }
      await input(field, password); await click(button(screen.element, 'Adicionar e enviar confirmação'));
      assert.deepEqual(calls, [['design', owner.token, 'cliente@example.test', password]]);
      assert.equal(field.value, ''); assert.match(screen.element.textContent!, /Enviamos o link/);
    } finally { await screen.unmount(); }
  }
});

test('profile editing uses the private account phone instead of an unrelated device contact', async () => {
  const contacts: unknown[] = []; const owner = { ...account, phone: '+5521999998888' };
  const shell = { ...shellOf(true), account: owner, updateCustomer: (value: unknown) => contacts.push(value) };
  const { VerifiedAccountScreen } = loadComponent(fileURLToPath(new URL('./screens/VerifiedAccountScreen.tsx', import.meta.url)), {
    '../components/AccountLoyalty': { AccountLoyalty: () => null }, '../components/AccountAddressManager': { AccountAddressManager: () => null },
    '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
    '../api-customer': { apiCustomer: { update: async () => ({ ...owner, name: 'Meu nome' }) } },
  });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await click([...screen.element.querySelectorAll('button')].find(item => item.textContent?.includes('Editar meu nome'))!);
    await input(screen.element.querySelector('input[autocomplete="name"]'), 'Meu nome'); await click(button(screen.element, 'Salvar na minha conta'));
    assert.deepEqual(contacts, [{ name: 'Meu nome', phone: owner.phone }]);
  } finally { await screen.unmount(); }
});

test('the wallet offers optional email setup only for the server email requirement and never as a feature bypass', async () => {
  for (const reason of ['DISABLED', 'EMAIL_VERIFICATION_REQUIRED']) {
    let opened = 0; const shell = { ...shellOf(true), account };
    const { AccountWallet } = loadComponent(fileURLToPath(new URL('./components/AccountWallet.tsx', import.meta.url)), {
      '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
      '../api-wallet': { apiWallet: { list: async () => ({ available: false, reason, cards: [] }) }, walletUnavailable: () => 'Indisponível', walletSaveRejection: () => null },
    });
    const screen = await mount(AccountWallet, { account, onClose: noop, onAddRecoveryEmail: () => opened++ });
    try {
      const setupEmail = button(screen.element, 'Adicionar e-mail para salvar cartões');
      assert.equal(Boolean(setupEmail), reason === 'EMAIL_VERIFICATION_REQUIRED');
      if (setupEmail) { await click(setupEmail); assert.equal(opened, 1); }
      assert.equal(button(screen.element, '+ Novo cartão'), undefined);
    } finally { await screen.unmount(); }
  }
});

test('turning saved cards off preserves removal without exposing a new-card form', async () => {
  const saved = { id: 'saved-provider-card', brand: 'Visa', last4: '4821', expirationMonth: 12, expirationYear: 2030, paymentMethodId: 'visa', issuerId: null, securityCodeLength: 3 };
  let cards = [saved]; const removals: unknown[][] = [];
  const shell = { ...shellOf(true), account };
  Object.assign(shell.store, { onlinePayment: { card: { offered: true, provider: 'mercadopago', publicKey: 'TEST-PUBLIC', maxInstallments: 1, minInstallmentCents: 0 } } });
  const { AccountWallet } = loadComponent(fileURLToPath(new URL('./components/AccountWallet.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
    '../api-wallet': { apiWallet: { list: async () => ({ available: false, reason: 'DISABLED', cards }), remove: async (...args: unknown[]) => { removals.push(args); cards = []; } }, walletUnavailable: () => 'Cartões salvos desativados', walletSaveRejection: () => null },
  });
  const screen = await mount(AccountWallet, { account, onClose: noop });
  try {
    assert.match(screen.element.textContent!, /4821/); assert.equal(button(screen.element, '+ Novo cartão'), undefined);
    await click(button(screen.element, 'Remover')); await click(button(screen.element, 'Remover cartão'));
    assert.equal(removals.length, 1); assert.deepEqual(removals[0].slice(0, 3), ['design', account.token, saved.id]);
    assert.doesNotMatch(screen.element.textContent!, /4821/); assert.equal(button(screen.element, '+ Novo cartão'), undefined);
  } finally { await screen.unmount(); }
});
