import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { React, click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const noop = () => {};
window.matchMedia = (media: string) => ({ media, matches: false,
  onchange: null, addEventListener: noop, removeEventListener: noop,
  addListener: noop, removeListener: noop, dispatchEvent: () => true });
window.scrollTo = noop;
HTMLElement.prototype.scrollIntoView = noop;

let sealCalls = 0;
const { CheckoutScreen } = loadComponent(
  fileURLToPath(new URL('./screens/CheckoutScreen.tsx', import.meta.url)),
  {
    '../api': apiModule,
    '../api.ts': apiModule,
    '../state/lazy-screens': {
      prefetchCardForm: noop,
      CardPaymentForm: ({ ref }: { ref: unknown }) => {
        React.useImperativeHandle(ref, () => ({ seal: () => {
          sealCalls += 1;
          return Promise.reject(new Error('provider preparation failed'));
        } }));
        return null;
      },
    },
  },
);

test('erro inesperado ao preparar cartão libera checkout sem enviar pedido', async () => {
  let submitted = 0;
  const screen = await mount(CheckoutScreen, {
    store: { name: 'Teste', currency: 'BRL', locale: 'pt-BR', timezone: 'America/Sao_Paulo',
      capabilities: { coupon: false }, minOrderCents: 0, maxOrderCents: 100000, maxItems: 100,
      fulfillment: { pickup: true, delivery: false }, prepMinutes: { min: 10, max: 20 },
      onlinePayment: { pix: 'disabled', requiredAboveCents: 0, card: { mode: 'offered',
        provider: 'mercadopago', publicKey: 'TEST-PUBLIC-KEY', maxInstallments: 1,
        minInstallmentCents: 0 } },
      onDeliveryPayment: { cash: false, card: false, pix: false, voucher: false } },
    cart: { count: 1, subtotalCents: 1000, lines: [
      { productId: 'test', name: 'Produto', priceCents: 1000, quantity: 1, note: null }],
      updateQuantity: noop, remove: noop },
    availability: 'open', fulfillment: 'PICKUP', deliveryForm: null, deliveryQuote: null,
    couponCode: '', onFulfillmentChange: noop, onApplyCoupon: async () => false,
    onEditAddress: noop, onBack: noop, onEditLine: noop, onRemoveLine: noop, onForget: noop,
    customer: { name: 'Cliente Teste', phone: '11987654321' }, rememberCustomer: false,
    onCustomerChange: noop, onRememberCustomer: noop, transactionState: 'idle',
    onRecover: async () => {}, onSubmit: async () => { submitted += 1; },
  });
  try {
    const checkboxes = screen.element.querySelectorAll('input[type="checkbox"]');
    await click(checkboxes[checkboxes.length - 1]);
    const submit = screen.element.querySelector('button[type="submit"]') as HTMLButtonElement;
    assert.equal(submit.disabled, false);
    await click(submit);
    assert.equal(sealCalls, 1);
    assert.equal(submitted, 0);
    assert.equal(submit.disabled, false, 'falha de preparação não mantém Enviando para sempre');
    assert.match(screen.element.textContent ?? '', /Não conseguimos falar com a loja/);
    await click(submit);
    assert.equal(sealCalls, 2, 'uma nova tentativa explícita continua possível');
    assert.equal(submitted, 0);
  } finally {
    await screen.unmount();
  }
});
