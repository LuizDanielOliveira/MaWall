import assert from 'node:assert/strict';
import test from 'node:test';
import type { Store } from '../api.ts';
import { homeEta, homeNotice, homePickupAddress } from './home-view.ts';
const store: Store = {
  slug: 'casa', name: 'Casa', logoUrl: null, currency: 'BRL', locale: 'pt-BR',
  accentColor: null, prepMinutes: { min: 20, max: 40 }, notice: 'Aviso da casa',
  minOrderCents: 0, maxChangeCents: 100000, timezone: 'America/Sao_Paulo',
  fulfillment: { pickup: true, delivery: true }, capabilities: { coupon: false, addressMap: false },
  delivery: { extraMinutes: 15, freeAboveCents: null },
};
test('o prazo de entrega inclui o adicional da filial, sem contaminar a retirada', () => {
  assert.deepEqual(homeEta(store, 'DELIVERY'), { min: 35, max: 55 });
  assert.deepEqual(homeEta(store, 'PICKUP'), { min: 20, max: 40 });
  assert.deepEqual(homeEta({ ...store, delivery: null }, 'DELIVERY'), { min: 20, max: 40 });
});
test('benefícios publicados têm prioridade sem inventar desconto ou dobrar pontos', () => {
  const club = { ...store, capabilities: { ...store.capabilities, loyalty: true }, loyalty: { name: 'Clube Casa', pointsPerReal: 3, levels: [] } };
  assert.equal(homeNotice(club), 'Clube Casa: cada R$ 1 vira 3 pontos');
  assert.match(homeNotice({ ...club, delivery: { extraMinutes: 15, freeAboveCents: 8000 } })!, /Entrega grátis acima de R\$\s80,00/);
  assert.equal(homeNotice({ ...club, capabilities: store.capabilities }), 'Aviso da casa');
  assert.equal(homeNotice({ ...store, notice: null }), null);
  assert.equal(homeNotice({ ...store, fulfillment: { pickup: true, delivery: false }, delivery: { extraMinutes: 15, freeAboveCents: 8000 } }), 'Aviso da casa');
});
test('home pickup address removes only recognized Brazilian postal and country suffixes', () => {
  const street = 'Rua Francisco Furlan 111, Sorocaba - São Paulo';
  assert.equal(homePickupAddress(`${street}, 18070-230, Brasil`), street);
  assert.equal(homePickupAddress(`${street}; CEP: 18070230; Brazil`), street);
  assert.equal(homePickupAddress(`${street}, 18070230, Brasil`), street);
  assert.equal(homePickupAddress(`${street}, 18070-230`), street);
  assert.equal(homePickupAddress(`${street}, Brasil`), street);
  for (const label of ['Rua A, 1', 'Rua Brasil', 'Retire na portaria; perto da praça', 'Rua A, 12345678', 'Rua A, 1, 1000-001, Portugal', 'Brasil']) {
    assert.equal(homePickupAddress(label), label);
  }
  assert.equal(homePickupAddress(null), null);
  assert.equal(homePickupAddress(undefined), null);
});
