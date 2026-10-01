import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuCategory, MenuItem } from '../api.ts';
import { availableDraftSelection, builderGroups, cartLinePresentation, cartUpsell, catalogItem, selectedHalfIds, toggleBuilderHalf } from './catalog-draft.ts';
import { configuredUnitCents, groupStates, allSatisfied, toChoices } from './modifiers.ts';

const halves = { id: 'half', name: 'Peixes', description: null, required: true, minSelected: 1, maxSelected: 2, rule: 'Escolha de 1 a 2', pricingMode: 'MAX_OF_SELECTED', options: [
  { id: 'a', name: 'A', priceCents: 0, available: true }, { id: 'b', name: 'B', priceCents: 1800, available: true },
  { id: 'c', name: 'C', priceCents: 600, available: true }, { id: 'off', name: 'Esgotado', priceCents: 1000, available: false },
] };
const size = { id: 'size', name: 'Tamanho', description: null, required: true, minSelected: 1, maxSelected: 1, rule: 'Escolha 1', options: [{ id: 'large', name: 'Grande', priceCents: 5000, available: true }] };
const side = { ...size, id: 'side', name: 'Acompanhamento', required: false, minSelected: 0, options: [{ id: 'rice', name: 'Arroz', priceCents: 600, available: true }] };
const item: MenuItem = { id: 'PCase', name: 'Travessa', priceCents: 6990, description: null, imageUrl: null, available: true, builderKind: 'HALF_AND_HALF', modifierGroups: [size, halves, side] };
const categories = [{ id: 'cat', name: 'Peixes', items: [item] }] as MenuCategory[];

test('catalog id opaco preserva caixa e nao e resolvido por nome', () => {
  assert.equal(catalogItem(categories, 'PCase'), item);
  assert.equal(catalogItem(categories, 'pcase'), null);
  assert.equal(catalogItem(categories, 'Travessa'), null);
});
test('builder reconhece contrato publicado, restante obrigatorio nao desaparece', () => {
  const extra = { ...size, id: 'extra', maxSelected: 3 };
  const model = builderGroups({ ...item, modifierGroups: [size, halves, side, extra] });
  assert.equal(model?.size, size); assert.equal(model?.side, side); assert.deepEqual(model?.rest, [extra]);
  assert.equal(builderGroups({ ...item, builderKind: null }), null);
  assert.equal(builderGroups({ ...item, modifierGroups: [{ ...halves, maxSelected: 3 }] }), null);
  assert.equal(builderGroups({ ...item, modifierGroups: [halves, { ...halves, id: 'another' }] }), null);
});
test('terceira metade conserva primeira e substitui segunda; remover conserva demais grupos', () => {
  let selection = { large: 1, rice: 1 };
  selection = toggleBuilderHalf(selection, halves, 'b');
  selection = toggleBuilderHalf(selection, halves, 'a');
  selection = toggleBuilderHalf(selection, halves, 'c');
  assert.deepEqual(selectedHalfIds(selection, halves), ['b', 'c']);
  assert.equal(selection.large, 1); assert.equal(selection.rice, 1);
  assert.equal(configuredUnitCents(item, selection), 14390);
  assert.equal(allSatisfied(groupStates(item, selection)), true);
  assert.deepEqual(toChoices(selection).slice(-2), [{ modifierId: 'b', quantity: 1 }, { modifierId: 'c', quantity: 1 }]);
  selection = toggleBuilderHalf(selection, halves, 'b');
  assert.deepEqual(selectedHalfIds(selection, halves), ['c']);
  assert.equal(configuredUnitCents(item, selection), 13190);
});
test('papeis publicados escolhem tamanho sem depender da ordem ou do nome do grupo', () => {
  const explicitSize = { ...size, builderRole: 'SIZE' as const, pricingMode: 'ADDITIVE' };
  const explicitHalves = { ...halves, builderRole: 'HALVES' as const };
  const mandatorySide = { ...side, required: true, minSelected: 1 };
  const model = builderGroups({ ...item, modifierGroups: [mandatorySide, explicitHalves, explicitSize] });
  assert.equal(model?.size, explicitSize); assert.equal(model?.halves, explicitHalves);
  assert.deepEqual(model?.rest, [mandatorySide]);
  assert.equal(builderGroups({ ...item, modifierGroups: [explicitSize, halves] }), null);
  assert.equal(builderGroups({ ...item, modifierGroups: [explicitHalves, { ...explicitSize, maxSelected: 2 }] }), null);
  assert.equal(builderGroups({ ...item, modifierGroups: [explicitHalves, { ...explicitHalves, id: 'other' }] }), null);
});
test('travessa G aplica 1,6 somente ao maior adicional; tamanho e acompanhamento seguem fixos', () => {
  const explicit: MenuItem = { ...item, modifierGroups: [side, { ...halves, builderRole: 'HALVES' }, { ...size, builderRole: 'SIZE', pricingMode: 'ADDITIVE', options: [{ ...size.options[0], priceMultiplierBps: 16000 }] }] };
  assert.equal(configuredUnitCents(explicit, { large: 1, a: 1, b: 1 }), 14870);
  assert.equal(configuredUnitCents(explicit, { large: 1, a: 1, b: 1, rice: 1 }), 15470);
  assert.equal(configuredUnitCents(item, { large: 1, a: 1, b: 1 }), 13790);
  const tiny: MenuItem = { ...explicit, priceCents: 0, modifierGroups: [{ ...explicit.modifierGroups[1], options: [{ id: 'tiny', name: 'Meio', available: true, priceCents: 1 }] }, { ...explicit.modifierGroups[2], options: [{ ...size.options[0], priceCents: 0, priceMultiplierBps: 15000 }] }] };
  assert.equal(configuredUnitCents(tiny, { large: 1, tiny: 1 }), 2);
});
test('opcao inexistente ou indisponivel nunca entra por toque', () => {
  const selection = { a: 1 };
  assert.equal(toggleBuilderHalf(selection, halves, 'off'), selection);
  assert.equal(toggleBuilderHalf(selection, halves, 'alien'), selection);
});
test('review limpa opcoes invisiveis/esgotadas, preserva quantidades e exige escolha obrigatoria nova', () => {
  const selection = availableDraftSelection(item, [{ modifierId: 'large', quantity: 1 }, { modifierId: 'off', quantity: 1 }, { modifierId: 'deleted', quantity: 1 }, { modifierId: 'b', quantity: 2 }]);
  assert.deepEqual(selection, { large: 1, b: 2 });
  assert.equal(allSatisfied(groupStates(item, selection)), false);
  assert.deepEqual(availableDraftSelection(item, [{ modifierId: 'off', quantity: 1 }]), {});
  assert.equal(allSatisfied(groupStates(item, {})), false);
});
test('sacola conserva ordem de metades real e nao altera linha canonica', () => {
  const line = { productId: item.id, name: item.name, priceCents: 14390, quantity: 2, note: 'Sem cebola', modifiers: [{ modifierId: 'b', quantity: 1 }, { modifierId: 'a', quantity: 1 }, { modifierId: 'rice', quantity: 1 }] };
  assert.deepEqual(cartLinePresentation(line, item), { name: 'Travessa meio a meio', summary: 'B + A · Arroz' });
  assert.equal(line.name, 'Travessa'); assert.equal(line.note, 'Sem cebola');
  assert.equal(cartLinePresentation({ ...line, modifiers: [{ modifierId: 'a', quantity: 1 }] }, item).name, 'Travessa');
});
test('upsell usa ranking crescente, max4, disponivel e fora da sacola, curadoria preservada', () => {
  const items = Array.from({ length: 7 }, (_, index) => ({ ...item, id: `p${index}`, popularity: 7 - index, available: index !== 6 }));
  const list = [{ ...categories[0], items }];
  assert.deepEqual(cartUpsell(list, [], (id) => id === 'p5' ? 1 : 0).map((item) => item.id), ['p4', 'p3', 'p2', 'p1']);
  assert.deepEqual(cartUpsell(list, ['p2', 'p6', 'p1'], () => 0).map((item) => item.id), ['p2', 'p1']);
  assert.deepEqual(cartUpsell(list, ['p2', 'p2', 'p1'], () => 0).map((item) => item.id), ['p2', 'p1']);
  assert.deepEqual(cartUpsell([{ ...categories[0], items: [{ ...item, popularity: undefined }] }], [], () => 0), []);
});
