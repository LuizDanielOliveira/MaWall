import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ShopError, newClientRequestId } from './api.ts';
import { act, click, input, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const noop = () => {};
let shell: Record<string, any>;
const stubs = { '../state/shop-shell': { useShopShell: () => shell }, '../api': { ShopError, newClientRequestId } };
const { NotificationBanner } = loadComponent(fileURLToPath(new URL('./components/NotificationBanner.tsx', import.meta.url)), stubs);
function resetShell() { shell = { account: null, notify: noop, notification: null, modal: null, paymentOpen: false, dismissNotification: noop, notificationsEnabled: true, setNotificationsEnabled: (enabled: boolean) => { shell.notificationsEnabled = enabled; } }; }
const store = { slug: 'order-experience', name: 'Filial Centro', currency: 'BRL', locale: 'pt-BR', timezone: 'America/Sao_Paulo', addressLabel: 'Balcão Centro', contactPhone: null, capabilities: { reviews: true }, tracking: { showsItems: true, showsMap: false, showsCourier: false } };
function view(step = 'ENTREGUE', token = 'experience-order') {
  return { slug: store.slug, token, store, step, fulfillment: 'PICKUP', tracked: { journeyStep: step, fulfillment: 'PICKUP', totalCents: 3200, placedAt: '2026-10-01T12:00:00Z', serverNow: '2026-10-01T12:30:00Z', items: [], paymentStatus: null, promisedWindow: null, awaitingPayment: false }, totalCents: 3200, displayCode: '#123', paymentStatus: null, onlineMethod: null, awaitingPayment: false, scheduledAt: null, online: true, checking: false, trackError: null, updatedAt: Date.parse('2026-10-01T12:30:00Z'), serverNowMs: Date.parse('2026-10-01T12:30:00Z'), title: 'Pedido recebido', body: 'A loja confirmou seu pedido', canCancel: false, newOrderBlocked: false, onHome: noop, onNewOrder: noop, onOpenCancel: noop, onRate: noop, onBackFromRate: noop, onReviewed: noop };
}

test('tracking exposes the real local notification preference without claiming external delivery', async () => {
  resetShell();
  const { TrackingScreen } = loadComponent(fileURLToPath(new URL('./screens/TrackingScreen.tsx', import.meta.url)), { ...stubs, '../api-review': { reviewApi: { receivedEligibility: async () => ({ canReview: false, review: null }) } } });
  const props = { view: view('EM_PREPARO') };
  const screen = await mount(TrackingScreen, props);
  try {
    const toggle = screen.element.querySelector('[role="switch"]');
    assert.equal(toggle?.getAttribute('aria-checked'), 'true');
    // Uma linha a 360 px desde 03/10/2026 (pedido do dono): o aviso so vale com
    // a pagina aberta — nada de SMS nem WhatsApp.
    assert.match(toggle?.textContent ?? '', /Avisos do pedido.*com esta página aberta/);
    assert.doesNotMatch(toggle?.textContent ?? '', /SMS|WhatsApp|celular/);
    await click(toggle); await screen.render(props);
    assert.equal(screen.element.querySelector('[role="switch"]')?.getAttribute('aria-checked'), 'false');
    await click(screen.element.querySelector('[role="switch"]')); await screen.render(props);
    assert.equal(screen.element.querySelector('[role="switch"]')?.getAttribute('aria-checked'), 'true');
    await screen.render({ view: view('ENTREGUE') });
    assert.equal(screen.element.querySelector('[role="switch"]'), null, 'completed orders do not offer future status notifications');
  } finally { await screen.unmount(); }
});

test('notification timeout pauses while focused and disappears under sheets or payment', async () => {
  resetShell(); shell.notification = { id: 1, title: 'Em preparo', text: 'A cozinha recebeu o pedido' };
  const timers = new Map<number, () => void>(); let sequence = 50000;
  const nativeSet = window.setTimeout, nativeClear = window.clearTimeout;
  window.setTimeout = ((handler: () => void, delay?: number) => { if (delay === 6000) { const id = ++sequence; timers.set(id, handler); return id; } return nativeSet.call(window, handler, delay); }) as typeof window.setTimeout;
  window.clearTimeout = ((id: number) => { if (timers.has(id)) timers.delete(id); else nativeClear.call(window, id); }) as typeof window.clearTimeout;
  let closed = 0; shell.dismissNotification = () => { closed++; };
  const screen = await mount(NotificationBanner);
  try {
    assert.equal(timers.size, 1);
    const close = screen.element.querySelector('button') as HTMLButtonElement;
    await act(async () => close.focus());
    assert.equal(timers.size, 0, 'keyboard focus must not disappear on a timed dismissal');
    await act(async () => close.blur());
    assert.equal(timers.size, 1);
    await act(async () => { [...timers.values()][0](); }); assert.equal(closed, 1);
    shell.modal = { kind: 'product' }; await screen.render({});
    assert.equal(screen.element.querySelector('[role="status"]'), null);
    shell.modal = null; shell.paymentOpen = true; await screen.render({});
    assert.equal(screen.element.querySelector('[role="status"]'), null);
    shell.paymentOpen = false; await screen.render({});
    assert.match(screen.element.textContent ?? '', /Em preparo/);
  } finally { await screen.unmount(); window.setTimeout = nativeSet; window.clearTimeout = nativeClear; }
});

test('reopening a received review shows its actual stars without submitting again or inventing points', async () => {
  resetShell(); let submits = 0;
  const { RateScreen } = loadComponent(fileURLToPath(new URL('./screens/RateScreen.tsx', import.meta.url)), { ...stubs, '../api-review': { reviewApi: { receivedEligibility: async () => ({ canReview: false, review: { rating: 4 } }), submit: async () => { submits++; throw Error('must not resubmit'); } } } });
  const screen = await mount(RateScreen, { view: view() });
  try {
    assert.equal(screen.element.querySelector('.shop-rate__receipt')?.getAttribute('aria-label'), 'Sua avaliação: 4 de 5 estrelas');
    assert.equal(screen.element.querySelectorAll('.shop-rate__receipt .is-selected').length, 4);
    assert.doesNotMatch(screen.element.textContent ?? '', /\+20|pontos/);
    assert.equal(submits, 0);
  } finally { await screen.unmount(); }
});

test('review failure keeps the same rating, payload and idempotency key on explicit retry', async () => {
  resetShell(); const attempts: any[] = []; let reviewed = 0;
  const { RateScreen } = loadComponent(fileURLToPath(new URL('./screens/RateScreen.tsx', import.meta.url)), { ...stubs, '../api-review': { reviewApi: { receivedEligibility: async () => ({ canReview: true, review: null }), submit: async (_slug: string, _token: string, attempt: any) => { attempts.push(attempt); if (attempts.length === 1) throw Error('lost response'); return { rating: attempt.body.rating, tags: attempt.body.tags, thanksPoints: 0 }; } } } });
  const screen = await mount(RateScreen, { view: { ...view('ENTREGUE', 'review-retry'), onReviewed: () => { reviewed++; } } });
  try {
    await click(screen.element.querySelector('input[value="5"]'));
    await input(screen.element.querySelector('textarea'), 'Comida chegou quentinha');
    await act(async () => { screen.element.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(attempts.length, 1);
    assert.equal((screen.element.querySelector('textarea') as HTMLTextAreaElement).disabled, true);
    assert.match(screen.element.textContent ?? '', /Mantivemos a avaliação/);
    await act(async () => { screen.element.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(attempts.length, 2); assert.deepEqual(attempts[0], attempts[1]);
    assert.equal(attempts[1].body.rating, 5); assert.equal(attempts[1].body.comment, 'Comida chegou quentinha');
    assert.equal(reviewed, 1);
    assert.equal(screen.element.querySelector('.shop-rate__receipt')?.getAttribute('aria-label'), 'Sua avaliação: 5 de 5 estrelas');
  } finally { await screen.unmount(); }
});

test('reopening a completed review restores only its actual credited bonus', async () => {
  resetShell(); shell.account = { id: 'own-account' }; let submits = 0;
  const { RateScreen } = loadComponent(fileURLToPath(new URL('./screens/RateScreen.tsx', import.meta.url)), { ...stubs, '../api-review': { reviewApi: { receivedEligibility: async () => ({ canReview: false, review: { rating: 5, thanksPoints: 17 } }), submit: async () => { submits++; throw Error('must not resubmit'); } } } });
  const screen = await mount(RateScreen, { view: view('ENTREGUE', 'review-recovered-bonus') });
  try {
    assert.match(screen.element.querySelector('.shop-rate__points')?.textContent ?? '', /17/);
    assert.doesNotMatch(screen.element.textContent ?? '', /\+20/);
    assert.equal(submits, 0);
  } finally { await screen.unmount(); }
});

test('X9: depois do pedido, a conta sem e-mail ganha UM convite opcional para recuperar a senha — dispensavel e nunca de novo', async () => {
  const owner = { token: 'session-proof', customerContextRef: 'account:v1:aaaaaaaa-1111-4111-8111-111111111111', recoveryEmailMasked: null };
  const navigations: unknown[][] = [];
  const { TrackingScreen } = loadComponent(fileURLToPath(new URL('./screens/TrackingScreen.tsx', import.meta.url)), { ...stubs, '../api-review': { reviewApi: { receivedEligibility: async () => ({ canReview: false, review: null }) } } });
  const passwordStore = { ...store, capabilities: { ...store.capabilities, customerPasswordLogin: true } };
  const justPlaced = { ...view('EM_PREPARO', 'nudge-order'), store: passwordStore, paymentLabel: 'Dinheiro na retirada' };
  window.localStorage.removeItem(`shop:recovery-email-nudge:v1:${owner.customerContextRef}`);
  // Link reaberto (sem `paymentLabel`, que so existe na memoria de quem acabou de pedir): nada.
  resetShell(); shell.account = owner; shell.goTo = (...args: unknown[]) => navigations.push(args);
  let screen = await mount(TrackingScreen, { view: { ...justPlaced, paymentLabel: null } });
  try { assert.equal(screen.element.querySelector('.shop-order__nudge'), null); } finally { await screen.unmount(); }
  // Visitante: nada. Conta com e-mail: nada.
  for (const account of [null, { ...owner, recoveryEmailMasked: 'c***@example.test' }]) {
    resetShell(); shell.account = account;
    screen = await mount(TrackingScreen, { view: justPlaced });
    try { assert.equal(screen.element.querySelector('.shop-order__nudge'), null); } finally { await screen.unmount(); }
  }
  /*
   * Revisoes da R1+R2 (UX M2 e pagamento m-D): sem o pedido CONFIRMADO pelo
   * acompanhamento (o envio ainda trava a navegacao, o botao seria morto), com
   * o Pix por pagar ou com o desafio do banco aberto (tocar tiraria a pessoa
   * do pagamento), o convite espera.
   */
  resetShell(); shell.account = owner;
  for (const waiting of [{ tracked: null }, { awaitingPayment: true }, { challengeContent: 'desafio do banco' }]) {
    screen = await mount(TrackingScreen, { view: { ...justPlaced, ...waiting } });
    try { assert.equal(screen.element.querySelector('.shop-order__nudge'), null, JSON.stringify(waiting)); } finally { await screen.unmount(); }
  }
  // Conta por senha, sem e-mail, que ACABOU de pedir: o convite, com as duas saidas.
  resetShell(); shell.account = owner; shell.goTo = (...args: unknown[]) => navigations.push(args);
  screen = await mount(TrackingScreen, { view: justPlaced });
  try {
    const nudge = screen.element.querySelector('.shop-order__nudge')!;
    assert.match(nudge.textContent!, /Proteja o acesso à sua conta/);
    assert.match(nudge.textContent!, /É opcional\./);
    assert.doesNotMatch(nudge.textContent!, /só serve para isso/, 'a folha tambem fala em salvar cartoes (m4)');
    await click([...nudge.querySelectorAll('button')].find((item) => item.textContent === 'Adicionar e-mail'));
    assert.deepEqual(navigations, [[{ step: 'account', param: 'recuperar' }]]);
    // O toque sozinho nao grava "atendido": quem grava e a conta quando abre
    // a folha do e-mail (`VerifiedAccountScreen`, M2).
    assert.equal(window.localStorage.getItem(`shop:recovery-email-nudge:v1:${owner.customerContextRef}`), null);
  } finally { await screen.unmount(); }
  // Ja respondido neste aparelho (a conta abriu o e-mail, ou "Agora nao"): nunca mais.
  window.localStorage.setItem(`shop:recovery-email-nudge:v1:${owner.customerContextRef}`, '1');
  screen = await mount(TrackingScreen, { view: justPlaced });
  try { assert.equal(screen.element.querySelector('.shop-order__nudge'), null); } finally { await screen.unmount(); }
  window.localStorage.removeItem(`shop:recovery-email-nudge:v1:${owner.customerContextRef}`);
  screen = await mount(TrackingScreen, { view: justPlaced });
  try {
    await click([...screen.element.querySelectorAll('.shop-order__nudge button')].find((item) => item.textContent === 'Agora não'));
    assert.equal(screen.element.querySelector('.shop-order__nudge'), null);
    assert.equal(window.localStorage.getItem(`shop:recovery-email-nudge:v1:${owner.customerContextRef}`), '1');
  } finally { await screen.unmount(); window.localStorage.removeItem(`shop:recovery-email-nudge:v1:${owner.customerContextRef}`); }
});

/*
 * O ACOMPANHAMENTO DO CARTAO RECUSADO (onda R4, contrato k2; revisao de
 * pagamento da R3, N4). O desfecho fala do cartao e nao da loja, o motivo do
 * ticket nao se repete e nada promete preparo. CORRECOES DA R4 (revisao de UX
 * da R4, M2 e m4): a saida grande e "Pedir de novo" (um pedido NOVO com os
 * itens deste) sempre que o App a oferece, com ou sem Pix; sem os itens no
 * aparelho, a saida grande e "Fazer outro pedido" — nunca mais so o link
 * pequeno; e o pedido morto nao oferece compartilhar, copiar nem cancelar.
 * Quem decide que o pedido foi recusado e o `DoneScreen` (`view.refused`).
 */
test('cartao recusado: titulo do cartao, sem motivo repetido nem prazo, e o pedido de novo com ou sem os itens (R4)', async () => {
  resetShell();
  const { TrackingScreen } = loadComponent(fileURLToPath(new URL('./screens/TrackingScreen.tsx', import.meta.url)), { ...stubs, '../api-review': { reviewApi: { receivedEligibility: async () => ({ canReview: false, review: null }) } } });
  let retries = 0;
  const refused = (onReorder: (() => void) | null, body = 'Nada foi cobrado. Peça de novo com Pix ou outro cartão.') => {
    const base = view('RECUSADO');
    return { ...base, paymentStatus: 'CARD_REFUSED', refused: true, onlineMethod: 'CARD', title: 'Cartão recusado', body,
      tracked: { ...base.tracked, rejectReason: 'Pagamento com cartão recusado. Nada foi cobrado.', paymentStatus: 'CARD_REFUSED' }, onReorder, shareActions: null };
  };
  const screen = await mount(TrackingScreen, { view: refused(() => { retries++; }) });
  try {
    const ending = screen.element.querySelector('.shop-order__ending');
    assert.match(ending?.textContent ?? '', /^Cartão recusadoNada foi cobrado\. Peça de novo com Pix ou outro cartão\.$/);
    assert.doesNotMatch(screen.element.textContent ?? '', /Pagamento com cartão recusado|prazo de pagamento|Avisos do pedido/);
    const cta = screen.element.querySelector('.shop-order__footer .shop-order__cta');
    assert.equal(cta?.textContent, 'Pedir de novo');
    await click(cta);
    assert.equal(retries, 1);
    // Com os itens, o pedido novo do zero continua como segunda saida.
    assert.ok([...screen.element.querySelectorAll('.shop-order__footer .shop-order__cancel')].some((button) => /Fazer outro pedido/.test(button.textContent ?? '')));
    // Sem Pix na filial: a frase so fala do cartao e nada no rodape diz Pix.
    await screen.render({ view: refused(() => { retries++; }, 'Nada foi cobrado. Peça de novo com outro cartão.') });
    assert.doesNotMatch(screen.element.textContent ?? '', /Pix/);
    assert.equal(screen.element.querySelector('.shop-order__footer .shop-order__cta')?.textContent, 'Pedir de novo');
    // Sem os itens no aparelho: a saida GRANDE e "Fazer outro pedido", uma vez so.
    await screen.render({ view: refused(null) });
    const footer = screen.element.querySelector('.shop-order__footer');
    assert.equal(footer?.querySelector('.shop-order__cta')?.textContent, 'Fazer outro pedido');
    assert.equal([...(footer?.querySelectorAll('button') ?? [])].filter((button) => /Fazer outro pedido/.test(button.textContent ?? '')).length, 1);
    assert.doesNotMatch(screen.element.textContent ?? '', /Cancelar pedido|Compartilhar|Copiar link/);
  } finally { await screen.unmount(); }
});
