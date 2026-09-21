import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';
import { t } from './strings.ts';

const { CashChangeField } = loadComponent(fileURLToPath(new URL('./components/PaymentSelector.tsx', import.meta.url)));

test('teto zero explica valor exato e impede selecionar troco; a política positiva permite', async () => {
  const choices: boolean[] = [];
  const props = { totalCents: 4500, maxChangeCents: 0, currency: 'BRL', locale: 'pt-BR', needsChange: null, tendered: '', error: null, onNeedsChange: (choice: boolean) => choices.push(choice), onTendered() {} };
  const view = await mount(CashChangeField, props);
  try {
    const radios = () => [...view.element.querySelectorAll<HTMLInputElement>('input[type=radio]')];
    assert.equal(radios()[1].disabled, true);
    assert.ok(view.element.textContent?.includes(t.payment.exactOnly));
    await click(radios()[1]);
    assert.deepEqual(choices, []);
    await click(radios()[0]);
    assert.deepEqual(choices, [false]);
    await view.render({ ...props, maxChangeCents: 500 });
    assert.equal(radios()[1].disabled, false);
    await click(radios()[1]);
    assert.deepEqual(choices, [false, true]);
  } finally {
    await view.unmount();
  }
});
