import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuCategory, MenuItem } from '../api.ts';
import { partyPlans, slicesOf } from './party-plan.ts';

/* "Para quantas pessoas?" (prototipo v7): a sugestao sai do cardapio publicado. */

const flavor = (name: string, priceCents: number, extra: Record<string, unknown> = {}) => ({ id: `${name}-${priceCents}`, name, priceCents, available: true, imageUrl: `https://img.test/${name}.jpg`, description: null, ...extra });
const flavors = (id: string, max: number, options: ReturnType<typeof flavor>[]) => ({ id, name: 'Sabores', description: null, minSelected: 1, maxSelected: max, required: true, rule: '', options });
const item = (overrides: Partial<MenuItem> & Record<string, unknown>): MenuItem => ({ id: 'x', name: 'Item', description: null, priceCents: 0, imageUrl: null, available: true, modifierGroups: [], ...overrides } as MenuItem);

const grande = item({ id: 'sg', name: 'Pizza Salgada Grande (até 2 sabores)', description: 'Pizza com até 2 sabores e 8 fatias', builderKind: 'HALF_AND_HALF', priceFromCents: 3990, modifierGroups: [flavors('sgs', 2, [flavor('Calabresa', 3990), flavor('Portuguesa', 4290)])] as never });
const broto = item({ id: 'sb', name: 'Pizza Salgada Broto', description: 'Pizza com 1 sabor e 4 fatias', modifierGroups: [flavors('sbs', 1, [flavor('Calabresa', 2890), flavor('Portuguesa', 3190)])] as never });
const doceGrande = item({ id: 'dg', name: 'Pizza Doce Grande (até 2 sabores)', description: 'Pizza com até 2 sabores e 8 fatias', builderKind: 'HALF_AND_HALF', modifierGroups: [flavors('dgs', 2, [flavor('Brigadeiro', 4190), flavor('Banana', 4190)])] as never });
const doceBroto = item({ id: 'db', name: 'Pizza Doce Broto', description: 'Pizza com 1 sabor e 4 fatias', modifierGroups: [flavors('dbs', 1, [flavor('Brigadeiro', 3390), flavor('Banana', 3190)])] as never });
const comboCaro = item({ id: 'c2', name: '2 Pizzas Tradicionais + Vedete 2 lts', description: 'De R$ 117,80 por R$ 89,90', priceCents: 8990 });
const comboBarato = item({ id: 'c1', name: '2 Pizzas Clássicas por R$69,90', priceCents: 6990 });
const coca = item({ id: 'coca', name: 'Coca-Cola 2 L', priceCents: 2000 });

const menu = (extra: Partial<Record<string, unknown>> = {}): MenuCategory[] => [
  { id: 'promo', name: 'Promoções de Pizzas', items: [comboBarato, { ...comboCaro, ...extra } as MenuItem] },
  { id: 'salg', name: 'Pizzas Salgadas', items: [broto, grande] },
  { id: 'doce', name: 'Pizzas Doces', items: [doceBroto, doceGrande] },
  { id: 'beb', name: 'Bebidas', items: [coca] },
];

test('as fatias vêm da descrição do produto', () => {
  assert.equal(slicesOf(grande), 8);
  assert.equal(slicesOf(broto), 4);
  assert.equal(slicesOf(coca), null);
});

test('quatro sugestões: broto, meio a meio, o combo e o combo com broto doce', () => {
  const plans = partyPlans(menu());
  assert.deepEqual(plans.map((plan) => [plan.key, plan.kind, plan.target.id]), [['1', 'small', 'sb'], ['2', 'half', 'sg'], ['4', 'combo', 'c1'], ['6', 'comboSweet', 'c1']]);
  const [one, two, four, six] = plans;
  // 1 pessoa: a broto mais barata a venda, com a foto de um sabor.
  assert.deepEqual([one.priceCents, one.from, one.slices, one.images.length], [2890, true, 4, 1]);
  // 2 pessoas: a grande, pelo piso que o servidor publica.
  assert.deepEqual([two.priceCents, two.from, two.slices, two.images.length], [3990, true, 8, 2]);
  // 3 ou 4: sem ranking, o combo mais barato; o nome sai sem o preco.
  assert.deepEqual([four.comboName?.replace(/ /g, ' '), four.priceCents, four.from, four.slices, four.ranked], ['2 Pizzas Clássicas', 6990, false, 16, false]);
  // 5 ou mais: o combo e a broto doce mais barata; 8 + 8 + 4 fatias.
  assert.deepEqual([six.priceCents, six.from, six.slices, six.images.length], [6990 + 3190, true, 20, 3]);
});

test('com ranking do servidor, o combo sugerido é o mais pedido, com o preço de antes', () => {
  const four = partyPlans(menu({ popularity: 3 })).find((plan) => plan.key === '4')!;
  assert.deepEqual([four.target.id, four.ranked, four.priceCents, four.wasCents], ['c2', true, 8990, 11780]);
});

test('sem as peças, a sugestão some; com menos de duas, o bloco inteiro some', () => {
  // Sem doces: nao ha "5 ou mais".
  assert.deepEqual(partyPlans(menu().filter((category) => category.id !== 'doce')).map((plan) => plan.key), ['1', '2', '4']);
  // Sem broto nem combo, sobra so a grande: uma resposta so nao e pergunta.
  assert.deepEqual(partyPlans([{ id: 'salg', name: 'Pizzas', items: [grande] }]), []);
  // Loja sem pizza montavel.
  assert.deepEqual(partyPlans([{ id: 'beb', name: 'Bebidas', items: [coca] }]), []);
  assert.deepEqual(partyPlans(null), []);
  // Combo esgotado nao e sugerido.
  const semCombo = menu().map((category) => category.id === 'promo' ? { ...category, items: category.items.map((entry) => ({ ...entry, available: false })) } : category);
  assert.deepEqual(partyPlans(semCombo).map((plan) => plan.key), ['1', '2']);
});
