import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { act, click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const { MobileOrderBar } = loadComponent(fileURLToPath(new URL('./components/BagBar.tsx', import.meta.url)), {});
test('bag hides for text typing but returns on a radio or button focus', async () => {
  const app = await mount(MobileOrderBar, { count: 1, subtotalCents: 15470, currency: 'BRL', locale: 'pt-BR', minimum: { reached: true, missingCents: 0 }, onOpen() {} });
  const field = document.createElement('input'); const choice = document.createElement('input'); choice.type = 'radio'; document.body.append(field, choice);
  try {
    await act(async () => field.focus()); assert.ok(app.element.querySelector('.is-suppressed'));
    await act(async () => choice.focus()); assert.equal(app.element.querySelector('.is-suppressed'), null);
    await act(async () => field.focus());
    await act(async () => app.element.querySelector('button').focus()); assert.equal(app.element.querySelector('.is-suppressed'), null);
  } finally { field.remove(); choice.remove(); await app.unmount(); }
});

test('cart back labelled cardapio goes to menu even after editing creates repeated history', async () => {
  const navigation: unknown[] = []; let historyBack = 0;
  const shell = { store: { name: 'Design', slug: 'design', currency: 'BRL', locale: 'pt-BR', minOrderCents: 0, maxOrderCents: 100000, maxItems: 100, capabilities: {} }, categories: [], table: { selected: false }, cart: { lines: [], count: 0, subtotalCents: 0 }, totals: { subtotalCents: 0, discountCents: 0, totalCents: 0 }, canOrder: true, goTo: (route: unknown) => navigation.push(route), back: () => historyBack++, inCart: () => 0, customer: { addresses: [] } };
  const { CartScreen } = loadComponent(fileURLToPath(new URL('./screens/CartScreen.tsx', import.meta.url)), { '../state/shop-shell': { useShopShell: () => shell }, '../state/catalog-footer': { useCatalogFooter: () => ({ footerRef: null, footerInFlow: false, footerHeight: 0 }) } });
  const app = await mount(CartScreen, { onStepQuantity() {}, onUndo() {} });
  try { await click(app.element.querySelector('button[aria-label="Voltar ao cardápio"]')); assert.deepEqual(navigation, [{ step: 'menu' }]); assert.equal(historyBack, 0); } finally { await app.unmount(); }
});
