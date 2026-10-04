import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as apiModule from "./api.ts";
import { walletSaveRejection } from "./api-wallet.ts";
import { createCheckoutDraft } from "./state/checkout-draft.ts";
import { React, act, click, loadComponent, mount } from "../../web/src/lib/test-support/component-harness.mjs";

/*
 * CARTAO SALVO + RECUSA POR DADO, PELO CAMINHO INTEIRO (onda R5; borda do
 * r4-final §5.7: "ao reabrir, o Confirmar nao destrava").
 *
 * A R4 deu ao cartao salvo o `reopen` do `CardFormHandle` e provou o
 * formulario SOZINHO (`wallet.behavior.test.ts`). Faltava o que o cliente
 * percorre: o checkout de verdade (`CheckoutScreen`) com a conta
 * (`AccountCardPaymentForm`) e o formulario do cartao salvo
 * (`SavedCardPaymentForm`) montados juntos — o 402 por dado, "Corrigir
 * dados", voltar sem conferir, abrir de novo, "Confirmar cartao" e pagar.
 *
 * So o SDK do provedor e a API sao dubles. Selo, tokenizacao e os blocos
 * congelados nao mudam: o teste so CONTA os tokens que o SDK emitiu.
 */
const noop = () => {};
window.matchMedia = (media: string) => ({ media, matches: false, onchange: null,
  addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: () => true });
HTMLElement.prototype.scrollIntoView = noop;

const card = { id: "provider-card-42", brand: "Visa", last4: "4821", expirationMonth: 12, expirationYear: 2030, paymentMethodId: "visa", issuerId: "1", securityCodeLength: 3 };
const events: Record<string, (data: unknown) => void> = {};
const tokens: unknown[] = [];
const sdk = {
  loadCardSdk: async () => class LocalSdk {},
  createCardSdk: () => ({ fields: {
    create: () => ({ update: noop, mount: noop, unmount: noop, on: (name: string, callback: (data: unknown) => void) => { events[name] = callback; } }),
    createCardToken: async (data: unknown) => { tokens.push(data); return { id: `fresh-cvv-token-${tokens.length}` }; },
  } }),
  esperarPerfilDeDispositivo: async () => null,
  // O cartao NOVO nao e montado neste teste (a conta escolhe o salvo), mas o
  // modulo dele importa estes nomes.
  mountSecureFields: () => ({ bin: () => null, destroy: noop }),
  resolvePaymentMethod: async () => null,
  prepareCardPayment: async () => ({ ok: false }),
  SECURE_FIELD_IDS: { cardNumber: "t-number", expirationDate: "t-expiry", securityCode: "t-cvc" },
};
const { AccountCardPaymentForm } = loadComponent(fileURLToPath(new URL("./components/AccountCardPaymentForm.tsx", import.meta.url)), {
  "../api": apiModule,
  "../api-wallet": { apiWallet: { list: async () => ({ available: true, cards: [card] }), save: async () => ({ available: true, cards: [card] }) }, walletSaveRejection },
  "./Card3D": { Card3D: () => null },
  "../state/card-tokenization": sdk,
});
const { CheckoutScreen } = loadComponent(fileURLToPath(new URL("./screens/CheckoutScreen.tsx", import.meta.url)), {
  "../api": apiModule, "../api.ts": apiModule,
  "../components/AccountCardPaymentForm": { AccountCardPaymentForm },
  "../state/lazy-screens": { CardPaymentForm: () => null, prefetchCardForm: noop },
});
const account = { token: "checkout-session-fixture-proof", customerContextRef: "account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2",
  name: "Cliente", phone: "5511987654321", phoneMasked: "***4321", since: "2026-09-30T12:00:00Z",
  preferredBranchSlug: null, loyalty: null, addresses: [] };
const base = {
  store: { name: "Filial Teste", slug: "design", branchLabel: "Centro", currency: "BRL", locale: "pt-BR", timezone: "America/Sao_Paulo",
    variants: { checkout: "SINGLE" }, capabilities: { coupon: false }, minOrderCents: 0, maxOrderCents: 100000, maxItems: 100,
    fulfillment: { pickup: true, delivery: true }, prepMinutes: { min: 20, max: 40 }, addressLabel: "Rua da Loja, 12",
    onlinePayment: { pix: "offered", requiredAboveCents: 0, card: { mode: "offered", provider: "mercadopago",
      publicKey: "TEST-PUBLIC-KEY", maxInstallments: 3, minInstallmentCents: 100 } },
    onDeliveryPayment: { cash: true, card: true, pix: true, voucher: true } },
  cart: { count: 1, subtotalCents: 1000, lines: [{ productId: "fixture", name: "Pedido", priceCents: 1000, quantity: 1, note: null }], stepQuantity: noop, remove: noop },
  availability: "open", fulfillment: "PICKUP", deliveryForm: null, deliveryQuote: null, couponCode: "",
  onFulfillmentChange: noop, onApplyCoupon: async () => false, onEditAddress: noop, onBack: noop, onEditLine: noop,
  onRemoveLine: noop, onForget: noop, customer: { name: "Cliente Teste", phone: "11987654321" }, rememberCustomer: false,
  onCustomerChange: noop, onRememberCustomer: noop, transactionState: "idle", onRecover: async () => {},
  customerAccount: account, draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
};
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const byText = (root: ParentNode, text: RegExp) => [...root.querySelectorAll("button")].find(item => text.test(item.textContent?.trim() ?? "")) as HTMLButtonElement | undefined;

for (const reason of ["CARD_DATA", "INSTALLMENTS"] as const) {
  test(`saved card + ${reason} refusal: Corrigir dados reopens, nothing claims ready, and Confirmar unlocks the pay verb with a fresh CVV token (R5)`, async () => {
    tokens.length = 0;
    const sent: Array<{ payment: { card: { token: string; savedCardId?: string } | null } }> = [];
    function Host(hostProps: Record<string, unknown>) {
      const [page, setPage] = React.useState(false);
      return React.createElement(CheckoutScreen, { ...hostProps, cardPage: page, onCardPageChange: setPage });
    }
    const screen = await mount(Host, { ...base, onSubmit: async (form: typeof sent[number]) => {
      sent.push(form);
      const error = new apiModule.ShopError(402, "declined", null, "validation", apiModule.CARD_DECLINED_CODE, null, "Nada foi cobrado: confira os dados do cartão.");
      error.cardRefusalReason = reason as never;
      throw error;
    } });
    try {
      await settle();
      const footer = () => screen.element.querySelector(".shop-bar button")?.textContent ?? "";
      const onCardPage = () => Boolean(screen.element.querySelector("[data-card-page]"));
      const confirm = () => byText(screen.element, /^Confirmar cartão$/);

      // A conta escolhe o cartao salvo e confere o CVV no campo do provedor.
      await click(screen.element.querySelector(".shop-bar button"));
      await settle();
      await click(byText(screen.element, /4821/));
      await settle();
      await act(async () => events.validityChange({ errorMessages: [] }));
      await click(confirm());
      assert.equal(onCardPage(), false);
      assert.match(footer(), /Pagar com cartão/);
      await click(screen.element.querySelector('button[type="submit"]'));
      await settle();
      assert.equal(sent.length, 1);
      assert.equal(sent[0].payment.card?.savedCardId, card.id, "the saved card paid");
      assert.equal(tokens.length, 1);

      // A recusa por dado: o rodape faz a correcao, nunca "Pagar com cartao".
      assert.doesNotMatch(footer(), /Pagar com cartão/);
      await click(byText(screen.element, /^(Corrigir dados|Escolher parcelas)$/));
      await settle();
      assert.equal(onCardPage(), true, "the saved-card page opens again");
      assert.equal(confirm()?.disabled, false, "Confirmar is not locked after reopen");

      // Voltar SEM conferir: nada diz que o cartao esta pronto — nem o rodape,
      // nem a linha do cartao salvo (que dizia "Trocar").
      await click(screen.element.querySelector(".shop-cardpay__page-head button"));
      await settle();
      assert.equal(onCardPage(), false);
      assert.match(footer(), /^Adicionar cartão/);
      assert.equal(Boolean(screen.element.querySelector('button[type="submit"]')), false, "nothing submits the refused body");
      const row = screen.element.querySelector(".shop-cardpay__confirmed button")?.textContent ?? "";
      assert.equal(row, "Confirmar", "the saved-card row says what is missing");
      assert.equal(sent.length, 1); assert.equal(tokens.length, 1, "reopening and going back seal nothing");

      // E NAO E BECO: o rodape abre a pagina, "Confirmar cartao" destrava o
      // pagar, e so o toque em Pagar sela um token NOVO do mesmo campo.
      await click(screen.element.querySelector(".shop-bar button"));
      await settle();
      assert.equal(onCardPage(), true);
      await click(confirm());
      await settle();
      assert.equal(onCardPage(), false);
      assert.match(footer(), /Pagar com cartão/, "confirming again brings the pay verb back");
      assert.equal(screen.element.querySelector(".shop-cardpay__confirmed button")?.textContent, "Trocar");
      assert.equal(tokens.length, 1, "confirming does not tokenize");
      await click(screen.element.querySelector('button[type="submit"]'));
      await settle();
      assert.equal(sent.length, 2);
      assert.equal(tokens.length, 2, "the next payment seals a fresh CVV token");
      assert.notEqual(sent[1].payment.card?.token, sent[0].payment.card?.token);
      assert.deepEqual(tokens, [{ cardId: card.id }, { cardId: card.id }]);
    } finally { await screen.unmount(); }
  });
}
