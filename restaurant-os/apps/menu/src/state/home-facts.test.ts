import assert from 'node:assert/strict';
import test from 'node:test';
import { closesAtLabel, homeLocality, hourLabel } from './home-facts.ts';

/* Os dois fatos da capa (prototipo v7): "Aberto ate 23h" e "Sorocaba · Jd. Saira". */

const at = (iso: string) => Date.parse(iso); // 19/11/2026 e uma quinta-feira (weekday 4)
const store = (openingHours: unknown) => ({ timezone: 'America/Sao_Paulo', openingHours });
const every = (opensAt: string, closesAt: string) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensAt, closesAt }));

test('a hora vira "23h" ou "23h30"', () => {
  assert.equal(hourLabel('23:00'), '23h');
  assert.equal(hourLabel('23:30'), '23h30');
  assert.equal(hourLabel('02:00'), '2h');
});

test('dentro da janela de hoje, diz ate que horas; fora dela, nada', () => {
  // 20:00 em Sao Paulo = 23:00 UTC
  assert.equal(closesAtLabel(store(every('18:00', '23:00')), at('2026-11-19T23:00:00Z')), '23h');
  // 17:00 em Sao Paulo: ainda nao abriu
  assert.equal(closesAtLabel(store(every('18:00', '23:00')), at('2026-11-19T20:00:00Z')), null);
  // 23:00 em ponto ja e fora
  assert.equal(closesAtLabel(store(every('18:00', '23:00')), at('2026-11-20T02:00:00Z')), null);
  // so sexta publicada: quinta nao tem janela
  assert.equal(closesAtLabel(store([{ weekday: 5, opensAt: '18:00', closesAt: '23:00' }]), at('2026-11-19T23:00:00Z')), null);
});

test('janela que vira a noite vale depois da meia-noite, pelo dia anterior', () => {
  const late = store([{ weekday: 4, opensAt: '18:00', closesAt: '02:00' }]);
  assert.equal(closesAtLabel(late, at('2026-11-20T02:30:00Z')), '2h'); // quinta 23:30
  assert.equal(closesAtLabel(late, at('2026-11-20T04:00:00Z')), '2h'); // sexta 01:00
  assert.equal(closesAtLabel(late, at('2026-11-20T05:30:00Z')), null); // sexta 02:30
});

test('formato estranho nunca derruba a capa', () => {
  for (const hours of [null, undefined, 'x', [null], [{ weekday: 4 }], [{ weekday: 4, opensAt: '18h', closesAt: '23h' }], [{ weekday: 4, opensAt: '18:00', closesAt: '18:00' }]]) {
    assert.equal(closesAtLabel(store(hours), at('2026-11-19T23:00:00Z')), null);
  }
  assert.equal(closesAtLabel({ timezone: 'Fuso/Invalido', openingHours: every('18:00', '23:00') }, at('2026-11-19T23:00:00Z')), null);
  assert.equal(closesAtLabel({ timezone: null, openingHours: every('18:00', '23:00') }, at('2026-11-19T23:00:00Z')), null);
});

test('o topo da capa diz a cidade, e o bairro quando o endereço tem', () => {
  assert.equal(homeLocality('Rua Henrique Carrara Amaral Rogick, 751, Sorocaba - SP'), 'Sorocaba');
  assert.equal(homeLocality('Rua Henrique Carrara Amaral Rogick, 751, Jd. Saira, Sorocaba - SP, 18085-410, Brasil'), 'Sorocaba · Jd. Saira');
  assert.equal(homeLocality('Av. Brasil, S/N, Centro, Itu/SP'), 'Itu · Centro');
  // Sem numero depois da rua nao da para separar rua de bairro.
  assert.equal(homeLocality('Praça da Matriz, Centro, Itu'), null);
  assert.equal(homeLocality('Rua Tal, 12'), null);
  assert.equal(homeLocality(null), null);
});
