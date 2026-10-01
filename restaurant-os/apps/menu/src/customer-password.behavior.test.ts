import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { captureCustomerAction, readCustomerAction } from './state/customer-action.ts';
import { React, act, click, deferred, input, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';
const noop = () => {};
const profile = { token: 'real-password-session-proof', customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2', name: 'Cliente', phoneMasked: '***1234', since: '2026-09-30T12:00:00Z', preferredBranchSlug: null, loyalty: null, addresses: [] };
const button = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
function setup(api: object) {
  const adopted: unknown[] = []; const contacts: any[] = [];
  const shell = { store: { slug: 'design', name: 'Design', capabilities: { customerLogin: true, customerPasswordLogin: true, customerOtpLogin: false }, captcha: { provider: 'turnstile', siteKey: 'fixture' } }, account: null, customer: { phone: '11987654321', name: '', remembered: false, addresses: [] }, paymentOpen: false, back: noop, goTo: noop, toast: noop, setAccount: (value: unknown) => adopted.push(value), updateDeviceProfile: (value: unknown) => contacts.push(value) };
  const { PasswordLogin } = loadComponent(fileURLToPath(new URL('./screens/PasswordLogin.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule, '../api-customer': { apiCustomer: { me: async () => profile, ...api } },
    '../components/CaptchaDialog': { CaptchaDialog: ({ action, onProof }: any) => React.createElement('button', { type: 'button', 'data-action': action, onClick: () => onProof('captcha-proof') }, 'Captcha fixture') },
  });
  return { PasswordLogin, adopted, contacts, shell };
}
test('password login requires credentials and server success; CAPTCHA uses the customer action', async () => {
  let valid = false; const calls: unknown[][] = [];
  const testbed = setup({ loginPassword: async (...args: unknown[]) => { calls.push(args); if (!valid) throw new apiModule.ShopError(401, 'invalid'); return profile; } });
  const screen = await mount(testbed.PasswordLogin);
  try {
    await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123');
    await click(button(screen.element, 'Entrar')); assert.equal(testbed.adopted.length, 0);
    await click(document.querySelector('[data-action="customer-login"]')); assert.equal(testbed.adopted.length, 0); assert.match(screen.element.textContent!, /Telefone ou senha/);
    valid = true; await click(button(screen.element, 'Entrar')); await click(button(document, 'Captcha fixture'));
    assert.equal(testbed.adopted.length, 1); assert.equal((testbed.adopted[0] as any).token, profile.token); assert.equal(calls[0][3], 'captcha-proof');
  } finally { await screen.unmount(); }
});
test('registration records affirmative privacy acceptance and leaves marketing optional and unchecked', async () => {
  const sent: any[] = []; const testbed = setup({ registerPassword: async (_slug: string, body: unknown) => { sent.push(body); return { ...profile, recoveryEmailDelivery: 'UNAVAILABLE' }; } });
  const screen = await mount(testbed.PasswordLogin);
  try {
    await click(button(screen.element, 'Criar uma conta'));
    await input(screen.element.querySelector('[autocomplete="name"]'), 'Cliente'); await input(screen.element.querySelector('[type="email"]'), 'cliente@example.test');
    for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, 'new-password-123');
    const consent = [...screen.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]; assert.ok(consent.every(field => !field.checked));
    await click(button(screen.element, 'Criar minha conta')); assert.equal(sent.length, 0); assert.match(screen.element.textContent!, /aceite o aviso/);
    await click(consent[0]); await click(button(screen.element, 'Criar minha conta')); await click(button(document, 'Captcha fixture'));
    assert.equal(sent.length, 1); assert.equal(sent[0].marketingOptIn, false); assert.equal(sent[0].privacyNoticeVersion, '2026-09-02'); assert.equal(sent[0].captchaToken, 'captcha-proof'); assert.equal(testbed.adopted.length, 1);
  } finally { await screen.unmount(); }
});
test('mail proof is removed from the URL and cannot become a table proof or persisted navigation state', () => {
  const token = 'a'.repeat(43); const location = { pathname: '/pedir/design', search: '?source=email', hash: `#customer-action=reset-password&token=${token}` };
  const calls: unknown[][] = []; const history = { state: { shopDepth: 0 }, replaceState: (...args: unknown[]) => calls.push(args) };
  assert.deepEqual(readCustomerAction(location.hash), { kind: 'reset-password', token });
  assert.deepEqual(captureCustomerAction(location, history as any), { kind: 'reset-password', token });
  assert.deepEqual(calls, [[{ shopDepth: 0 }, '', '/pedir/design?source=email']]);
  assert.equal(readCustomerAction('#mesa=' + token), null); assert.deepEqual(readCustomerAction('#customer-action=verify-email&token=bad'), { kind: 'verify-email', token: null });
});

test('unavailable recovery never claims mail was sent and never adopts an account', async () => {
  const testbed = setup({ forgotPassword: async () => { throw new apiModule.ShopError(503, 'unavailable'); } });
  const screen = await mount(testbed.PasswordLogin);
  try { await click(button(screen.element, 'Esqueci minha senha')); await click(button(screen.element, 'Recuperar acesso')); await click(button(document, 'Captcha fixture'));
    assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /indisponível/); assert.equal(screen.element.querySelector('[role="status"]'), null); assert.equal(testbed.adopted.length, 0);
  } finally { await screen.unmount(); }
});

test('reset uses only the mail proof, clears the password, and requires a new credential login', async () => {
  const calls: unknown[][] = []; const testbed = setup({ resetPassword: async (...args: unknown[]) => { calls.push(args); } });
  const token = 'r'.repeat(43); const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token } });
  try { for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, 'reset-password-123'); await click(button(screen.element, 'Salvar nova senha'));
    assert.deepEqual(calls, [['design', token, 'reset-password-123']]); assert.equal(testbed.adopted.length, 0); assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="password"]')!.value, ''); assert.match(screen.element.textContent!, /Senha atualizada/);
  } finally { await screen.unmount(); }
});

test('an old credential response cannot replace the next account after leaving the screen', async () => {
  const pending = deferred(); const testbed = setup({ loginPassword: () => pending.promise }); const screen = await mount(testbed.PasswordLogin);
  await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123'); await click(button(screen.element, 'Entrar')); await click(button(document, 'Captcha fixture'));
  await screen.unmount(); await act(async () => pending.resolve(profile)); assert.equal(testbed.adopted.length, 0); assert.equal(testbed.contacts.length, 0);
});
