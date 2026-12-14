import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';
import { t } from './strings.ts';

const { CashChangeField } = loadComponent(fileURLToPath(new URL('./components/PaymentSelector.tsx', import.meta.url)));

// 09/11/2026: com teto zero a pergunta some (o "Vou precisar de troco"
// apagado confundia o cliente). A resposta ja vem dada — sem troco — e a linha
// diz o que fazer; com teto positivo a pergunta volta, com valores de um toque.
test('teto zero explica e deixa uma resposta só, ativa; a política positiva pergunta e sugere valores', async () => {
  const choices: boolean[] = [];
  const tendered: string[] = [];
  const props = { totalCents: 4500, maxChangeCents: 0, currency: 'BRL', locale: 'pt-BR', needsChange: null as boolean | null, tendered: '', error: null, onNeedsChange: (choice: boolean) => choices.push(choice), onTendered: (value: string) => tendered.push(value) };
  const view = await mount(CashChangeField, props);
  try {
    const radios = () => [...view.element.querySelectorAll<HTMLInputElement>('input[type=radio]')];
    // Uma resposta so, ativa, e nada escolhido antes do toque do cliente.
    assert.equal(radios().length, 1);
    assert.equal(radios()[0].disabled, false);
    assert.ok(view.element.textContent?.includes(t.payment.exactOnly));
    assert.deepEqual(choices, []);
    await click(radios()[0]);
    assert.deepEqual(choices, [false]);
    await view.render({ ...props, maxChangeCents: 10_000, needsChange: false });
    assert.equal(radios().length, 2);
    assert.equal(radios()[1].disabled, false);
    await click(radios()[1]);
    assert.deepEqual(choices, [false, true]);
    await view.render({ ...props, maxChangeCents: 10_000, needsChange: true });
    const quick = [...view.element.querySelectorAll<HTMLButtonElement>('.shop-change__quick button')];
    assert.deepEqual(quick.map((button) => button.textContent?.replace(/\s/g, ' ')), ['R$ 50,00', 'R$ 60,00', 'R$ 100,00']);
    await click(quick[0]);
    assert.deepEqual(tendered, ['50,00']);
  } finally {
    await view.unmount();
  }
});

test('o erro do troco espera o cliente digitar, e aparece no campo depois de uma tentativa de envio', async () => {
  const props = { totalCents: 4500, maxChangeCents: 10_000, currency: 'BRL', locale: 'pt-BR', needsChange: true, tendered: '', error: t.payment.changeInvalid, onNeedsChange() {}, onTendered() {} };
  const view = await mount(CashChangeField, props);
  try {
    const shown = () => view.element.querySelector('#change-error')?.textContent ?? null;
    assert.equal(shown(), null);
    await view.render({ ...props, revealError: true });
    assert.equal(shown(), t.payment.changeInvalid);
    await view.render({ ...props, tendered: '4' });
    assert.equal(shown(), t.payment.changeInvalid);
  } finally {
    await view.unmount();
  }
});
