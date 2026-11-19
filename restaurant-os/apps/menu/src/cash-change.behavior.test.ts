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
    // v7 (19/11/2026): uma linha so — "Nao preciso", as notas que cobrem o total
    // (R$ 45,00 -> 50 e 60) e "Outro valor". O toque na nota ja responde
    // "preciso" e preenche o valor; o campo so abre em "Outro valor".
    await view.render({ ...props, maxChangeCents: 10_000, needsChange: false });
    assert.equal(radios().length, 4);
    assert.ok(radios().every((radio) => !radio.disabled));
    const labels = () => [...view.element.querySelectorAll('.shop-change__choice label')].map((label) => label.textContent?.replace(/\s/g, ' '));
    assert.deepEqual(labels(), [t.payment.exactAmount, 'R$ 50', 'R$ 60', t.payment.needChange]);
    assert.equal(view.element.querySelector('.shop-change__amount'), null);
    await click(radios()[1]);
    assert.deepEqual(choices, [false, true]);
    assert.deepEqual(tendered, ['50,00']);
    await view.render({ ...props, maxChangeCents: 10_000, needsChange: true, tendered: '50,00' });
    assert.ok(radios()[1].checked);
    assert.equal(view.element.querySelector('.shop-change__amount'), null, 'nota escolhida nao abre o campo');
    assert.equal(view.element.querySelector('#change-hint')?.textContent?.replace(/\s/g, ' '), 'Troco de R$ 5,00. A loja separa antes de sair.');
    await click(radios()[3]);
    assert.deepEqual(choices, [false, true, true]);
    assert.deepEqual(tendered, ['50,00', '']);
    await view.render({ ...props, maxChangeCents: 10_000, needsChange: true, tendered: '' });
    assert.ok(view.element.querySelector('.shop-change__amount input'), '"Outro valor" abre o campo');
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
