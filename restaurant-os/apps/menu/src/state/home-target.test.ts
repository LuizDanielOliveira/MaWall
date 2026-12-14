import assert from 'node:assert/strict';
import test from 'node:test';
import type { ShopShell } from './shop-shell.tsx';
import { resolveHomeTarget } from './home-target.ts';
test('destinos de campanha usam referências do catálogo e delegam restauração de filtros', () => {
  const visited: string[] = [];
  const shell = { categories: [{ id: 'bebidas', items: [{ id: 'agua' }] }], openCategory: (id: string) => visited.push(id), openProduct: (item: { id: string }) => visited.push(item.id) } as unknown as ShopShell;
  resolveHomeTarget(shell, 'CATEGORY', 'bebidas')!();
  resolveHomeTarget(shell, 'PRODUCT', 'agua')!();
  assert.deepEqual(visited, ['bebidas', 'agua']);
  assert.equal(resolveHomeTarget(shell, 'CATEGORY', 'ausente'), null);
  assert.equal(resolveHomeTarget(shell, 'PRODUCT', 'ausente'), null);
  assert.equal(resolveHomeTarget(shell, 'URL', 'https://outro.example'), null);
  assert.equal(resolveHomeTarget(shell, 'SCREEN', 'account'), null);
});
test('selecionar cupom depende de capability e não fabrica um desconto', () => {
  let selected = ''; let message = '';
  const shell = { store: { capabilities: { coupon: false } }, setCouponCode: (code: string) => { selected = code; }, toast: (_kind: string, text: string) => { message = text; } } as unknown as ShopShell;
  assert.equal(resolveHomeTarget(shell, 'COUPON', 'BEMVINDO'), null);
  shell.store!.capabilities.coupon = true;
  resolveHomeTarget(shell, 'COUPON', 'BEMVINDO')!();
  assert.equal(selected, 'BEMVINDO'); assert.match(message, /conferido no fechamento/);
});
