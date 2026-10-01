import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { trackedOrderResponseV1 } from './public-response-schemas.ts';
import type { JourneyStep, Store, TrackedOrder } from './api.ts';
import type { OrderViewModel } from './state/order-view.ts';
import { act, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const { TrackingScreen } = loadComponent(fileURLToPath(new URL('./screens/TrackingScreen.tsx', import.meta.url)), {
  '../api-review': { reviewApi: { receivedEligibility: () => { throw Error('Reviews are disabled in this fixture'); } } },
  '../state/shop-shell': { useShopShell: () => ({ notify: (title: string, text: string) => notifications.push({ title, text }), notification: null, modal: null, paymentOpen: false, dismissNotification: () => {} }) },
});
const notifications: Array<{ title: string; text: string }> = [];
const store = { slug: 'table-proof', name: 'Filial de prova', locale: 'pt-BR', currency: 'BRL', timezone: 'America/Sao_Paulo',
  addressLabel: 'Retire no balcão da Rua 12', contactPhone: null, capabilities: { reviews: false },
  tracking: { showsItems: true, showsCourier: true, showsMap: true } } as Store;
const noop = () => {};
window.matchMedia = (media: string) => ({ media, matches: true, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: () => true });
function parseFresh(step: JourneyStep, tableLabel: string | null = 'Mesa 12'): TrackedOrder {
  // Same additive DTO emitted for DINE_IN: legacy fulfillment stays PICKUP.
  // Parsing a fresh JSON document models the response after in-memory state is lost.
  return trackedOrderResponseV1.parse(JSON.parse(JSON.stringify({ journeyStep: step, fulfillment: 'PICKUP', serviceMode: 'TABLE', tableLabel,
    totalCents: 3200, placedAt: '2026-09-30T12:00:00Z', serverNow: '2026-09-30T12:15:00Z',
    rejectReason: null, paymentStatus: null, promisedWindow: null, awaitingPayment: false, displayCode: '#12', scheduledFor: null,
    acceptedAt: '2026-09-30T12:03:00Z', readyAt: '2026-09-30T12:20:00Z', dispatchedAt: null, deliveredAt: step === 'ENTREGUE' ? '2026-09-30T12:30:00Z' : null,
    items: [{ name: 'Sanduíche', quantity: 1, unitCents: 3200 }], courier: null, mapImageUrl: null, deliveryCode: null,
  })));
}
function viewOf(tracked: TrackedOrder): OrderViewModel {
  return { slug: store.slug, token: 'tracked-table-token', store, tracked, step: tracked.journeyStep, fulfillment: tracked.fulfillment,
    totalCents: tracked.totalCents, displayCode: tracked.displayCode ?? null, placedAt: tracked.placedAt, scheduledAt: tracked.scheduledFor ?? null,
    paymentStatus: tracked.paymentStatus, onlineMethod: null, awaitingPayment: tracked.awaitingPayment ?? false, secondsLeft: null,
    online: true, checking: false, trackError: null, updatedAt: Date.parse(tracked.serverNow), serverNowMs: Date.parse(tracked.serverNow),
    title: 'Retire no balcão', body: 'Pedido da retirada', financialNote: null, pixCode: null, paymentContent: null, challengeContent: null,
    cancelDialog: null, shareActions: null, canCancel: false, newOrderBlocked: false, refresh: async () => {},
    onHome: noop, onNewOrder: noop, onOpenCancel: noop, onRate: noop, onBackFromRate: noop, onReviewed: noop };
}

test('fresh TABLE DTO renders its real table and all four service journey groups', async () => {
  // Tracking intentionally does not expose paymentIntent. The real App browser
  // probe covers each in-person intent; this regression covers its received DTO.
  for (const [step, title] of [['PENDING_REVIEW', 'Aguardando a loja confirmar'], ['EM_PREPARO', 'Em preparo'], ['PRONTO', 'Pronto para servir'], ['ENTREGUE', 'Servido']] as const) {
      const screen = await mount(TrackingScreen, { view: viewOf(parseFresh(step)) });
      try {
        assert.equal(screen.element.querySelector('.shop-order__eta-hint')?.textContent, title);
        assert.equal(screen.element.querySelector('.shop-order__address')?.textContent, 'Na mesa · Mesa 12');
        assert.doesNotMatch(screen.element.textContent ?? '', /Retire no balcão|Pronto para retirar|Retirado|Mapa da entrega|entregador/);
        assert.equal(screen.element.querySelectorAll('.shop-order__timeline li').length, 4);
        assert.equal(screen.element.querySelectorAll('.shop-order__courier, .shop-order__delivery-code, .shop-order__map').length, 0);
      } finally { await screen.unmount(); }
  }
});

test('TABLE suppresses unrelated delivery payload and does not invent a missing table label', async () => {
  const tracked = parseFresh('SAIU_PARA_ENTREGA', null);
  tracked.courier = { firstName: 'Entregador de outro modo', vehicle: 'Moto' };
  tracked.deliveryCode = '123456'; tracked.mapImageUrl = 'https://api.mapbox.com/unused.png';
  const screen = await mount(TrackingScreen, { view: viewOf(tracked) });
  try {
    assert.equal(screen.element.querySelector('.shop-order__address')?.textContent, 'Pedido na mesa');
    assert.equal(screen.element.querySelector('.shop-order__eta-hint')?.textContent, 'Pedido na mesa');
    assert.doesNotMatch(screen.element.textContent ?? '', /Retire|entregador|Entregador|123456|Moto/);
    assert.equal(screen.element.querySelectorAll('.shop-order__courier, .shop-order__delivery-code, .shop-order__map').length, 0);
  } finally { await screen.unmount(); }
});

test('TABLE does not replace authoritative rejection or pending-payment title', async () => {
  for (const step of ['RECUSADO', 'PENDING_REVIEW'] as const) {
    const view = { ...viewOf(parseFresh(step)), title: step === 'RECUSADO' ? 'Pedido recusado' : 'Falta o pagamento', awaitingPayment: step === 'PENDING_REVIEW' };
    const screen = await mount(TrackingScreen, { view });
    try { assert.match(screen.element.textContent ?? '', new RegExp(view.title)); }
    finally { await screen.unmount(); }
  }
});

test('notifications report only new authoritative stages, never initial/F5, regression or another token', async () => {
  notifications.length = 0;
  const screen = await mount(TrackingScreen, { view: viewOf(parseFresh('PENDING_REVIEW')) });
  try {
    assert.deepEqual(notifications, []);
    await screen.render({ view: viewOf(parseFresh('ACEITO')) });
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].title, 'Em preparo');
    await screen.render({ view: viewOf(parseFresh('EM_PREPARO')) });
    await screen.render({ view: { ...viewOf(parseFresh('EM_PREPARO')), body: 'A mesma etapa com nova previsão' } });
    await screen.render({ view: viewOf(parseFresh('PENDING_REVIEW')) });
    assert.equal(notifications.length, 1, 'same visual stage, repeated response and late response are silent');
    await screen.render({ view: viewOf(parseFresh('PRONTO')) });
    assert.equal(notifications.length, 2);
    assert.equal(notifications[1].title, 'Pronto para servir');
    await screen.render({ view: viewOf(parseFresh('ENTREGUE')) });
    assert.equal(notifications.length, 3);
    assert.equal(notifications[2].title, 'Servido');
    await screen.render({ view: { ...viewOf(parseFresh('ENTREGUE')), token: 'another-tracking-token' } });
    assert.equal(notifications.length, 3, 'a different token begins with its received projection');
  } finally { await screen.unmount(); }
  const reopened = await mount(TrackingScreen, { view: viewOf(parseFresh('ENTREGUE')) });
  try { assert.equal(notifications.length, 3, 'F5/remount never replays the last stage'); }
  finally { await reopened.unmount(); }
});

test('server total stays visible when the branch does not publish items', async () => {
  const view = viewOf(parseFresh('EM_PREPARO'));
  const screen = await mount(TrackingScreen, { view: { ...view, store: { ...store, tracking: { ...store.tracking!, showsItems: false } } } });
  try {
    assert.match(screen.element.querySelector('.shop-order__total')?.textContent ?? '', /Total do pedido.*32,00/);
    assert.equal(screen.element.querySelector('.shop-order__items ul'), null);
  } finally { await screen.unmount(); }
});

test('tracking displays the received payment method without claiming payment or inferring it after F5', async () => {
  const view = { ...viewOf(parseFresh('PENDING_REVIEW')), paymentLabel: 'Vale-refeição' };
  const screen = await mount(TrackingScreen, { view });
  try {
    assert.equal(screen.element.querySelector('.shop-order__payment dt')?.textContent, 'Pagamento');
    assert.equal(screen.element.querySelector('.shop-order__payment dd')?.textContent, 'Vale-refeição');
    assert.equal(screen.element.querySelector('.shop-order__paid'), null, 'a method label is not payment confirmation');
    assert.match(screen.element.querySelector('.shop-order__items h2')?.textContent ?? '', /32,00/);
    await screen.render({ view: { ...viewOf(parseFresh('PENDING_REVIEW')), paymentLabel: null } });
    assert.equal(screen.element.querySelector('.shop-order__payment'), null);
    assert.doesNotMatch(screen.element.textContent ?? '', /Vale-refeição/);
    assert.match(screen.element.querySelector('.shop-order__items h2')?.textContent ?? '', /32,00/);
  } finally { await screen.unmount(); }
  const reopened = await mount(TrackingScreen, { view: viewOf(parseFresh('PENDING_REVIEW')) });
  try { assert.equal(reopened.element.querySelector('.shop-order__payment'), null, 'fresh server DTO has no payment intent'); }
  finally { await reopened.unmount(); }
});


test('approval presentation appears only after authoritative PAID and dismissing it never mutates payment', async () => {
  const tracked = parseFresh('PENDING_REVIEW'); const view = { ...viewOf(tracked), onlineMethod: 'CARD', paymentStatus: 'PENDING', totalCents: 3200 };
  const screen = await mount(TrackingScreen, { view, celebratePayment: true });
  try {
    assert.equal(screen.element.querySelector('.shop-payment-approved'), null);
    await screen.render({ view: { ...view, paymentStatus: 'PAID' }, celebratePayment: true });
    assert.match(screen.element.textContent!, /Pagamento aprovado/); assert.match(screen.element.textContent!, /32,00/);
    const approval = screen.element.querySelector('.shop-payment-approved')!;
    assert.equal(approval.getAttribute('role'), 'dialog');
    assert.equal(approval.getAttribute('aria-modal'), 'true');
    assert.ok(screen.element.querySelector('.shop-order__timeline'), 'real tracking remains behind the approval overlay');
    assert.equal(screen.element.querySelector('.shop-order__content')?.getAttribute('aria-hidden'), 'true');
    assert.ok(screen.element.querySelector('.shop-order__content')?.hasAttribute('inert'));
    assert.match(approval.querySelector('#payment-approved-receipt')?.textContent ?? '', /Cartão de crédito/);
    assert.doesNotMatch(approval.textContent ?? '', /Visa|4242|4821/);
    const continueButton = [...screen.element.querySelectorAll('button')].find(button => button.textContent?.includes('Acompanhar pedido'))!;
    await act(async () => continueButton.click());
    assert.equal(screen.element.querySelector('.shop-payment-approved'), null); assert.ok(screen.element.querySelector('.shop-order__timeline'));
    assert.equal(screen.element.querySelector('.shop-order__content')?.hasAttribute('inert'), false);
  } finally { await screen.unmount(); }
});
