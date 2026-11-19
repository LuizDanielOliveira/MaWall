import assert from 'node:assert/strict';
import test from 'node:test';
import type { Store } from '../api.ts';
import { homeEta, homeNotice, homePickupAddress, homeTrust } from './home-view.ts';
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
test('a linha de confianca so promete o que a loja cumpre: minimo real e pagamento so na porta', () => {
  // Pedido do dono (19/11/2026): sem minimo configurado a linha NAO existe.
  assert.equal(homeTrust(store, 'PICKUP'), '');
  assert.equal(homeTrust(store, 'DELIVERY'), '');
  assert.match(homeTrust({ ...store, minOrderCents: 2000 }, 'DELIVERY'), /^Pedido mínimo R\$\s20,00 · você só paga na entrega$/);
  assert.match(homeTrust({ ...store, minOrderCents: 2000 }, 'PICKUP'), /^Pedido mínimo R\$\s20,00 · você só paga na retirada$/);
  const online = { pix: 'offered', requiredAboveCents: 0 } as Store['onlinePayment'];
  assert.equal(homeTrust({ ...store, onlinePayment: online }, 'DELIVERY'), '');
  // Com minimo configurado, a metade do pagamento continua valendo as mesmas regras.
  const paid = { ...store, minOrderCents: 2000 };
  const only = homeTrust({ ...paid, onlinePayment: { ...online!, pix: 'required' } }, 'PICKUP');
  assert.match(only, /^Pedido mínimo R\$\s20,00$/);
  // Pre-pagamento possivel e obrigatorio: a metade do "so paga na porta" some.
  assert.equal(homeTrust({ ...paid, onlinePayment: { ...online!, pix: 'required' } }, 'DELIVERY'), only);
  assert.equal(homeTrust({ ...paid, onlinePayment: { ...online!, requiredAboveCents: 15000 } }, 'DELIVERY'), only);
  // `paymentFirst` so pesa com pagamento online ligado (Dom Vitorio, 17/11: Pix e cartao
  // desligados + paymentFirst true = tudo pago na porta, e a frase e verdade).
  assert.equal(homeTrust({ ...paid, paymentFirst: true, onlinePayment: online }, 'PICKUP'), only);
  assert.equal(homeTrust({ ...paid, paymentFirst: true, onlinePayment: { ...online!, pix: 'disabled' } }, 'PICKUP'), `${only} · você só paga na retirada`);
  assert.equal(homeTrust({ ...paid, onlinePayment: { ...online!, pix: 'disabled', requiredAboveCents: 15000 } }, 'PICKUP'), `${only} · você só paga na retirada`);
});
