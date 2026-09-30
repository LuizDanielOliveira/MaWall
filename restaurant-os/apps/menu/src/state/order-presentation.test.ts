import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrackedOrder } from '../api.ts';
import { canReviewOrder, orderEta, orderMap, orderServiceTitle, orderTimeline, orderTime, publishedHttpsImage } from './order-presentation.ts';

const store = { locale: 'pt-BR', timezone: 'America/Sao_Paulo', tracking: { showsItems: true, showsCourier: true, showsMap: true } };
const tracked: TrackedOrder = { journeyStep: 'EM_PREPARO', fulfillment: 'DELIVERY', totalCents: 8400, placedAt: '2026-09-30T12:00:00Z', serverNow: '2026-09-30T12:15:00Z', rejectReason: null, paymentStatus: null, promisedWindow: { from: '2026-09-30T12:20:00Z', to: '2026-09-30T12:40:00Z' }, acceptedAt: '2026-09-30T12:03:00Z', readyAt: null, dispatchedAt: null, deliveredAt: null, courier: { firstName: 'João', vehicle: 'Moto' } };

test('pending review stays on sent, without claiming kitchen confirmation', () => {
  const timeline = orderTimeline('PENDING_REVIEW', 'DELIVERY', tracked, store, false)!;
  assert.deepEqual(timeline.map((row) => row.state), ['now', 'next', 'next', 'next']);
  assert.match(timeline[0].hint, /aguardando a loja confirmar/);
});
test('prepay pending stays on sent and names the actual missing payment', () => {
  const timeline = orderTimeline('PENDING_REVIEW', 'DELIVERY', tracked, store, true)!;
  assert.equal(timeline[0].hint, 'aguardando o pagamento');
  assert.equal(timeline[1].state, 'next');
});
test('accepted and preparation share one visual step with real timestamp', () => {
  for (const step of ['ACEITO', 'EM_PREPARO'] as const) {
    const timeline = orderTimeline(step, 'DELIVERY', tracked, store, false)!;
    assert.deepEqual(timeline.map((row) => row.state), ['done', 'now', 'next', 'next']);
    assert.match(timeline[1].hint, /^09:03 · confirmado/);
  }
});
test('delivery ready is not dispatched; it waits for the courier', () => {
  const timeline = orderTimeline('PRONTO', 'DELIVERY', tracked, store, false)!;
  assert.equal(timeline[2].state, 'now');
  assert.equal(timeline[2].title, 'Saindo para entrega');
  assert.match(timeline[2].hint, /aguardando o entregador/);
});
test('courier copy respects the publication setting independently of received data', () => {
  const shown = orderTimeline('SAIU_PARA_ENTREGA', 'DELIVERY', tracked, store, false)!;
  assert.match(shown[2].hint, /João/);
  const hidden = orderTimeline('SAIU_PARA_ENTREGA', 'DELIVERY', tracked, { ...store, tracking: { ...store.tracking, showsCourier: false } }, false)!;
  assert.doesNotMatch(hidden[2].hint, /João/);
});
test('pickup and table completion use the actual service mode', () => {
  assert.equal(orderTimeline('PRONTO_PARA_RETIRAR', 'PICKUP', tracked, store, false)![2].title, 'Pronto para retirar');
  const table = orderTimeline('ENTREGUE', 'PICKUP', { ...tracked, serviceMode: 'TABLE', tableLabel: 'Mesa 12' }, store, false)!;
  assert.equal(table[2].hint, 'o garçom leva até você');
  assert.equal(table[3].title, 'Servido');
  assert.deepEqual(table.map((row) => row.state), ['done', 'done', 'done', 'done']);
});
test('bad endings have no simulated timeline or promise', () => {
  for (const step of ['RECUSADO', 'EXPIRADO', 'CANCELADO'] as const) {
    assert.equal(orderTimeline(step, 'DELIVERY', tracked, store, false), null);
    assert.equal(orderEta(step, 'DELIVERY', tracked, null, Date.parse(tracked.serverNow), store, false).hero, null);
  }
});
test('a published promise uses the store zone and server clock', () => {
  const eta = orderEta('EM_PREPARO', 'DELIVERY', tracked, null, Date.parse(tracked.serverNow), store, false);
  assert.equal(eta.hero, '09:40'); assert.equal(eta.small, '~ 25 min');
  assert.equal(eta.hint, 'Previsão: 09:20–09:40');
});
test('missing server clock omits a relative estimate, missing promise omits all times', () => {
  assert.equal(orderEta('EM_PREPARO', 'DELIVERY', tracked, null, null, store, false).small, null);
  const eta = orderEta('EM_PREPARO', 'DELIVERY', { ...tracked, promisedWindow: null }, null, Date.parse(tracked.serverNow), store, false);
  assert.equal(eta.hero, null); assert.match(eta.hint!, /não publicou/);
});
test('elapsed window says any moment and never shows a past clock', () => {
  const eta = orderEta('EM_PREPARO', 'DELIVERY', tracked, null, Date.parse('2026-09-30T13:00:00Z'), store, false);
  assert.equal(eta.hero, 'A qualquer momento'); assert.equal(eta.clock, false); assert.equal(eta.small, null);
});
test('pending accepts only a real scheduled date, without a fake prep estimate', () => {
  const eta = orderEta('PENDING_REVIEW', 'PICKUP', tracked, '2026-10-01T23:00:00Z', null, store, false);
  assert.equal(eta.hero, '20:00'); assert.match(eta.kicker, /1 de out/);
  assert.equal(orderEta('PENDING_REVIEW', 'PICKUP', tracked, null, null, store, false).hero, null);
  assert.equal(orderEta('PENDING_REVIEW', 'PICKUP', tracked, '2026-10-01T23:00:00Z', null, store, true).hero, null);
});
test('reviews require delivered for every modality, independently of polling terminality', () => {
  const enabled = { capabilities: { reviews: true } } as Parameters<typeof canReviewOrder>[0];
  assert.equal(canReviewOrder(enabled, 'ENTREGUE'), true);
  assert.equal(canReviewOrder(enabled, 'PRONTO_PARA_RETIRAR'), false);
  assert.equal(canReviewOrder({ capabilities: {} } as Parameters<typeof canReviewOrder>[0], 'ENTREGUE'), false);
});
test('map only uses an https image published at dispatch with permission', () => {
  const payload = { ...tracked, mapImageUrl: 'https://api.mapbox.com/real-map.png' };
  assert.equal(orderMap(payload, 'SAIU_PARA_ENTREGA', store), payload.mapImageUrl);
  assert.equal(orderMap(payload, 'EM_PREPARO', store), null);
  assert.equal(orderMap(payload, 'SAIU_PARA_ENTREGA', { tracking: { ...store.tracking, showsMap: false } }), null);
  for (const value of ['javascript:alert(1)', 'data:image/png;base64,abc', 'https://secret@example.com/map', '/fake-map']) assert.equal(publishedHttpsImage(value), null);
});
test('invalid timestamp cannot manufacture a label', () => {
  assert.equal(orderTime('invalid', store), null);
  assert.equal(orderTime(null, store), null);
});

test('TABLE titles override legacy pickup copy without masking payment or rejected states', () => {
  const table = { ...tracked, serviceMode: 'TABLE', fulfillment: 'PICKUP' as const };
  for (const [step, title] of [['PENDING_REVIEW', 'Aguardando a loja confirmar'], ['ACEITO', 'Em preparo'], ['EM_PREPARO', 'Em preparo'], ['PRONTO', 'Pronto para servir'], ['PRONTO_PARA_RETIRAR', 'Pronto para servir'], ['ENTREGUE', 'Servido']] as const) {
    assert.equal(orderServiceTitle(step, table, 'Retire no balcão', false), title);
  }
  assert.equal(orderServiceTitle('SAIU_PARA_ENTREGA', table, 'Saiu para entrega', false), 'Pedido na mesa');
  assert.equal(orderServiceTitle('PENDING_REVIEW', table, 'Falta o pagamento', true), 'Falta o pagamento');
  assert.equal(orderServiceTitle('RECUSADO', table, 'Pedido recusado', false), 'Pedido recusado');
  assert.equal(orderServiceTitle('PRONTO_PARA_RETIRAR', tracked, 'Retire no balcão', false), 'Retire no balcão');
});

test('TABLE projections use published kitchen times, never schedule, dispatch or delivery map', () => {
  const table = { ...tracked, serviceMode: 'TABLE', tableLabel: 'Mesa 12', readyAt: '2026-09-30T12:20:00Z', dispatchedAt: '2026-09-30T12:25:00Z', mapImageUrl: 'https://api.mapbox.com/map.png' };
  assert.equal(orderEta('PENDING_REVIEW', 'PICKUP', table, '2026-10-01T23:00:00Z', null, store, false).hero, null);
  const eta = orderEta('EM_PREPARO', 'PICKUP', table, '2026-10-01T23:00:00Z', Date.parse(tracked.serverNow), store, false);
  assert.equal(eta.hero, '09:40'); assert.equal(eta.kicker, 'Pronto por volta de'); assert.equal(eta.small, '~ 25 min');
  assert.equal(orderEta('ENTREGUE', 'PICKUP', table, null, null, store, false).kicker, 'Servido');
  assert.equal(orderMap(table, 'SAIU_PARA_ENTREGA', store), null);
  assert.match(orderTimeline('ENTREGUE', 'PICKUP', table, store, false)![2].hint, /^09:20 · o garçom/);
});
