import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { act, click, input, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

/**
 * CONTA → PRIVACIDADE (aviso 2026-10-02, contratos c2 e c5, 02/10/2026).
 *
 * O aviso novo promete duas coisas que a tela tem de cumprir no lugar exato
 * que ele cita: "Voce pode desmarcar [as novidades] quando quiser, em Conta →
 * Privacidade" e "em Conta → Privacidade → Excluir minha conta". Estes testes
 * provam o caminho, a palavra digitada antes de apagar, as saidas que a API
 * declara (POST /me/erase, sem Idempotency-Key: a idempotencia e o CAS da
 * lapide) e o que acontece no aparelho depois (sessao fora, dados locais
 * apagados, cardapio).
 */

const noop = () => {};
const account = { token: 'verified-session-proof-one', customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2', name: 'Cliente', phoneMasked: '***1234', since: '2026-09-30T12:00:00Z', preferredBranchSlug: null, loyalty: { points: 340, level: null, nextReward: null }, addresses: [], marketingOptIn: false };
const buttonIn = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((item) => item.textContent?.trim() === text);

function setup(api: object, overrides: { account?: object; paymentOpen?: boolean; param?: string } = {}) {
  const events: unknown[][] = [];
  const owner = { ...account, ...overrides.account };
  const shell = {
    store: { slug: 'design', name: 'Design', addressLabel: 'Rua A, 1', contactPhone: '(11) 4002-8922', currency: 'BRL', locale: 'pt-BR', timezone: 'America/Sao_Paulo', fulfillment: { delivery: true }, capabilities: { customerLogin: true, customerPasswordLogin: true } },
    customer: { name: '', phone: '11987654321', remembered: false, addresses: [] }, cart: { count: 0 }, account: owner, paymentOpen: overrides.paymentOpen === true,
    route: { step: 'account', param: overrides.param },
    setAccount: (value: unknown) => events.push(['setAccount', value]), updateDeviceProfile: noop, updateCustomer: noop,
    forgetDeviceProfile: () => events.push(['forgetDeviceProfile']), back: noop, goTo: (...args: unknown[]) => events.push(['goTo', ...args]),
    toast: (...args: unknown[]) => events.push(['toast', ...args]), logoutAccount: async () => { events.push(['logout']); },
    notificationsEnabled: true, setNotificationsEnabled: noop,
  };
  const { VerifiedAccountScreen } = loadComponent(fileURLToPath(new URL('./screens/VerifiedAccountScreen.tsx', import.meta.url)), {
    '../components/AccountLoyalty': { AccountLoyalty: () => null }, '../components/AccountAddressManager': { AccountAddressManager: () => null },
    '../state/shop-shell': { useShopShell: () => shell }, '../api': apiModule,
    '../api-customer': { apiCustomer: { me: async () => owner, ...api } },
  });
  return { VerifiedAccountScreen, owner, events };
}

async function openPrivacy(screen: { element: HTMLElement }) {
  const row = [...screen.element.querySelectorAll('button')].find((item) => item.textContent?.includes('Seus dados, novidades e excluir conta'));
  assert.ok(row, 'a linha Privacidade existe na conta');
  await click(row);
}

test('Conta → Privacidade reune as novidades, o aviso inteiro e a saida "Excluir minha conta"', async () => {
  const { VerifiedAccountScreen, owner } = setup({});
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    const text = document.body.textContent!;
    assert.match(text, /Novidades e promoções/);
    assert.match(text, /Quero receber novidades e promoções desta loja\./);
    assert.match(text, /Quem cuida dos seus dados/);
    assert.match(text, /Versão deste aviso: 2026-10-02\./);
    assert.ok(buttonIn(document, 'Excluir minha conta'));
    // Sem mudar a escolha, nao ha o que salvar.
    assert.equal(buttonIn(document, 'Salvar escolha'), undefined);
  } finally { await screen.unmount(); }
});

test('D5: opt-in guardado com telefone nao verificado diz o fato, sem pedir o que nao existe (m7)', async () => {
  const { VerifiedAccountScreen, owner } = setup({}, { account: { marketingOptIn: true, marketingOptInUsable: false } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    assert.match(document.body.textContent!, /Enquanto o telefone não for confirmado, a loja não envia novidades\./);
  } finally { await screen.unmount(); }
  // API anterior (sem o campo): a tela nao afirma nada.
  const legacy = setup({}, { account: { marketingOptIn: true } });
  const again = await mount(legacy.VerifiedAccountScreen, { account: legacy.owner });
  try {
    await openPrivacy(again);
    assert.doesNotMatch(document.body.textContent!, /telefone não for confirmado/);
  } finally { await again.unmount(); }
});

/*
 * M5 (UX da R1): a escolha salva fica no PROPRIO bloco, escrita a partir do
 * que o servidor gravou — sem toast (o toast prometia novidades justamente a
 * conta que a D5 impede de receber) — e o foco volta para a caixa.
 */
test('salvar as novidades responde no proprio bloco, pela resposta do servidor, e devolve o foco a caixa', async () => {
  for (const [saved, expected] of [
    [{ marketingOptIn: true, marketingOptInUsable: true }, 'Escolha salva. Você vai receber novidades desta loja.'],
    [{ marketingOptIn: true, marketingOptInUsable: false }, 'Escolha salva. Enquanto o telefone não for confirmado, a loja não envia novidades.'],
  ] as const) {
    const updates: unknown[][] = [];
    const { VerifiedAccountScreen, owner, events } = setup({ update: async (...args: unknown[]) => { updates.push(args); return { ...account, ...saved }; } });
    const screen = await mount(VerifiedAccountScreen, { account: owner });
    try {
      await openPrivacy(screen);
      const box = document.querySelector<HTMLInputElement>('.shop-account__consent input[type="checkbox"]')!;
      await click(box);
      await click(buttonIn(document, 'Salvar escolha'));
      await act(async () => { await new Promise((done) => requestAnimationFrame(() => done(null))); });
      assert.equal(updates.length, 1);
      assert.deepEqual(updates[0].slice(0, 3), ['design', account.token, { marketingOptIn: true }]);
      assert.match(String(updates[0][3]), /\S{8,}/);
      assert.equal(document.querySelector('.shop-account__consent [role="status"]')!.textContent, expected);
      assert.equal(events.some(([kind]) => kind === 'toast'), false, 'sem toast flutuando sobre o aviso');
      assert.equal(document.activeElement, box);
    } finally { await screen.unmount(); }
  }
  // Desmarcar tambem responde no lugar.
  const { VerifiedAccountScreen, owner } = setup({ update: async () => ({ ...account, marketingOptIn: false }) }, { account: { marketingOptIn: true, marketingOptInUsable: true } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    await click(document.querySelector('.shop-account__consent input[type="checkbox"]'));
    await click(buttonIn(document, 'Salvar escolha'));
    assert.equal(document.querySelector('.shop-account__consent [role="status"]')!.textContent, 'Escolha salva. Você não vai mais receber novidades.');
  } finally { await screen.unmount(); }
});

test('Excluir minha conta: diz o que se perde, pede EXCLUIR, manda a palavra digitada, apaga uma vez e devolve o aparelho limpo', async () => {
  const deletes: unknown[][] = [];
  const { VerifiedAccountScreen, owner, events } = setup({ eraseAccount: async (...args: unknown[]) => { deletes.push(args); } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    await click(buttonIn(document, 'Excluir minha conta'));
    const sheet = document.querySelector('.shop-account__erase-sheet')!;
    assert.match(sheet.textContent!, /Isso não pode ser desfeito\./);
    assert.match(sheet.textContent!, /pontos do Clube — hoje você tem 340 pontos/);
    assert.match(sheet.textContent!, /pedidos já feitos continuam com a loja pelo prazo da obrigação fiscal/);
    assert.equal(sheet.querySelector('.shop-account__erase-word')!.textContent, 'EXCLUIR');
    // Conta do CODIGO (sem senha): so a palavra.
    assert.equal(sheet.querySelector('input[type="password"]'), null);
    const confirm = () => [...sheet.querySelectorAll<HTMLButtonElement>('button.is-danger')][0]!;
    assert.equal(confirm().getAttribute('aria-disabled'), 'true', 'sem a palavra, o botao nao apaga nada');
    await click(confirm());
    assert.equal(deletes.length, 0);
    await input(sheet.querySelector('input'), 'excluir ');
    assert.equal(confirm().getAttribute('aria-disabled'), null, 'a palavra vale sem caixa e sem espaco nas pontas');
    await click(confirm());
    assert.equal(deletes.length, 1);
    // A palavra DIGITADA viaja (seguranca m1); sem senha, sem segundo campo; sem chave de comando.
    assert.deepEqual(deletes[0], ['design', account.token, 'excluir ', undefined]);
    assert.deepEqual(events.map(([kind]) => kind), ['logout', 'setAccount', 'forgetDeviceProfile', 'toast', 'goTo']);
    assert.deepEqual(events[1], ['setAccount', null]);
    assert.match(String(events[3][2]), /Sua conta foi excluída/);
    assert.deepEqual(events[4], ['goTo', { step: 'menu' }, { replace: true }]);
  } finally { await screen.unmount(); }
});

test('m1 (seguranca): a conta de SENHA confirma a senha atual; a senha errada volta como frase sob os campos', async () => {
  const deletes: unknown[][] = [];
  const coded = (status: number, code: string) => new apiModule.ShopError(status, code, null, 'validation', code);
  let fail = true;
  const { VerifiedAccountScreen, owner, events } = setup({ eraseAccount: async (...args: unknown[]) => { deletes.push(args); if (fail) throw coded(400, 'CUSTOMER_ERASURE_PASSWORD_MISMATCH'); } }, { account: { hasPassword: true } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    await click(buttonIn(document, 'Excluir minha conta'));
    const sheet = document.querySelector('.shop-account__erase-sheet')!;
    const confirm = sheet.querySelector<HTMLButtonElement>('button.is-danger')!;
    await input(sheet.querySelector('input'), 'EXCLUIR');
    assert.equal(confirm.getAttribute('aria-disabled'), 'true', 'falta a senha atual');
    await input(sheet.querySelector('input[type="password"]'), 'senha-errada');
    await click(confirm);
    assert.deepEqual(deletes[0], ['design', account.token, 'EXCLUIR', 'senha-errada']);
    const error = sheet.querySelector('#erase-error')!;
    assert.equal(error.textContent, 'A senha não confere. Digite a senha atual da conta.');
    assert.equal(error.className, 'shop-field__error');
    assert.equal(sheet.querySelector<HTMLInputElement>('input[type="password"]')!.value, '', 'a senha recusada sai do campo');
    assert.deepEqual(events, []);
    fail = false;
    await input(sheet.querySelector('input[type="password"]'), 'senha-certa');
    await click(confirm);
    assert.deepEqual(deletes[1], ['design', account.token, 'EXCLUIR', 'senha-certa']);
    assert.ok(events.some(([kind]) => kind === 'forgetDeviceProfile'));
  } finally { await screen.unmount(); }
});

test('falha na exclusao nao mexe no aparelho nem afirma o que nao sabe; a nova tentativa chama de novo', async () => {
  let calls = 0; let fail = true;
  const { VerifiedAccountScreen, owner, events } = setup({ eraseAccount: async () => { calls += 1; if (fail) throw new apiModule.ShopError(0, 'network'); } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    await click(buttonIn(document, 'Excluir minha conta'));
    const sheet = document.querySelector('.shop-account__erase-sheet')!;
    await input(sheet.querySelector('input'), 'EXCLUIR');
    await click(sheet.querySelector('button.is-danger'));
    // Rede caida: a resposta pode ter se perdido DEPOIS da lapide, entao a
    // tela nao promete "nada foi apagado".
    assert.match(sheet.textContent!, /Não foi possível concluir agora\. Tente de novo em instantes\./);
    assert.doesNotMatch(sheet.textContent!, /Nada foi apagado/);
    assert.deepEqual(events, [], 'nem sessao, nem dados locais, nem navegacao');
    fail = false;
    await click(sheet.querySelector('button.is-danger'));
    assert.equal(calls, 2);
    assert.ok(events.some(([kind]) => kind === 'forgetDeviceProfile'));
  } finally { await screen.unmount(); }
});

async function eraseWith(failure: InstanceType<typeof apiModule.ShopError>) {
  const { VerifiedAccountScreen, owner, events } = setup({ eraseAccount: async () => { throw failure; } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    await click(buttonIn(document, 'Excluir minha conta'));
    const sheet = document.querySelector('.shop-account__erase-sheet')!;
    await input(sheet.querySelector('input'), 'EXCLUIR');
    await click(sheet.querySelector('button.is-danger'));
    return { text: sheet.textContent!, events };
  } finally { await screen.unmount(); }
}

test('as saidas que a API declara viram a frase certa, e so a conta ja excluida limpa o aparelho', async () => {
  const coded = (status: number, code: string) => new apiModule.ShopError(status, code, null, 'validation', code);
  // API sem a rota (404, loja publicada antes da API) e retencao legal: so a
  // loja resolve — a tela manda para Ajuda e contato em vez de fingir.
  for (const failure of [new apiModule.ShopError(404, 'not found'), coded(409, 'CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD')]) {
    const { text, events } = await eraseWith(failure);
    assert.match(text, /Não foi possível excluir pela loja agora\. Peça à loja em Ajuda e contato\./);
    assert.deepEqual(events, []);
  }
  const inFlight = await eraseWith(coded(409, 'CUSTOMER_ERASURE_ORDER_IN_FLIGHT'));
  assert.match(inFlight.text, /Você tem um pedido em andamento\. Espere ele terminar e tente de novo\./);
  assert.deepEqual(inFlight.events, []);
  // 401: pode ser a sessao que a propria exclusao revogou (resposta perdida).
  const revoked = await eraseWith(new apiModule.ShopError(401, 'unauthorized'));
  assert.match(revoked.text, /Não conseguimos confirmar a exclusão\./);
  assert.deepEqual(revoked.events, []);
  // Ja excluida (a tentativa anterior chegou la): e o que a pessoa pediu.
  const erased = await eraseWith(coded(409, 'CUSTOMER_ACCOUNT_ALREADY_ERASED'));
  assert.deepEqual(erased.events.map(([kind]) => kind), ['logout', 'setAccount', 'forgetDeviceProfile', 'toast', 'goTo']);
});

/*
 * M3 (UX da R1): o erro da exclusao sai sob o campo, em tinta de erro, o foco
 * fica no botao (aria-disabled, nao disabled) e o erro NAO vaza para a folha
 * Privacidade nem para a tela da conta.
 */
test('o erro da exclusao fica na folha dela: sob o campo, com o foco no botao, e some ao voltar', async () => {
  const coded = (status: number, code: string) => new apiModule.ShopError(status, code, null, 'validation', code);
  const { VerifiedAccountScreen, owner } = setup({ eraseAccount: async () => { throw coded(409, 'CUSTOMER_ERASURE_ORDER_IN_FLIGHT'); } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    await click(buttonIn(document, 'Excluir minha conta'));
    const sheet = document.querySelector('.shop-account__erase-sheet')!;
    await input(sheet.querySelector('input'), 'EXCLUIR');
    const confirm = sheet.querySelector<HTMLButtonElement>('button.is-danger')!;
    confirm.focus();
    await click(confirm);
    const error = sheet.querySelector('#erase-error')!;
    assert.equal(error.getAttribute('role'), 'alert');
    assert.equal(error.className, 'shop-field__error');
    assert.equal(sheet.querySelector('input')!.getAttribute('aria-describedby'), 'erase-error');
    assert.equal(confirm.disabled, false, 'o botao nunca fica disabled: o foco nao cai no <body>');
    assert.equal(document.activeElement, confirm);
    assert.equal(document.querySelectorAll('[role="alert"]').length, 1, 'uma voz so, e nao a folha e a conta');
    await click(buttonIn(document, 'Manter minha conta')!);
    assert.ok(document.querySelector('.shop-account__consent'), 'voltou a Privacidade');
    assert.doesNotMatch(document.body.textContent!, /pedido em andamento/, 'o erro nao vaza para o bloco de novidades');
    assert.equal(buttonIn(document, 'Manter minha conta'), undefined);
  } finally { await screen.unmount(); }
});

test('a saida segura "Manter minha conta" e forte e neutra (m8)', async () => {
  const { VerifiedAccountScreen, owner } = setup({});
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    await click(buttonIn(document, 'Excluir minha conta'));
    assert.equal(buttonIn(document, 'Manter minha conta')!.className, 'shop-action is-ink');
  } finally { await screen.unmount(); }
});

test('com pedido em andamento a exclusao fica fechada', async () => {
  const { VerifiedAccountScreen, owner } = setup({ eraseAccount: async () => { throw new Error('must not run'); } }, { paymentOpen: true });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await openPrivacy(screen);
    const open = buttonIn(document, 'Excluir minha conta')!;
    assert.equal(open.disabled, true);
  } finally { await screen.unmount(); }
});

test('o convite pos-pedido abre direto o FORMULARIO do e-mail (param recuperar) e so entao conta como atendido', async () => {
  window.localStorage.clear();
  const { VerifiedAccountScreen, owner } = setup({}, { param: 'recuperar', account: { recoveryEmailMasked: null } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    await act(async () => {});
    assert.match(document.body.textContent!, /Esta conta não tem e-mail de recuperação/);
    assert.ok(document.querySelector('input[type="email"]'), 'sem o toque a mais em "Adicionar e-mail opcional" (m4)');
    assert.equal(buttonIn(document, 'Adicionar e-mail opcional'), undefined);
    assert.equal(window.localStorage.getItem(`shop:recovery-email-nudge:v1:${owner.customerContextRef}`), '1');
  } finally { await screen.unmount(); }
});

test('M2 (seguranca): a senha que veio de um link da loja aparece em Acesso e recuperacao', async () => {
  const { VerifiedAccountScreen, owner } = setup({}, { account: { passwordResetByStoreAt: '2026-10-02T18:40:00.000Z' } });
  const screen = await mount(VerifiedAccountScreen, { account: owner });
  try {
    const row = [...screen.element.querySelectorAll('button')].find((item) => item.textContent?.includes('Acesso e recuperação'))!;
    assert.match(row.textContent!, /Senha redefinida pela loja em 02\/10, 15:40/);
    await click(row);
    assert.match(document.body.textContent!, /Senha redefinida pela loja em 02\/10, 15:40\. Se não foi você que pediu, fale com a loja\./);
  } finally { await screen.unmount(); }
});
