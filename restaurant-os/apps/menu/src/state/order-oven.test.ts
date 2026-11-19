import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuCategory, MenuItem } from '../api.ts';
import { ovenPhotos, ovenStage, ovenTimeline } from './order-oven.ts';
import type { OrderTimelineStep } from './order-presentation.ts';

/* A pizza assando no acompanhamento (prototipo v7). */

const flavor = (id: string, name: string, imageUrl: string | null) => ({ id, name, priceCents: 0, available: true, imageUrl, description: null });
const group = (id: string, options: ReturnType<typeof flavor>[], extra: Record<string, unknown> = {}) => ({ id, name: 'Sabores', description: null, minSelected: 1, maxSelected: 2, required: true, rule: '', options, ...extra });
const item = (overrides: Record<string, unknown>): MenuItem => ({ id: 'x', name: 'Item', description: null, priceCents: 0, imageUrl: null, available: true, modifierGroups: [], ...overrides } as MenuItem);

const grande = item({ id: 'g', name: 'Pizza Grande', imageUrl: 'https://img.test/grande.jpg', builderKind: 'HALF_AND_HALF', modifierGroups: [group('gs', [flavor('baiana', 'Baiana', 'https://img.test/baiana.jpg'), flavor('moda', 'A Moda', 'https://img.test/moda.jpg'), flavor('semfoto', 'Sem Foto', null)]), group('borda', [flavor('cheddar', 'Borda de Cheddar', 'https://img.test/cheddar.jpg')], { maxSelected: 1 })] as never });
const coca = item({ id: 'coca', name: 'Coca-Cola 2 L', imageUrl: 'https://img.test/coca.jpg' });
const menu: MenuCategory[] = [{ id: 'pz', name: 'Pizzas', items: [grande] }, { id: 'beb', name: 'Bebidas', items: [coca] }];
const line = (productId: string, modifiers: string[]) => ({ productId, name: 'x', quantity: 1, note: null, modifiers: modifiers.map((modifierId) => ({ modifierId, quantity: 1 })) });

test('as fotos são dos sabores deste pedido, na ordem escolhida, e nunca da borda', () => {
  assert.deepEqual(ovenPhotos({ lines: [line('coca', []), line('g', ['baiana', 'moda', 'cheddar'])] }, menu), { images: ['https://img.test/baiana.jpg', 'https://img.test/moda.jpg'], names: ['Baiana', 'A Moda'], pizza: true });
  assert.deepEqual(ovenPhotos({ lines: [line('g', ['moda'])] }, menu), { images: ['https://img.test/moda.jpg'], names: ['A Moda'], pizza: true });
});

test('sem sabor com foto vale a foto do produto; sem pedido guardado, nada', () => {
  assert.deepEqual(ovenPhotos({ lines: [line('g', ['semfoto']), line('coca', [])] }, menu), { images: ['https://img.test/grande.jpg'], names: [], pizza: false });
  assert.deepEqual(ovenPhotos({ lines: [line('sumiu', ['baiana'])] }, menu), { images: [], names: [], pizza: false });
  assert.deepEqual(ovenPhotos(null, menu), { images: [], names: [], pizza: false });
  assert.deepEqual(ovenPhotos({ lines: [line('g', ['baiana'])] }, null), { images: [], names: [], pizza: false });
});

test('o anel e o ponto da pizza andam com a etapa real', () => {
  assert.deepEqual(ovenStage('PENDING_REVIEW'), { bake: 0, progress: 0.06 });
  assert.deepEqual(ovenStage('ACEITO'), { bake: 1, progress: 0.25 });
  assert.deepEqual(ovenStage('EM_PREPARO'), { bake: 2, progress: 0.55 });
  for (const step of ['PRONTO', 'PRONTO_PARA_RETIRAR', 'SAIU_PARA_ENTREGA'] as const) assert.deepEqual(ovenStage(step), { bake: 3, progress: 0.82 });
  assert.deepEqual(ovenStage('ENTREGUE'), { bake: 3, progress: 1 });
  assert.deepEqual(ovenStage('CANCELADO'), { bake: 0, progress: 0 });
});

const base = (preparing: OrderTimelineStep['state'], hint: string): OrderTimelineStep[] => [
  { key: 'sent', title: 'Pedido enviado', hint: '19:42', state: 'done' },
  { key: 'preparing', title: 'Em preparo', hint, state: preparing },
  { key: 'ready', title: 'Pronto para retirar', hint: 'retire no balcão', state: 'next' },
  { key: 'done', title: 'Retirado', hint: '', state: 'next' },
];
const copy = { accepted: 'A Dom Vitório aceitou', baking: 'Massa aberta, no forno' };

test('cinco etapas: o aceite ganha a hora e o forno vem depois', () => {
  const baking = ovenTimeline(base('now', '19:43 · confirmado pela loja'), 'EM_PREPARO', copy, { pizza: true, table: false });
  assert.deepEqual(baking.map((rung) => [rung.key, rung.title, rung.time, rung.state]), [
    ['sent', 'Pedido enviado', '19:42', 'done'],
    ['accepted', 'A Dom Vitório aceitou', '19:43', 'done'],
    ['preparing', 'Massa aberta, no forno', '', 'now'],
    ['ready', 'Pronto para retirar', '', 'next'],
    ['done', 'Retirado', '', 'next'],
  ]);
  assert.equal(baking[3].hint, 'retire no balcão');
  assert.equal(baking[1].hint, 'confirmado pela loja');
  const accepted = ovenTimeline(base('now', '19:43 · confirmado pela loja'), 'ACEITO', copy, { pizza: true, table: false });
  assert.deepEqual(accepted.slice(1, 3).map((rung) => rung.state), ['now', 'next']);
  const waiting = ovenTimeline(base('next', 'a cozinha está preparando'), 'PENDING_REVIEW', copy, { pizza: true, table: false });
  assert.deepEqual(waiting.slice(1, 3).map((rung) => [rung.state, rung.time]), [['next', ''], ['next', '']]);
});

test('pedido sem pizza diz "Em preparo"; na mesa a escada fica como era', () => {
  assert.equal(ovenTimeline(base('now', '19:43 · confirmado pela loja'), 'EM_PREPARO', copy, { pizza: false, table: false })[2].title, 'Em preparo');
  const table = ovenTimeline(base('now', '19:43 · confirmado pela loja'), 'EM_PREPARO', copy, { pizza: true, table: true });
  assert.deepEqual(table.map((rung) => rung.key), ['sent', 'preparing', 'ready', 'done']);
  assert.deepEqual([table[1].time, table[1].hint], ['19:43', 'confirmado pela loja']);
});
