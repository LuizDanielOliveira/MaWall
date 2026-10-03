import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { captureCustomerAction, readCustomerAction } from './state/customer-action.ts';
import { PASSWORD_TOO_COMMON_MESSAGE } from './state/password-rules.ts';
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

test('login keeps accepting any five-character password, the weak ones included, with no composition requirement', async () => {
  // X7 (02/10/2026): quem ja tem uma senha fraca precisa conseguir ENTRAR para
  // troca-la — o espelho da regra so roda no cadastro e na senha nova.
  for (const password of ['12345', 'abcde', '!!!!!', ' áéí ', '     ', '😀'.repeat(5), '♥️♥️a']) {
    assert.equal(Array.from(password).length, 5);
    const calls: unknown[][] = [];
    const request = async (...args: unknown[]) => { calls.push(args); return profile; };
    const testbed = setup({ loginPassword: request });
    const screen = await mount(testbed.PasswordLogin, {});
    try {
      const field = screen.element.querySelector<HTMLInputElement>('input[type="password"]')!;
      assert.equal(field.hasAttribute('minlength'), false); assert.equal(field.hasAttribute('maxlength'), false);
      assert.equal(field.required, true); assert.equal(field.getAttribute('pattern'), null);
      await input(field, password);
      assert.equal(screen.element.querySelector('small')!.textContent, 'Mínimo de 5 caracteres.');
      assert.doesNotMatch(screen.element.textContent!, /12 a 128|maiúscula|símbolo obrigatório/i);
      await click(button(screen.element, 'Entrar'));
      assert.deepEqual(calls, []); assert.deepEqual(testbed.adopted, []);
      await click(button(document, 'Captcha fixture'));
      assert.deepEqual(calls, [['design', '11987654321', password, 'captcha-proof']]);
      assert.equal(testbed.adopted.length, 1);
      assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="password"]')?.value ?? '', '');
      assert.deepEqual(testbed.contacts, []);
    } finally { await screen.unmount(); }
  }
});

test('registration and a new password refuse the cheap weak cases before CAPTCHA and network, with the API copy', async () => {
  for (const mode of ['register', 'reset-password']) {
    for (const password of ['12345', '54321', 'abcde', '!!!!!', '     ', '😀'.repeat(5), '11987654321', '(11) 98765-4321', '987654321']) {
      const calls: unknown[][] = [];
      const request = async (...args: unknown[]) => { calls.push(args); return profile; };
      const testbed = setup({ registerPassword: request, loginPassword: request, resetPassword: request });
      const screen = await mount(testbed.PasswordLogin, mode === 'reset-password' ? { action: { kind: mode, token: 'r'.repeat(43) } } : {});
      try {
        if (mode === 'register') await click(button(screen.element, 'Criar uma conta'));
        for (const field of screen.element.querySelectorAll<HTMLInputElement>('input[type="password"]')) await input(field, password);
        await click(button(screen.element, mode === 'register' ? 'Criar minha conta' : 'Salvar nova senha'));
        assert.equal(screen.element.querySelector('[role="alert"]')!.textContent, PASSWORD_TOO_COMMON_MESSAGE, `${mode}: ${password}`);
        assert.deepEqual(calls, []); assert.deepEqual(testbed.adopted, []);
        assert.equal(button(document, 'Captcha fixture'), undefined);
      } finally { await screen.unmount(); }
    }
  }
});

test('registration and a new password accept five characters outside the cheap cases, with no composition requirement', async () => {
  for (const mode of ['register', 'reset-password']) {
    for (const password of [' áéí ', '♥️♥️a', 'gato7', 'Az9!k', 'casa1']) {
      assert.equal(Array.from(password).length, 5);
      const calls: unknown[][] = [];
      const request = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]); return profile; };
      const testbed = setup({ registerPassword: request('register'), loginPassword: request('login'), resetPassword: request('reset') });
      const screen = await mount(testbed.PasswordLogin, mode === 'reset-password' ? { action: { kind: mode, token: 'r'.repeat(43) } } : {});
      try {
        if (mode === 'register') await click(button(screen.element, 'Criar uma conta'));
        for (const field of screen.element.querySelectorAll<HTMLInputElement>('input[type="password"]')) await input(field, password);
        await click(button(screen.element, mode === 'register' ? 'Criar minha conta' : 'Salvar nova senha'));
        assert.deepEqual(calls, []); assert.deepEqual(testbed.adopted, []);
        await click(button(document, 'Captcha fixture'));
        if (mode === 'register') {
          assert.equal(calls.length, 1); assert.equal(calls[0][0], 'register');
          const body = calls[0][2] as { password: string; captchaToken: string };
          assert.equal(body.password, password); assert.equal(body.captchaToken, 'captcha-proof');
        } else {
          // A senha nova e a entrada saem do MESMO toque: troca pelo link e
          // entra com o telefone e a senha que a pessoa acabou de digitar.
          assert.deepEqual(calls, [['reset', 'design', 'r'.repeat(43), password], ['login', 'design', '11987654321', password, 'captcha-proof']]);
        }
        assert.equal(testbed.adopted.length, 1);
        assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="password"]')?.value ?? '', '');
        assert.deepEqual(testbed.contacts, []);
      } finally { await screen.unmount(); }
    }
  }
});

test('public password flows accept exactly 128 codepoints without a native UTF16 limit', async () => {
  for (const password of ['ab'.repeat(64), '😀a'.repeat(64), '♥️'.repeat(64)]) {
    for (const mode of ['register', 'login', 'reset-password']) {
      const calls: unknown[][] = [];
      const request = async (...args: unknown[]) => { calls.push(args); return profile; };
      const testbed = setup({ registerPassword: request, loginPassword: request, resetPassword: request });
      const screen = await mount(testbed.PasswordLogin, mode === 'reset-password' ? { action: { kind: mode, token: 'r'.repeat(43) } } : {});
      try {
        if (mode === 'register') await click(button(screen.element, 'Criar uma conta'));
        for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, password);
        await click(button(screen.element, mode === 'register' ? 'Criar minha conta' : mode === 'login' ? 'Entrar' : 'Salvar nova senha'));
        await click(button(document, 'Captcha fixture'));
        assert.ok(calls.length >= 1);
        assert.equal(mode === 'register' ? (calls[0][1] as { password: string }).password : calls[0][2], password);
      } finally { await screen.unmount(); }
    }
  }
});

test('a five-character password reset still requires the confirmation to match', async () => {
  const calls: unknown[][] = [];
  const testbed = setup({ resetPassword: async (...args: unknown[]) => { calls.push(args); }, loginPassword: async () => profile });
  const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token: 'r'.repeat(43) } });
  try {
    const fields = screen.element.querySelectorAll('input[type="password"]');
    await input(fields[0], 'gato7'); await input(fields[1], 'gato8');
    await click(button(screen.element, 'Salvar nova senha'));
    assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /duas senhas precisam ser iguais/);
    assert.deepEqual(calls, []); assert.deepEqual(testbed.adopted, []);
    await input(fields[1], 'gato7'); await click(button(screen.element, 'Salvar nova senha')); await click(button(document, 'Captcha fixture'));
    assert.deepEqual(calls, [['design', 'r'.repeat(43), 'gato7']]); assert.equal(testbed.adopted.length, 1);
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
    assert.equal(sent.length, 1); assert.equal(sent[0].marketingOptIn, false); assert.equal(sent[0].privacyNoticePresentedVersion, '2026-10-02'); assert.equal('privacyNoticeVersion' in sent[0], false); assert.equal(sent[0].captchaToken, 'captcha-proof'); assert.equal(testbed.adopted.length, 1);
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
      assert.match(screen.element.textContent!, /Acesso confirmado, mas a conta não carregou/);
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

test('the store reset link #redefinir= is a one-time reset proof, removed from the URL before anything else', () => {
  // Contrato c1 (X9, 02/10/2026): o atendente gera no painel um link de UMA
  // vez para quem esqueceu a senha e nao tem e-mail. Mesmo token, mesma rota de
  // troca; o fragmento nunca vai a servidor e sai da barra na hora.
  const token = 'Zx_9-'.repeat(9).slice(0, 43);
  const location = { pathname: '/pedir/design', search: '', hash: `#redefinir=${token}` };
  const calls: unknown[][] = []; const history = { state: null, replaceState: (...args: unknown[]) => calls.push(args) };
  // `store: true`: o link veio da LOJA, e a saida de um link vencido e pedir outro a ela (UX da R1, M4).
  assert.deepEqual(readCustomerAction(location.hash), { kind: 'reset-password', token, store: true });
  assert.deepEqual(captureCustomerAction(location, history as any), { kind: 'reset-password', token, store: true });
  assert.deepEqual(calls, [[null, '', '/pedir/design']]);
  // Token torto vira link invalido (a tela diz "peca um novo"), nunca um envio.
  assert.deepEqual(readCustomerAction('#redefinir=curto'), { kind: 'reset-password', token: null, store: true });
  assert.deepEqual(readCustomerAction('#redefinir='), { kind: 'reset-password', token: null, store: true });
});

test('unavailable recovery never claims mail was sent and never adopts an account', async () => {
  const testbed = setup({ forgotPassword: async () => { throw new apiModule.ShopError(503, 'unavailable'); } });
  const screen = await mount(testbed.PasswordLogin);
  try { await click(button(screen.element, 'Esqueci minha senha')); await click(button(screen.element, 'Enviar link para o e-mail')); await click(button(document, 'Captcha fixture'));
    assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /indisponível/); assert.equal(screen.element.querySelector('[role="status"]'), null); assert.equal(testbed.adopted.length, 0);
  } finally { await screen.unmount(); }
});

test('forgot password without e-mail: "Fale com a loja" offers WhatsApp for a mobile store phone, with the account phone in the message', async () => {
  const testbed = setup({});
  (testbed.shell.store as any).contactPhone = '(11) 98888-7777';
  const screen = await mount(testbed.PasswordLogin);
  try {
    await click(button(screen.element, 'Esqueci minha senha'));
    const help = screen.element.querySelector('.shop-entry__help')!;
    assert.match(help.textContent!, /Não tem e-mail na conta\?/);
    assert.match(help.textContent!, /pontos, pedidos e endereços continuam na conta/);
    const whatsapp = help.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]')!;
    assert.ok(whatsapp, 'celular publicado vira WhatsApp');
    const url = new URL(whatsapp.href);
    assert.equal(url.pathname, '/5511988887777');
    assert.match(url.searchParams.get('text')!, /Esqueci a senha da minha conta na loja online da Design/);
    assert.match(url.searchParams.get('text')!, /Meu celular é \(11\) 98765-4321/);
    assert.equal(whatsapp.target, '_blank'); assert.match(whatsapp.rel, /noopener/);
    assert.ok(help.querySelector('a[href="tel:+5511988887777"]'), 'e ligar continua possivel');
  } finally { await screen.unmount(); }
});

test('forgot password: a landline store phone offers only the call, and no phone at all says where to go', async () => {
  for (const [contactPhone, expectWhatsApp, expectCall] of [['(11) 4002-8922', false, true], [null, false, false]] as const) {
    const testbed = setup({});
    (testbed.shell.store as any).contactPhone = contactPhone;
    const screen = await mount(testbed.PasswordLogin);
    try {
      await click(button(screen.element, 'Esqueci minha senha'));
      const help = screen.element.querySelector('.shop-entry__help')!;
      assert.equal(Boolean(help.querySelector('a[href^="https://wa.me/"]')), expectWhatsApp);
      assert.equal(Boolean(help.querySelector('a[href^="tel:"]')), expectCall);
      // UX da R1, m3: sem telefone, a tela diz ONDE ir — o balcao, com o endereco quando ha.
      if (!contactPhone) assert.match(help.textContent!, /Procure o atendimento no balcão da loja\./);
    } finally { await screen.unmount(); }
  }
});

test('the server list refusal (PASSWORD_TOO_COMMON) shows the server sentence, not a generic error', async () => {
  const sentence = 'Essa senha está entre as mais usadas. Escolha outra.';
  const testbed = setup({ registerPassword: async () => { throw new apiModule.ShopError(422, sentence, null, 'validation', 'CUSTOMER_PASSWORD_TOO_COMMON', null, sentence); } });
  const screen = await mount(testbed.PasswordLogin);
  try {
    await click(button(screen.element, 'Criar uma conta'));
    await input(screen.element.querySelector('input[type="password"]'), 'senha123');
    await click(button(screen.element, 'Criar minha conta')); await click(button(document, 'Captcha fixture'));
    assert.equal(screen.element.querySelector('[role="alert"]')!.textContent, sentence);
    assert.deepEqual(testbed.adopted, []);
  } finally { await screen.unmount(); }
});

test('reset by link sets the new password and signs in on the same tap; sessions elsewhere are the server\'s to revoke', async () => {
  const calls: unknown[][] = []; const toasts: unknown[][] = []; const navigations: unknown[][] = [];
  const testbed = setup({ resetPassword: async (...args: unknown[]) => { calls.push(['reset', ...args]); }, loginPassword: async (...args: unknown[]) => { calls.push(['login', ...args]); return profile; } });
  (testbed.shell as any).toast = (...args: unknown[]) => toasts.push(args);
  (testbed.shell as any).goTo = (...args: unknown[]) => navigations.push(args);
  const token = 'r'.repeat(43); const consumed: unknown[] = [];
  const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token }, onActionConsumed: () => consumed.push(true) });
  try {
    assert.match(screen.element.textContent!, /pontos, pedidos e endereços continuam na conta/);
    assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="tel"]')!.value, '(11) 98765-4321');
    for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, 'reset-password-123');
    await click(button(screen.element, 'Salvar nova senha'));
    assert.deepEqual(calls, [], 'nada sai antes do CAPTCHA da entrada');
    await click(button(document, 'Captcha fixture'));
    assert.deepEqual(calls, [['reset', 'design', token, 'reset-password-123'], ['login', 'design', '11987654321', 'reset-password-123', 'captcha-proof']]);
    assert.equal(testbed.adopted.length, 1); assert.equal((testbed.adopted[0] as any).token, profile.token);
    assert.ok(consumed.length >= 1, 'o link de uso unico sai da memoria da tela');
    assert.match(String(toasts.at(-1)?.[1]), /Senha nova salva\. Você já está conectado/);
    assert.deepEqual(navigations.at(-1), [{ step: 'account' }, { replace: true }]);
  } finally { await screen.unmount(); }
});

test('reset that worked but whose sign-in failed never asks for a new link: it returns to Entrar with the phone kept', async () => {
  const calls: unknown[][] = [];
  const testbed = setup({ resetPassword: async (...args: unknown[]) => { calls.push(['reset', ...args]); }, loginPassword: async () => { throw new apiModule.ShopError(401, 'invalid'); } });
  const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token: 'r'.repeat(43) } });
  try {
    for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, 'reset-password-123');
    await click(button(screen.element, 'Salvar nova senha')); await click(button(document, 'Captcha fixture'));
    assert.equal(calls.length, 1); assert.deepEqual(testbed.adopted, []);
    assert.match(screen.element.querySelector('[role="status"]')!.textContent!, /Senha atualizada\. Confira o telefone da conta/);
    assert.equal(screen.element.querySelector('[role="alert"]'), null);
    assert.ok(button(screen.element, 'Entrar'), 'volta ao Entrar');
    assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="tel"]')!.value, '(11) 98765-4321');
    assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="password"]')!.value, '');
  } finally { await screen.unmount(); }
});

test('reset without a configured CAPTCHA only sets the password and asks for a normal sign-in', async () => {
  const calls: unknown[][] = [];
  const testbed = setup({ resetPassword: async (...args: unknown[]) => { calls.push(args); } });
  (testbed.shell.store as any).captcha = null;
  const token = 'r'.repeat(43); const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token } });
  try { for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, 'reset-password-123'); await click(button(screen.element, 'Salvar nova senha'));
    assert.deepEqual(calls, [['design', token, 'reset-password-123']]); assert.equal(testbed.adopted.length, 0); assert.equal(screen.element.querySelector<HTMLInputElement>('input[type="password"]')!.value, ''); assert.match(screen.element.textContent!, /Senha atualizada/);
  } finally { await screen.unmount(); }
});

/*
 * O LINK DE SENHA NOVA QUE NAO VALE MAIS (revisao de UX da R1, M4): dura 30
 * minutos e serve uma vez. Antes era beco: mandava pedir "pelo e-mail" a quem
 * veio da loja (e nao tem e-mail) e o botao principal repetia a falha.
 */
test('an expired link from the STORE says so, drops the form and offers the store WhatsApp with a ready message', async () => {
  const calls: unknown[][] = [];
  const testbed = setup({ resetPassword: async (...args: unknown[]) => { calls.push(args); throw new apiModule.ShopError(400, 'invalid', null, 'validation', 'CUSTOMER_AUTH_TOKEN_INVALID'); }, loginPassword: async () => profile });
  (testbed.shell.store as any).contactPhone = '(11) 98888-7777';
  const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token: 'r'.repeat(43), store: true } });
  try {
    for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, 'reset-password-123');
    await click(button(screen.element, 'Salvar nova senha')); await click(button(document, 'Captcha fixture'));
    assert.equal(calls.length, 1);
    assert.equal(screen.element.querySelector('h1')!.textContent, 'Este link não vale mais');
    assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /dura 30 minutos e só pode ser usado uma vez\. Peça um novo à loja/);
    assert.doesNotMatch(screen.element.textContent!, /pelo e-mail/);
    assert.equal(button(screen.element, 'Salvar nova senha'), undefined, 'o botao que falharia de novo some');
    assert.equal(screen.element.querySelector('input[type="password"]'), null);
    const help = screen.element.querySelector('.shop-entry__help')!;
    const whatsapp = help.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]')!;
    assert.match(new URL(whatsapp.href).searchParams.get('text')!, /O link para criar a senha nova da minha conta na loja online da Design expirou\. Meu celular é \(11\) 98765-4321\. Pode me enviar outro\?/);
    assert.equal(help.querySelector('a[href^="tel:"]')!.textContent, 'Ligar para a loja');
    assert.deepEqual(testbed.adopted, []);
  } finally { await screen.unmount(); }
});

test('an expired link from the E-MAIL points to "Esqueci minha senha"; a truncated link is recognized on arrival', async () => {
  const testbed = setup({ resetPassword: async () => { throw new apiModule.ShopError(400, 'invalid'); } });
  const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token: 'r'.repeat(43) } });
  try {
    for (const field of screen.element.querySelectorAll('input[type="password"]')) await input(field, 'reset-password-123');
    await click(button(screen.element, 'Salvar nova senha')); await click(button(document, 'Captcha fixture'));
    assert.match(screen.element.querySelector('[role="alert"]')!.textContent!, /Peça outro em “Esqueci minha senha”/);
    assert.equal(screen.element.querySelector('.shop-entry__help'), null);
    await click(button(screen.element, 'Pedir outro link por e-mail'));
    assert.equal(screen.element.querySelector('h1')!.textContent, 'Recupere sua senha');
  } finally { await screen.unmount(); }
  // Link truncado da loja: a tela ja chega dizendo o que houve, sem pedir celular nem duas senhas.
  const calls: unknown[][] = [];
  const truncated = setup({ resetPassword: async (...args: unknown[]) => { calls.push(args); } });
  const arrival = await mount(truncated.PasswordLogin, { action: { kind: 'reset-password', token: null, store: true } });
  try {
    assert.equal(arrival.element.querySelector('h1')!.textContent, 'Este link não vale mais');
    assert.equal(arrival.element.querySelector('input'), null);
    assert.ok(arrival.element.querySelector('.shop-entry__help'));
    assert.deepEqual(calls, []);
  } finally { await arrival.unmount(); }
});

test('Voltar on the reset screen goes to the menu without spending the one-time link (UX m11)', async () => {
  const navigations: unknown[][] = []; const consumed: unknown[] = [];
  const testbed = setup({});
  (testbed.shell as any).goTo = (...args: unknown[]) => navigations.push(args);
  const screen = await mount(testbed.PasswordLogin, { action: { kind: 'reset-password', token: 'r'.repeat(43), store: true }, onActionConsumed: () => consumed.push(true) });
  try {
    await click(screen.element.querySelector('.shop-entry__back')!);
    assert.deepEqual(navigations, [[{ step: 'menu' }]]);
    assert.deepEqual(consumed, [], 'o link continua na memoria para quando a pessoa voltar');
  } finally { await screen.unmount(); }
});

test('the password error sits under the field, marks it invalid and takes the focus; new passwords say what to avoid (UX m1/m2)', async () => {
  const testbed = setup({});
  const screen = await mount(testbed.PasswordLogin);
  try {
    await click(button(screen.element, 'Criar uma conta'));
    assert.equal(document.activeElement, screen.element.querySelector('h1'), 'a troca de modo leva o foco ao titulo novo');
    const field = screen.element.querySelector<HTMLInputElement>('input[type="password"]')!;
    assert.equal(field.parentElement!.querySelector('small')!.textContent, 'Mínimo de 5 caracteres. Evite 12345 e o seu telefone.');
    await input(field, '12345');
    await click(button(screen.element, 'Criar minha conta'));
    const error = screen.element.querySelector('#entry-password-error')!;
    assert.equal(error.textContent, PASSWORD_TOO_COMMON_MESSAGE);
    assert.equal(field.getAttribute('aria-invalid'), 'true');
    assert.equal(field.getAttribute('aria-describedby'), 'entry-password-error');
    assert.equal(field.parentElement!.nextElementSibling, error, 'colado ao campo, e nao depois do aviso e da caixa de novidades');
    assert.equal(document.activeElement, field);
  } finally { await screen.unmount(); }
});

test('an old credential response cannot replace the next account after leaving the screen', async () => {
  const pending = deferred(); const testbed = setup({ loginPassword: () => pending.promise }); const screen = await mount(testbed.PasswordLogin);
  await input(screen.element.querySelector('input[type="password"]'), 'correct-password-123'); await click(button(screen.element, 'Entrar')); await click(button(document, 'Captcha fixture'));
  await screen.unmount(); await act(async () => pending.resolve(profile)); assert.equal(testbed.adopted.length, 0); assert.equal(testbed.contacts.length, 0);
});
