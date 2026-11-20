import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as api from './api.ts';
import { tf } from './strings-fiscal.ts';
import { createCheckoutDraft } from './state/checkout-draft.ts';
import { click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const noop = () => {};
window.matchMedia = (media: string) => ({ media, matches: false, onchange: null,
  addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: () => true });
HTMLElement.prototype.scrollIntoView = noop;
const { CheckoutScreen } = loadComponent(fileURLToPath(new URL('./screens/CheckoutScreen.tsx', import.meta.url)), {
  '../api': api, '../api.ts': api,
  '../state/lazy-screens': { CardPaymentForm: () => null, prefetchCardForm: noop },
});
const props = {
  store: { name: 'Filial', branchLabel: 'Centro', currency: 'BRL', locale: 'pt-BR', timezone: 'America/Sao_Paulo',
    variants: { checkout: 'STEPS' }, capabilities: { fiscalReceipt: true, coupon: false }, minOrderCents: 0, maxOrderCents: 100000, maxItems: 100,
    fulfillment: { pickup: true, delivery: true }, prepMinutes: { min: 20, max: 40 }, addressLabel: 'Rua da Loja, 12',
    onlinePayment: { pix: 'offered', requiredAboveCents: 0, card: { mode: 'disabled' } },
    onDeliveryPayment: { cash: true, card: true, pix: true, voucher: true } },
  cart: { count: 1, subtotalCents: 1000, lines: [{ productId: 'fixture', name: 'Pedido', priceCents: 1000, quantity: 1, note: null }], stepQuantity: noop, remove: noop },
  availability: 'open', fulfillment: 'PICKUP', deliveryForm: null, deliveryQuote: null, couponCode: '',
  onFulfillmentChange: noop, onApplyCoupon: async () => false, onEditAddress: noop, onBack: noop, onEditLine: noop,
  onRemoveLine: noop, onForget: noop, customer: { name: 'Cliente', phone: '11987654321' }, rememberCustomer: false,
  onCustomerChange: noop, onRememberCustomer: noop, transactionState: 'idle', onRecover: async () => {}, onSubmit: async () => {},
  checkoutStep: 2, draft: { ...createCheckoutDraft(), intent: 'PIX_ONLINE' }, onDraftChange: noop,
};

test('entrega explica que a emissao aguarda CPF/CNPJ; retirada preserva documento opcional', async () => {
  const view = await mount(CheckoutScreen, props);
  try {
    // Por etapas o CPF mora numa folha: a linha "CPF na nota" abre o campo com a explicacao.
    const row = [...view.element.querySelectorAll('.shop-checkout-extras__row')].find((item) => /CPF na nota/.test(item.textContent ?? ''));
    assert.ok(row);
    await click(row);
    assert.equal(view.element.querySelector('#checkout-fiscal-hint')?.textContent, tf.hint);
    await view.render({ ...props, fulfillment: 'DELIVERY' });
    const field = view.element.querySelector('[aria-describedby="checkout-fiscal-hint"]') as HTMLInputElement;
    assert.ok(field);
    assert.equal(field.required, false, 'a mensagem nao altera a politica de envio do pedido');
    assert.equal(view.element.querySelector('#checkout-fiscal-hint')?.textContent, tf.deliveryHint);
    assert.match(tf.deliveryHint, /Sem ele, a emissão aguarda a identificação pela loja/);
    await view.render({ ...props, store: { ...props.store, capabilities: { ...props.store.capabilities, fiscalReceipt: false } } });
    assert.equal(view.element.querySelector('#checkout-fiscal-hint'), null);
  } finally { await view.unmount(); }
});
