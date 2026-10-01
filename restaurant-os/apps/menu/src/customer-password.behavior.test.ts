import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { captureCustomerAction, readCustomerAction } from './state/customer-action.ts';
import { React, act, click, deferred, input, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';
const noop = () => {};
const profile = { token: 'real-password-session-proof', customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2', name: 'Cliente', phone: '5511987654321', phoneMasked: '***1234', since: '2026-09-30T12:00:00Z', preferredBranchSlug: null, loyalty: null, addresses: [] };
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

test('public password registration, login and reset reject four characters and preserve the upper bound before any request', async () => {
  for (const mode of ['register', 'login', 'reset-password']) {
    for (const password of ['1234', '😀'.repeat(4), '♥️♥️', 'a'.repeat(129), '😀'.repeat(129), '♥️'.repeat(64) + 'a']) {
      const calls: unknown[][] = [];
      const request = async (...args: unknown[]) => { calls.push(args); return profile; };
      const testbed = setup({ registerPassword: request, loginPassword: request, resetPassword: request });
      const screen = await mount(testbed.PasswordLogin, mode === 'reset-password' ? { action: { kind: mode, token: 'r'.repeat(43) } } : {});
      try {
        if (mode === 'register') await click(button(screen.element, 'Criar uma conta'));
        for (const field of screen.element.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
          assert.equal(field.hasAttribute('minlength'), false); assert.equal(field.hasAttribute('maxlength'), false);
          assert.equal(field.required, true); assert.equal(field.getAttribute('pattern'), null);
          await input(field, password);
        }
        await click(button(screen.element, mode === 'register' ? 'Criar minha conta' : mode === 'login' ? 'Entrar' : 'Salvar nova senha'));
        assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /5 a 128 caracteres/);
        assert.deepEqual(calls, []); assert.deepEqual(testbed.adopted, []);
        assert.equal(button(document, 'Captcha fixture'), undefined);
      } finally { await screen.unmount(); }
    }
  }
});

test('five-character public passwords have no composition requirement and reach registration, login and reset unchanged', async () => {
  for (const mode of ['register', 'login', 'reset-password']) {
    for (const password of ['12345', 'abcde', '!!!!!', ' áéí ', '     ', '😀'.repeat(5), '♥️♥️a']) {
      assert.equal(Array.from(password).length, 5);
      const calls: unknown[][] = [];
      const request = async (...args: unknown[]) => { calls.push(args); return profile; };
      const testbed = setup({ registerPassword: request, loginPassword: request, resetPassword: request });
      const screen = await mount(testbed.PasswordLogin, mode === 'reset-password' ? { action: { kind: mode, token: 'r'.repeat(43) } } : {});
      try {
        if (mode === 'register') await click(button(screen.element, 'Criar uma conta'));
        for (const field of screen.element.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
          assert.equal(field.hasAttribute('minlength'), false); assert.equal(field.hasAttribute('maxlength'), false);
          assert.equal(field.required, true); assert.equal(field.getAttribute('pattern'), null);
          await input(field, password);
        }
        assert.equal(screen.element.querySelector('small')!.textContent, 'Mínimo de 5 caracteres.');
        assert.doesNotMatch(screen.element.textContent!, /12 a 128|maiúscula|símbolo obrigatório/i);
        await click(button(screen.element, mode === 'register' ? 'Criar minha conta' : mode === 'login' ? 'Entrar' : 'Salvar nova senha'));
        if (mode !== 'reset-password') {
          assert.deepEqual(calls, []); assert.deepEqual(testbed.adopted, []);
          await click(button(document, 'Captcha fixture'));
        }
        assert.equal(calls.length, 1);
        if (mode === 'register') {
          const body = calls[0][1] as { password: string; captchaToken: string };
          assert.equal(body.password, password); assert.equal(body.captchaToken, 'captcha-proof');
          assert.equal(testbed.adopted.length, 1);
        } else if (mode === 'login') {
          assert.deepEqual(calls[0], ['design', '11987654321', password, 'captcha-proof']);
          assert.equal(testbed.adopted.length, 1);
        } else {
          assert.deepEqual(calls[0], ['design', 'r'.repeat(43), password]);
          assert.deepEqual(testbed.adopted, []); assert.match(screen.element.textContent!, /Senha atualizada/);
        }
        assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="password"]')!.value, '');
        assert.deepEqual(testbed.contacts, []);
      } finally { await screen.unmount(); }
    }
  }
});

test('public password flows accept exactly 128 codepoints without a native UTF16 limit', async () => {
  for (const password of ['a'.repeat(128), '😀'.repeat(128), '♥️'.repeat(64)]) {
    for (const mode of ['register', 'login', 'reset-password']) {
      const calls: unknown[][] = [];
      const request = async (...args: unknown[]) => { calls.push(args); return profile; };
      const testbed = setup({ registerPassword: request, loginPassword: request, resetPassword: request });
      const screen = await mount(testbed.PasswordLogin, mode === 'reset-password' ? { action: { kind: mode, token: 'r'.repeat(43) } } : {});
      try {
        if (mode === 'register') await click(button(screen.element, 'Criar uma conta'));
        for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, password);
        await click(button(screen.element, mode === 'register' ? 'Criar minha conta' : mode === 'login' ? 'Entrar' : 'Salvar nova senha'));
        if (mode !== 'reset-password') await click(button(document, 'Captcha fixture'));
        assert.equal(calls.length, 1);
        assert.equal(mode === 'register' ? (calls[0][1] as { password: string }).password : calls[0][2], password);
      } finally { await screen.unmount(); }
    }
  }
});

test('a five-character password reset still requires the confirmation to match', async () => {
  const calls: unknown[][] = [];
  const testbed = setup({ resetPassword: async (...args: unknown[]) => { calls.push(args); } });
  const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token: 'r'.repeat(43) } });
  try {
    const fields = screen.element.querySelectorAll('input[type="password"]');
    await input(fields[0], '12345'); await input(fields[1], '54321');
    await click(button(screen.element, 'Salvar nova senha'));
    assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /duas senhas precisam ser iguais/);
    assert.deepEqual(calls, []); assert.deepEqual(testbed.adopted, []);
    await input(fields[1], '12345'); await click(button(screen.element, 'Salvar nova senha'));
    assert.deepEqual(calls, [['design', 'r'.repeat(43), '12345']]); assert.deepEqual(testbed.adopted, []);
  } finally { await screen.unmount(); }
});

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
test('phone/password signup records a presented notice without inventing consent or inheriting device identity', async () => {
  const sent: any[] = []; const testbed = setup({ registerPassword: async (_slug: string, body: unknown) => { sent.push(body); return { ...profile, name: null }; }, me: async () => ({ ...profile, name: null }) });
  testbed.shell.customer.name = 'Outra pessoa neste aparelho';
  const screen = await mount(testbed.PasswordLogin);
  try {
    await click(button(screen.element, 'Criar uma conta'));
    assert.equal(screen.element.querySelector('[autocomplete="name"]'), null);
    assert.equal(screen.element.querySelector('[type="email"]'), null);
    assert.equal(screen.element.querySelectorAll('input[type="password"]').length, 1);
    for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, 'new-password-123');
    const optional = [...screen.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]; assert.equal(optional.length, 1); assert.equal(optional[0].checked, false);
    assert.doesNotMatch(screen.element.textContent!, /Li e aceito/);
    await click(button(screen.element, 'Criar minha conta')); await click(button(document, 'Captcha fixture'));
    assert.equal(sent.length, 1); assert.equal(sent[0].marketingOptIn, false); assert.equal(sent[0].privacyNoticePresentedVersion, '2026-09-02'); assert.equal('privacyNoticeVersion' in sent[0], false); assert.equal(sent[0].captchaToken, 'captcha-proof'); assert.equal(testbed.adopted.length, 1);
    assert.equal('email' in sent[0], false); assert.equal('name' in sent[0], false);
    assert.equal((testbed.adopted[0] as any).name, null); assert.deepEqual(testbed.contacts, []);
  } finally { await screen.unmount(); }
});

test('the checkout return callback only receives a server-authenticated session and owns navigation', async () => {
  const approved: unknown[] = []; const navigations: unknown[] = []; const pending = deferred();
  const testbed = setup({ loginPassword: () => pending.promise });
  testbed.shell.goTo = (...args: unknown[]) => { navigations.push(args); };
  const screen = await mount(testbed.PasswordLogin, { onAuthenticated: (session: unknown) => approved.push(session), allowVisitor: false, checkoutEntry: true });
  try {
    assert.equal(button(screen.element, 'Continuar como visitante'), undefined); assert.match(screen.element.textContent!, /concluir o pedido/);
    await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123');
    await click(button(screen.element, 'Entrar')); await click(button(document, 'Captcha fixture'));
    assert.deepEqual(approved, []); assert.deepEqual(navigations, []);
    await act(async () => pending.resolve(profile));
    assert.equal(approved.length, 1); assert.equal((approved[0] as any).token, profile.token);
    assert.deepEqual(navigations, []); assert.deepEqual(testbed.contacts, []);
  } finally { await screen.unmount(); }
});

test('login or registration with a failed profile read retries only the profile and preserves persistent authority before payment', async () => {
  for (const registering of [false, true]) {
    let authentications = 0, profileReads = 0;
    const completed: any[] = [];
    const session = { ...profile, name: null, phone: undefined, persistent: true, csrfToken: 'fixture-csrf-session-proof-123', sessionExpiresAt: '2026-10-02T10:00:00Z' };
    const authenticate = async () => { authentications += 1; return session; };
    const retry = deferred();
    const testbed = setup({ loginPassword: authenticate, registerPassword: authenticate,
      me: async () => { profileReads += 1; if (profileReads === 1) throw new apiModule.ShopError(503, 'temporarily unavailable'); return retry.promise; } });
    const screen = await mount(testbed.PasswordLogin, { onAuthenticated: (value: unknown) => completed.push(value), allowVisitor: false, checkoutEntry: true });
    try {
      if (registering) await click(button(screen.element, 'Criar uma conta'));
      await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123');
      await click(button(screen.element, registering ? 'Criar minha conta' : 'Entrar'));
      await click(button(document, 'Captcha fixture'));
      assert.equal(authentications, 1); assert.equal(profileReads, 1);
      assert.deepEqual(completed, []); assert.deepEqual(testbed.adopted, []); assert.deepEqual(testbed.contacts, []);
      assert.match(screen.element.textContent!, /acesso foi confirmado/i);
      assert.equal(screen.element.querySelector('input[type="password"]'), null);
      assert.equal(screen.element.querySelector('input[type="tel"]'), null);
      await click(button(screen.element, 'Carregar minha conta'));
      assert.equal(authentications, 1); assert.equal(profileReads, 2);
      assert.equal(button(document, 'Captcha fixture'), undefined);
      assert.deepEqual(completed, []); assert.deepEqual(testbed.adopted, []);
      await act(async () => retry.resolve({ ...profile, name: null, addresses: [{ id: 'verified-address' }] }));
      assert.equal(completed.length, 1); assert.equal(testbed.adopted.length, 1);
      assert.equal(completed[0].phone, profile.phone); assert.equal(completed[0].name, null);
      assert.equal(completed[0].persistent, true); assert.equal(completed[0].csrfToken, session.csrfToken);
      assert.equal(completed[0].sessionExpiresAt, session.sessionExpiresAt);
      assert.deepEqual(completed[0].addresses, [{ id: 'verified-address' }]);
      assert.deepEqual(testbed.contacts, []); assert.equal(authentications, 1);
    } finally { await screen.unmount(); }
  }
});

test('a missing canonical phone or mismatched account in the profile cannot complete password login', async () => {
  for (const invalid of [{ ...profile, phone: undefined }, { ...profile, phone: 'invalid' }, { ...profile, customerContextRef: 'account:v1:77777777-1111-4111-8111-111111111111' }]) {
    const completed: unknown[] = [];
    const testbed = setup({ loginPassword: async () => profile, me: async () => invalid });
    const screen = await mount(testbed.PasswordLogin, { onAuthenticated: (value: unknown) => completed.push(value), allowVisitor: false });
    try {
      await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123');
      await click(button(screen.element, 'Entrar')); await click(button(document, 'Captcha fixture'));
      assert.deepEqual(completed, []); assert.deepEqual(testbed.adopted, []);
      assert.ok(button(screen.element, 'Carregar minha conta'));
    } finally { await screen.unmount(); }
  }
});

test('expired profile proof returns to login and a late retried profile cannot adopt an account after leaving', async () => {
  let reads = 0;
  const delayed = deferred();
  const testbed = setup({ loginPassword: async () => profile, me: async () => { reads += 1; if (reads === 1) throw new apiModule.ShopError(401, 'expired'); if (reads === 2) throw new apiModule.ShopError(503, 'temporarily unavailable'); return delayed.promise; } });
  const screen = await mount(testbed.PasswordLogin, { allowVisitor: false });
  try {
    await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123');
    await click(button(screen.element, 'Entrar')); await click(button(document, 'Captcha fixture'));
    assert.match(screen.element.textContent!, /acesso expirou/i);
    assert.equal((screen.element.querySelector('input[type="password"]') as HTMLInputElement).value, '');
    assert.equal(button(screen.element, 'Carregar minha conta'), undefined);
    await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123');
    await click(button(screen.element, 'Entrar')); await click(button(document, 'Captcha fixture'));
    await click(button(screen.element, 'Carregar minha conta'));
  } finally { await screen.unmount(); }
  await act(async () => delayed.resolve(profile));
  assert.deepEqual(testbed.adopted, []); assert.deepEqual(testbed.contacts, []);
});

test('unavailable required login does not offer a guest escape or claim the account is authenticated', async () => {
  const testbed = setup({ loginPassword: async () => { throw new apiModule.ShopError(503, 'unavailable'); } });
  const screen = await mount(testbed.PasswordLogin, { allowVisitor: false, checkoutEntry: true });
  try {
    await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123');
    await click(button(screen.element, 'Entrar')); await click(button(document, 'Captcha fixture'));
    assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /sacola continua guardada/);
    assert.doesNotMatch(screen.element.textContent!, /continuar.*visitante/i); assert.deepEqual(testbed.adopted, []);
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
