import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as apiModule from "./api.ts";
import { PRIVACY_NOTICE_VERSION } from "./privacy-notice.ts";
import { createCheckoutDraft } from "./state/checkout-draft.ts";
import { React, act, click, input, loadComponent, mount } from "../../web/src/lib/test-support/component-harness.mjs";

const noop = () => {};
window.matchMedia = (media: string) => ({ media, matches: false, onchange: null,
  addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: () => true });
HTMLElement.prototype.scrollIntoView = noop;
let mounts = 0, destroys = 0, preparations = 0;
const sealed = { token: "component-test-token", paymentMethodId: "visa", installments: 1 };
const { CardPaymentForm } = loadComponent(fileURLToPath(new URL("./components/CardPaymentForm.tsx", import.meta.url)), {
  "../state/card-tokenization": {
    loadCardSdk: async () => class TestSdk {}, createCardSdk: () => ({}),
    mountSecureFields: (_sdk, _placeholders, _onBin, onFeedback) => {
          for (const kind of ["cardNumber", "expirationDate", "securityCode"]) onFeedback?.(kind, { valid: true }); mounts += 1; return { bin: () => "411111", destroy: () => { destroys += 1; } }; },
    resolvePaymentMethod: async () => null,
    prepareCardPayment: async () => { preparations += 1; return { ok: true, sealed }; },
    SECURE_FIELD_IDS: { cardNumber: "test-v5-number", expirationDate: "test-v5-expiry", securityCode: "test-v5-cvc" },
  },
});
const { CheckoutScreen } = loadComponent(fileURLToPath(new URL("./screens/CheckoutScreen.tsx", import.meta.url)), {
  "../api": apiModule, "../api.ts": apiModule,
  "../state/lazy-screens": { CardPaymentForm, prefetchCardForm: noop },
});
const { PaymentOverlay } = loadComponent(fileURLToPath(new URL("./components/PaymentOverlay.tsx", import.meta.url)));
const { CheckoutScreen: LoadingCardCheckout } = loadComponent(fileURLToPath(new URL("./screens/CheckoutScreen.tsx", import.meta.url)), {
  "../api": apiModule, "../api.ts": apiModule,
  "../state/lazy-screens": { CardPaymentForm: () => React.createElement('p', { role: 'status' }, 'Carregando campos seguros'), prefetchCardForm: noop },
});
const base = {
  store: { name: "Filial Teste", branchLabel: "Centro", currency: "BRL", locale: "pt-BR", timezone: "America/Sao_Paulo",
    variants: { checkout: "STEPS" }, capabilities: { coupon: false }, minOrderCents: 0, maxOrderCents: 100000, maxItems: 100,
    fulfillment: { pickup: true, delivery: true }, prepMinutes: { min: 20, max: 40 }, addressLabel: "Rua da Loja, 12",
    onlinePayment: { pix: "offered", requiredAboveCents: 0, card: { mode: "offered", provider: "mercadopago",
      publicKey: "TEST-PUBLIC-KEY", maxInstallments: 3, minInstallmentCents: 100 } },
    onDeliveryPayment: { cash: true, card: true, pix: true, voucher: true } },
  cart: { count: 1, subtotalCents: 1000, lines: [{ productId: "fixture", name: "Pedido", priceCents: 1000, quantity: 1, note: null }], stepQuantity: noop, remove: noop },
  availability: "open", fulfillment: "PICKUP", deliveryForm: null, deliveryQuote: null, couponCode: "",
  onFulfillmentChange: noop, onApplyCoupon: async () => false, onEditAddress: noop, onBack: noop, onEditLine: noop,
  onRemoveLine: noop, onForget: noop, customer: { name: "Cliente Teste", phone: "11987654321" }, rememberCustomer: false,
  onCustomerChange: noop, onRememberCustomer: noop, transactionState: "idle", onRecover: async () => {}, onSubmit: async () => {},
};
const account = { token: "checkout-session-fixture-proof", customerContextRef: "account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2",
  name: null, phone: "5511987654321", phoneMasked: "***4321", since: "2026-09-30T12:00:00Z",
  preferredBranchSlug: null, loyalty: null, addresses: [] };

test('CPF fiscal opcional viaja normalizado; invalido impede o envio', async () => {
  for (const [value, expected] of [['123.456.789-09', '12345678909'], ['', undefined], ['12345678900', null]]) {
    const sent: Array<{ fiscalRecipientTaxId?: string }> = [];
    const screen = await mount(CheckoutScreen, { ...base,
      store: { ...base.store, capabilities: { ...base.store.capabilities, fiscalReceipt: true } },
      checkoutStep: 2, draft: { ...createCheckoutDraft(), intent: 'PIX_ONLINE', fiscalRecipientTaxId: value }, onDraftChange: noop,
      onSubmit: async (form: { fiscalRecipientTaxId?: string }) => { sent.push(form); },
    });
    try {
      // Por etapas o CPF mora numa folha: a linha "CPF na nota" abre o campo.
      await click([...screen.element.querySelectorAll('.shop-checkout-extras__row')].find((row) => /CPF na nota/.test(row.textContent ?? '')));
      assert.ok(screen.element.querySelector('[aria-describedby="checkout-fiscal-hint"]'));
      await click(screen.element.querySelector('.shop-sheet__close'));
      await click(screen.element.querySelector('button[type="submit"]'));
      if (expected === null) { assert.equal(sent.length, 0); assert.match(screen.element.textContent ?? '', /Confira o CPF ou CNPJ/); }
      else { assert.equal(sent.length, 1); assert.equal(sent[0].fiscalRecipientTaxId, expected); }
    } finally { await screen.unmount(); }
  }
});

let gatedPreparations = 0;
function GatedCardForm({ ref }: { ref: unknown }) {
  React.useImperativeHandle(ref, () => ({ validateHolder: () => true, reopen: () => {}, seal: async () => {
    gatedPreparations += 1; return sealed;
  } }));
  return React.createElement("div", { "data-secure-fixture": true });
}
const { CheckoutScreen: GatedCheckout } = loadComponent(fileURLToPath(new URL("./screens/CheckoutScreen.tsx", import.meta.url)), {
  "../api": apiModule, "../api.ts": apiModule,
  "../state/lazy-screens": { CardPaymentForm: GatedCardForm, prefetchCardForm: noop },
  "../components/AccountCardPaymentForm": { AccountCardPaymentForm: GatedCardForm },
});

test("STEPS: a 1a etapa pede entrega E contato; sem WhatsApp e nome validos nao avanca, e o contato nao aparece nas outras", async () => {
  const screen = await mount(CheckoutScreen, { ...base, customer: { name: "", phone: "" } });
  try {
    const form = () => screen.element.querySelector("form")!;
    const who = () => screen.element.querySelector(".shop-checkout-who") as HTMLElement;
    assert.equal(who().hidden, false, "o contato mora na 1a etapa");
    await click(screen.element.querySelector(".shop-bar button"));
    assert.equal(form().getAttribute("data-checkout-step"), "0", "sem contato valido, fica na 1a etapa");
    assert.ok(screen.element.querySelector('.shop-checkout-who [role="alert"]'), "o campo que falta e apontado");
    await input(screen.element.querySelector('input[type="tel"]'), "11987654321");
    await input(screen.element.querySelector('input[autocomplete="name"]'), "Cliente Teste");
    await click(screen.element.querySelector(".shop-bar button"));
    assert.equal(form().getAttribute("data-checkout-step"), "1");
    assert.equal(who().hidden, true, "na etapa de pagamento o contato nao aparece");
    assert.equal(form().getAttribute("data-step-dir"), null, "avancar entra pela direita");
    await click(screen.element.querySelector(".shop-co__back"));
    assert.equal(form().getAttribute("data-checkout-step"), "0");
    assert.equal(form().getAttribute("data-step-dir"), "back", "voltar entra pela esquerda");
  } finally { await screen.unmount(); }
});

test("STEPS never submits early and records presentation of the notice without inventing consent", async () => {
  const submitted: Array<{ privacyNoticeVersion: string | null; privacyNoticePresentedVersion: string | null }> = [];
  const screen = await mount(CheckoutScreen, { ...base, onSubmit: async (form: typeof submitted[number]) => { submitted.push(form); } });
  try {
    const next = () => screen.element.querySelector(".shop-bar button")!;
    assert.equal(screen.element.querySelector('button[type="submit"]'), null);
    assert.equal((screen.element.querySelector('.shop-checkout-steps li:last-child button') as HTMLButtonElement).disabled, true);
    await click(next()); assert.equal(submitted.length, 0);
    assert.equal(screen.element.querySelector('form')?.getAttribute('data-checkout-step'), "1");
    await click(screen.element.querySelector('input[name="payment"][value="PIX_ONLINE"]'));
    await click(next()); assert.equal(submitted.length, 0);
    assert.equal(screen.element.querySelector('form')?.getAttribute('data-checkout-step'), "2");
    const guest = screen.element.querySelector('[aria-labelledby="checkout-contact-title"]')!;
    const review = screen.element.querySelector('.shop-checkout-review')!;
    assert.equal(review.compareDocumentPosition(guest) & window.Node.DOCUMENT_POSITION_FOLLOWING, window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(screen.element.querySelector('.shop-co__consent input'), null);
    assert.match(screen.element.querySelector('.shop-co__privacy-summary')?.textContent ?? '', /concluir o pedido/);
    assert.equal(screen.element.querySelector('[role="dialog"]'), null);
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].privacyNoticeVersion, null);
    assert.equal(submitted[0].privacyNoticePresentedVersion, PRIVACY_NOTICE_VERSION);
  } finally { await screen.unmount(); }
});

test("the store no longer schedules: no when block, no when row in review, and the order is always for now (onda R3)", async () => {
  for (const enabled of [false, true]) {
    const changed: number[] = [];
    const sent: Array<{ scheduledFor: string | null }> = [];
    const screen = await mount(CheckoutScreen, { ...base,
      store: { ...base.store, schedule: { enabled, minLeadMinutes: 30, maxDays: 7, slotMinutes: 30 } },
      checkoutStep: 2, onCheckoutStepChange: (step: number) => changed.push(step),
      // Um rascunho antigo do aparelho ainda pode carregar "para mais tarde".
      draft: { ...createCheckoutDraft(), intent: "PIX_ONLINE", scheduleMode: "later", scheduleAt: "2026-10-05T19:30" }, onDraftChange: noop,
      onSubmit: async (form: { scheduledFor: string | null }) => { sent.push(form); },
    });
    try {
      const review = screen.element.querySelector('.shop-checkout-review')!;
      assert.equal(review.querySelector('[aria-label="Alterar quando"]'), null);
      // Entrega, quem recebe e pagamento (19/11/2026: o contato passou para a 1a etapa e ganhou linha na revisao).
      assert.equal(review.querySelectorAll('.shop-checkout-review__row').length, 3);
      assert.match(review.textContent ?? '', /Quem recebe/);
      assert.match(review.textContent ?? '', /Pagamento/);
      assert.equal(screen.element.querySelector('.shop-checkout-when, input[name="schedule"], input[type="datetime-local"]'), null);
      await click(screen.element.querySelector('button[type="submit"]'));
      assert.equal(sent.length, 1);
      assert.equal(sent[0].scheduledFor, null, "the frozen submit receives an order for now");
      assert.deepEqual(changed, []);
    } finally { await screen.unmount(); }
  }
});

test("required account on a SINGLE store keeps one page: the verb leads to sign-in and nothing prepares or submits (m36)", async () => {
  let authRequests = 0, submitted = 0;
  gatedPreparations = 0;
  const props = { ...base, store: { ...base.store, requireCustomerAccountBeforePayment: true, variants: { checkout: "SINGLE" } },
    draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
    onBeforePayment: () => { authRequests += 1; }, onSubmit: async () => { submitted += 1; } };
  const screen = await mount(GatedCheckout, props);
  try {
    const form = screen.element.querySelector("form")!;
    assert.equal(form.getAttribute("data-checkout-step"), null, "the variant decides the shape; the account only gates access");
    assert.equal(screen.element.querySelector(".shop-checkout-steps"), null);
    const verb = screen.element.querySelector(".shop-bar button") as HTMLButtonElement;
    assert.match(verb.textContent ?? "", /Entrar para fazer o pedido/);
    assert.equal(verb.type, "button");
    await click(verb);
    assert.equal(authRequests, 1);
    // O cartao online explica por que os campos nao abriram, com a entrada.
    const cardLine = screen.element.querySelector(".shop-co__signin-card")!;
    assert.match(cardLine.textContent ?? "", /Entre na sua conta para pagar com cartão/);
    assert.equal(screen.element.querySelector("[data-secure-fixture]"), null);
    await click(cardLine.querySelector("button"));
    assert.equal(authRequests, 2);
    await act(async () => { form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
    assert.equal(authRequests, 3, "Enter and synthetic submits still hit the account gate");
    assert.equal(gatedPreparations, 0);
    assert.equal(submitted, 0);
  } finally { await screen.unmount(); }
});

test("choosing the card without the required account stays on the page instead of jumping to sign-in (m36)", async () => {
  const cardPages: boolean[] = [];
  const screen = await mount(GatedCheckout, { ...base, store: { ...base.store, requireCustomerAccountBeforePayment: true, variants: { checkout: "SINGLE" } },
    onCardPageChange: (open: boolean) => cardPages.push(open), onBeforePayment: noop });
  try {
    await click(screen.element.querySelector('input[name="payment"][value="CARD_ONLINE"]'));
    assert.deepEqual(cardPages, [], "the card page would be the sign-in screen; the inline line explains instead");
    assert.ok(screen.element.querySelector(".shop-co__signin-card"));
  } finally { await screen.unmount(); }
});

test("required account on a STEPS store gates step changes and synthetic submits before any card preparation or order command", async () => {
  let authRequests = 0, submitted = 0;
  gatedPreparations = 0;
  const props = { ...base, store: { ...base.store, requireCustomerAccountBeforePayment: true, variants: { checkout: "STEPS" } },
    draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
    onBeforePayment: () => { authRequests += 1; }, onSubmit: async () => { submitted += 1; } };
  const screen = await mount(GatedCheckout, props);
  try {
    assert.equal(screen.element.querySelector("form")?.getAttribute("data-checkout-step"), "0");
    await click(screen.element.querySelector(".shop-bar button"));
    assert.equal(authRequests, 1);
    assert.equal(screen.element.querySelector("form")?.getAttribute("data-checkout-step"), "0");
    await screen.render({ ...props, checkoutStep: 2 });
    await click(screen.element.querySelectorAll(".shop-checkout-steps button")[1]);
    assert.equal(authRequests, 2, "returning to the payment tab cannot bypass the account requirement");
    await act(async () => { screen.element.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
    assert.equal(authRequests, 3);
    assert.equal(gatedPreparations, 0);
    assert.equal(submitted, 0);
  } finally { await screen.unmount(); }
});

test("restoring the account locks both UI and synthetic submit before mounting or preparing PSP fields", async () => {
  gatedPreparations = 0;
  const submitted: unknown[] = [];
  const props = { ...base, store: { ...base.store, requireCustomerAccountBeforePayment: true }, customerAccount: account,
    customer: { name: "", phone: account.phone }, checkoutStep: 2,
    draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
    onSubmit: async (value: unknown) => { submitted.push(value); } };
  const screen = await mount(GatedCheckout, { ...props, accountBusy: true });
  try {
    assert.equal(screen.element.querySelector("[data-secure-fixture]"), null, "unsettled account identity cannot initialize the PSP form");
    const submit = screen.element.querySelector('button[type="submit"]') as HTMLButtonElement;
    assert.equal(submit.disabled, true);
    assert.ok([...screen.element.querySelectorAll<HTMLButtonElement>(".shop-checkout-steps button")].every(button => button.disabled));
    await act(async () => { screen.element.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
    assert.equal(gatedPreparations, 0); assert.deepEqual(submitted, []);
    await screen.render({ ...props, accountBusy: false });
    assert.ok(screen.element.querySelector("[data-secure-fixture]"), "the authenticated form mounts when the account is ready");
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(gatedPreparations, 1); assert.equal(submitted.length, 1);
  } finally { await screen.unmount(); }
});

test("a phone/password account without a profile name can order without borrowing a device name or inventing consent", async () => {
  const submitted: Array<{ name: string; phone: string; privacyNoticeVersion: string | null; privacyNoticePresentedVersion: string | null }> = [];
  const screen = await mount(CheckoutScreen, { ...base, store: { ...base.store, requireCustomerAccountBeforePayment: true },
    customerAccount: account, customer: { name: "", phone: account.phone }, checkoutStep: 2,
    draft: { ...createCheckoutDraft(), intent: "PIX_ONLINE" }, onDraftChange: noop,
    onSubmit: async (value: typeof submitted[number]) => { submitted.push(value); } });
  try {
    assert.equal((screen.element.querySelector('input[autocomplete="name"]') as HTMLInputElement).value, "");
    assert.equal((screen.element.querySelector('input[type="tel"]') as HTMLInputElement).disabled, true);
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].phone, "11987654321");
    assert.equal(submitted[0].name, "Cliente da loja", "the order uses a neutral display label, never an inherited person");
    assert.equal(submitted[0].privacyNoticeVersion, null);
    assert.equal(submitted[0].privacyNoticePresentedVersion, PRIVACY_NOTICE_VERSION);
    assert.equal(screen.element.querySelector('input[autocomplete="name"]')?.getAttribute("aria-invalid"), null);
  } finally { await screen.unmount(); }
});

test("card presentation/steps retain holder and SDK containers; visual confirmation never tokenizes", async () => {
  mounts = 0; destroys = 0; preparations = 0;
  let submitted = 0;
  const props = { ...base, checkoutStep: 1, onCheckoutStepChange: noop, onCardPageChange: noop,
    onSubmit: async () => { submitted += 1; } };
  const screen = await mount(CheckoutScreen, props);
  try {
    await click(screen.element.querySelector('input[name="payment"][value="CARD_ONLINE"]'));
    await act(async () => { await Promise.resolve(); });
    const holder = screen.element.querySelector('input[autocomplete="cc-name"]') as HTMLInputElement;
    const secure = screen.element.querySelector('#test-v5-number')!;
    await input(holder, 'Cliente Titular');
    await input(screen.element.querySelector('.shop-cardpay input[inputmode="numeric"]'), '11144477735');
    await click(screen.element.querySelector('.shop-cardpay__confirm'));
    assert.equal(preparations, 0); assert.equal(submitted, 0);
    assert.match(screen.element.querySelector('.shop-cardpay__confirmed')?.textContent ?? '', /Cartão pronto(?! para)/);
    await click(screen.element.querySelector('input[name="card-installments"][value="3"]'));
    assert.match(screen.element.querySelector('.shop-cardpay__confirm')?.textContent ?? '', /3x de R\$\s*3,33/);
    await click(screen.element.querySelector('.shop-cardpay__confirm'));
    await screen.render({ ...props, cardPage: true });
    assert.equal(screen.element.querySelector('input[autocomplete="cc-name"]'), holder);
    assert.equal(screen.element.querySelector('#test-v5-number'), secure);
    assert.match(screen.element.querySelector('.shop-cardpay__preview')?.textContent ?? '', /•••• •••• •••• ••••/);
    await click(screen.element.querySelector('.shop-cardpay__preview-card'));
    assert.equal(screen.element.querySelector('.shop-cardpay__preview-card')?.getAttribute('aria-pressed'), 'true');
    const cvcFrame = document.createElement('iframe');
    const numberFrame = document.createElement('iframe');
    screen.element.querySelector('#test-v5-cvc')!.append(cvcFrame);
    screen.element.querySelector('#test-v5-number')!.append(numberFrame);
    await act(async () => { numberFrame.focus(); window.dispatchEvent(new window.Event('blur')); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(screen.element.querySelector('.shop-cardpay__preview-card')?.getAttribute('aria-pressed'), 'false');
    await act(async () => { cvcFrame.focus(); window.dispatchEvent(new window.Event('blur')); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(screen.element.querySelector('.shop-cardpay__preview-card')?.getAttribute('aria-pressed'), 'true');
    assert.equal(preparations, 0); assert.equal(mounts, 1);
    await screen.render({ ...props, cardPage: false, checkoutStep: 2 });
    assert.equal(screen.element.querySelector('input[autocomplete="cc-name"]'), holder);
    assert.equal(Boolean(screen.element.querySelector('#test-v5-number')?.closest('[hidden]')), true);
    assert.equal(holder.value, 'Cliente Titular');
    assert.deepEqual({ mounts, destroys, preparations }, { mounts: 1, destroys: 0, preparations: 0 });
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(preparations, 1); assert.equal(submitted, 1);
  } finally { await screen.unmount(); }
  assert.equal(destroys, 1);
});

test("delivery step cannot proceed with a saved address until a fresh quote is confirmed", async () => {
  let selected = 0;
  const screen = await mount(CheckoutScreen, { ...base, fulfillment: 'DELIVERY',
    savedAddresses: [{ id: 'local-address', label: 'Casa', postalCode: '01001000', number: '42', complement: '', reference: '' }],
    onSelectAddress: () => { selected += 1; } });
  try {
    await click(screen.element.querySelector('input[name="saved-delivery-address"]')); assert.equal(selected, 1);
    await click(screen.element.querySelector('.shop-bar button'));
    assert.equal(screen.element.querySelector('form')?.getAttribute('data-checkout-step'), '0');
    assert.equal(screen.element.querySelector('.shop-saved-addresses')?.textContent?.includes('Rua inventada'), false);
  } finally { await screen.unmount(); }
});

test("a closed branch with scheduling disabled cannot advance or send via a synthetic submit", async () => {
  let submitted = 0;
  const screen = await mount(CheckoutScreen, { ...base, availability: 'closed', canScheduleWhenClosed: true,
    store: { ...base.store, schedule: { enabled: false, minLeadMinutes: 30, maxDays: 7, slotMinutes: 30 } },
    onSubmit: async () => { submitted += 1; } });
  try {
    assert.equal(screen.element.querySelector('input[type="datetime-local"]'), null);
    assert.equal((screen.element.querySelector('.shop-bar button') as HTMLButtonElement).disabled, true);
    await act(async () => { screen.element.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(submitted, 0);
    assert.match(screen.element.querySelector('.shop-error')?.textContent ?? '', /aceitando pedidos/);
  } finally { await screen.unmount(); }
});

test("unknown outcome keeps the existing recovery action reachable and contains keyboard focus", async () => {
  let recoveries = 0;
  const screen = await mount(CheckoutScreen, { ...base, transactionState: 'unknown', onRecover: async () => { recoveries += 1; } });
  try {
    const overlay = screen.element.querySelector('.shop-payment-overlay')!;
    const recovery = overlay.querySelector('.shop-error button') as HTMLButtonElement;
    assert.equal(overlay.getAttribute('role'), 'dialog');
    assert.equal(overlay.getAttribute('aria-modal'), 'true');
    assert.equal(recovery.disabled, false);
    await click(recovery); assert.equal(recoveries, 1);
    await act(async () => { (screen.element.querySelector('input[type="tel"]') as HTMLElement).focus(); });
    assert.equal(overlay.contains(document.activeElement), true);
    await screen.render({ ...base, transactionState: 'unknown', captchaPending: true });
    assert.equal(screen.element.querySelector('.shop-payment-overlay'), null, 'no competing focus trap while the CAPTCHA dialog owns focus');
    await screen.render({ ...base, transactionState: 'idle' });
    assert.equal(screen.element.querySelector('.shop-payment-overlay'), null);
  } finally { await screen.unmount(); }
});

test("processing presentation uses bank copy and card art only for card; amount is caller-derived", async () => {
  const overlay = await mount(PaymentOverlay, { card: false, amount: 'R$ 10,00' });
  try {
    assert.match(overlay.element.textContent ?? '', /Enviando seu pedido/);
    assert.equal(overlay.element.querySelector('.shop-payment-overlay__art'), null);
    assert.match(overlay.element.textContent ?? '', /R\$ 10,00/);
    await overlay.render({ card: true, amount: 'R$ 10,00' });
    assert.match(overlay.element.textContent ?? '', /Falando com o seu banco/);
    assert.ok(overlay.element.querySelector('.shop-payment-overlay__art'));
  } finally { await overlay.unmount(); }
});

test("physical terminal choice reaches the order note and does not leak to online Pix", async () => {
  for (const finalIntent of ["CARD_ON_DELIVERY", "PIX_ONLINE"]) {
    const sent: Array<{ payment: { intent: string; note: string; card: unknown; tenderedCents: number | null } }> = [];
    preparations = 0;
    const screen = await mount(CheckoutScreen, { ...base,
      onSubmit: async (form: typeof sent[number]) => { sent.push(form); } });
    try {
      await click(screen.element.querySelector('.shop-bar button'));
      await click(screen.element.querySelector('input[name="payment"][value="CARD_ON_DELIVERY"]'));
      assert.equal((screen.element.querySelector('input[name="terminal-card-kind"][value="CREDIT"]') as HTMLInputElement).checked, true);
      await click(screen.element.querySelector('input[name="terminal-card-kind"][value="DEBIT"]'));
      if (finalIntent === "PIX_ONLINE") await click(screen.element.querySelector('input[name="payment"][value="PIX_ONLINE"]'));
      await click(screen.element.querySelector('.shop-bar button'));
      if (finalIntent === "CARD_ON_DELIVERY") assert.match(screen.element.querySelector('.shop-checkout-review')?.textContent ?? '', /Débito/);
      await click(screen.element.querySelector('button[type="submit"]'));
      assert.equal(sent.length, 1);
      assert.equal(sent[0].payment.intent, finalIntent);
      assert.equal(sent[0].payment.note, finalIntent === "CARD_ON_DELIVERY" ? "Débito" : "");
      assert.equal(sent[0].payment.card, null);
      assert.equal(sent[0].payment.tenderedCents, null);
      assert.equal(preparations, 0, 'the physical terminal never invokes the online SDK');
    } finally { await screen.unmount(); }
  }
});

test("STEPS cannot skip holder validation while the lazy card form has no mounted handle", async () => {
  const changes: number[] = [];
  const screen = await mount(LoadingCardCheckout, { ...base, checkoutStep: 1, onCheckoutStepChange: (step: number) => changes.push(step) });
  try {
    await click(screen.element.querySelector('input[name="payment"][value="CARD_ONLINE"]'));
    await click(screen.element.querySelector('.shop-bar button'));
    assert.deepEqual(changes, []);
    assert.match(screen.element.querySelector('.shop-error')?.textContent ?? '', /campos seguros/);
  } finally { await screen.unmount(); }
});


test('SINGLE guest adds the card then pays; review shares profile, item lines and totals', async () => {
  let cardPage=false;
  const props={...base,store:{...base.store,variants:{checkout:'SINGLE'}},onCardPageChange:(open:boolean)=>{cardPage=open;}};
  const screen=await mount(CheckoutScreen,props);
  try {
    await click(screen.element.querySelector('input[value="CARD_ONLINE"]'));
    await act(async()=>{await Promise.resolve();});
    assert.match(screen.element.querySelector('.shop-bar button').textContent,/Adicionar cartão/);
    await screen.render({...props,cardPage:true});
    await input(screen.element.querySelector('input[autocomplete="cc-name"]'),'Cliente Teste');
    await input(screen.element.querySelector('.shop-cardpay input[inputmode="numeric"]'),'11144477735');
    await click(screen.element.querySelector('.shop-cardpay__confirm'));assert.equal(cardPage,false);
    await screen.render({...props,cardPage:false});
    assert.match(screen.element.querySelector('.shop-bar button').textContent,/Pagar com cartão/);
    const receipt=screen.element.querySelector('[aria-labelledby="checkout-contact-title"]');
    assert.ok(receipt.querySelector('.shop-checkout-receipt__line'));
    assert.match(receipt.textContent,/Subtotal/);assert.equal(screen.element.querySelector('.shop-co__mobilesummary'),null);
  } finally {await screen.unmount();}
});


test('native Continuar click cannot reuse the node to submit review or retain an old scroll position', async () => {
  let submits=0;const screen=await mount(CheckoutScreen,{...base,onSubmit:async()=>{submits++;}});
  try{
    const grid=screen.element.querySelector('.shop-co__grid') as HTMLElement;
    await act(async()=>{(screen.element.querySelector('.shop-bar button') as HTMLButtonElement).click();});
    await act(async()=>{(screen.element.querySelector('input[value="PIX_ONLINE"]') as HTMLInputElement).click();});
    grid.scrollTop=618; let nativeClick: MouseEvent | null = null;
    const continueButton = screen.element.querySelector('.shop-bar button') as HTMLButtonElement;
    continueButton.addEventListener('click', event => { nativeClick = event; }, { once: true });
    await act(async()=>{continueButton.click();});
    assert.equal(nativeClick?.defaultPrevented,true,'cancel native activation before this same DOM node becomes submit');
    assert.equal(screen.element.querySelector('form').getAttribute('data-checkout-step'),'2');
    assert.equal(submits,0);assert.equal(screen.element.querySelector('#checkout-privacy-error'),null);
    assert.equal(grid.scrollTop,0);assert.equal(screen.element.querySelector('.shop-co__consent input'),null);
    assert.ok(screen.element.querySelector('.shop-co__privacy-link'));
    grid.scrollTop=400;await screen.render({...base,checkoutStep:2,cardPage:true});grid.scrollTop=618;
    await screen.render({...base,checkoutStep:2,cardPage:false});assert.equal(grid.scrollTop,0);
  }finally{await screen.unmount();}
});

/*
 * O CARTAO RECUSADO DE VEZ (P0 de 02/10/2026). O teste real do dono: R$ 0,10
 * no cartao, o provedor recusou a CRIACAO com a causa 4037 e a loja ficou em
 * "verificando pagamento" sem saida. Com a API devolvendo o 402
 * `PUBLIC_ORDER_CARD_DECLINED` e o motivo, a tela diz que nao pagou, diz o
 * motivo e oferece as duas saidas — sem enviar nada sozinha.
 */
const AMOUNT_REFUSAL = "Nada foi cobrado: valor não aceito no cartão.";
function declined(message: string | null) {
  return new apiModule.ShopError(402, message ?? "declined", null, "validation", apiModule.CARD_DECLINED_CODE, null, message);
}

test("definitive card refusal shows the server reason with Pix and another card, never 'verificando' (P0)", async () => {
  gatedPreparations = 0;
  const sent: Array<{ payment: { intent: string } }> = [];
  const cardPages: boolean[] = [];
  let fail = true;
  const props = { ...base, store: { ...base.store, variants: { checkout: "SINGLE" } },
    draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
    onSubmit: async (form: typeof sent[number]) => { sent.push(form); if (fail) throw declined(AMOUNT_REFUSAL); } };
  const screen = await mount(GatedCheckout, props);
  try {
    await click(screen.element.querySelector('button[type="submit"]'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(sent.length, 1);
    const refusal = screen.element.querySelector(".shop-co__cardrefusal")!;
    assert.equal(refusal.getAttribute("role"), "alert");
    assert.match(refusal.textContent ?? "", /Não foi possível pagar com cartão\./);
    assert.match(refusal.textContent ?? "", /valor não aceito no cartão/);
    assert.doesNotMatch(screen.element.textContent ?? "", /verificando|Verificando/);
    const [pix, other] = [...refusal.querySelectorAll("button")];
    // A saida diz o que FAZ: troca a forma; quem paga e o rodape (UX R3, m6).
    assert.match(pix.textContent ?? "", /Trocar para Pix/);
    // Sem motivo (API anterior): a segunda saida diz o que faz (UX R4, m2).
    assert.match(other.textContent ?? "", /Digitar de novo/);
    assert.equal(document.activeElement, pix, "focus lands on the first way out");
    // "Digitar de novo": formulario remontado (campos limpos) e a
    // pagina do cartao aberta; nada enviado.
    const before = screen.element.querySelector("[data-secure-fixture]");
    await screen.render({ ...props, onCardPageChange: (open: boolean) => cardPages.push(open) });
    await click(screen.element.querySelector(".shop-co__cardrefusal button:last-child"));
    assert.deepEqual(cardPages, [true]);
    assert.equal(screen.element.querySelector(".shop-co__cardrefusal"), null);
    assert.notEqual(screen.element.querySelector("[data-secure-fixture]"), before, "the secure fields remount empty");
    assert.equal(sent.length, 1);
  } finally { await screen.unmount(); }
});

test("after a definitive refusal, Trocar para Pix switches the form and the next tap orders with Pix (P0)", async () => {
  const sent: Array<{ payment: { intent: string; card: unknown } }> = [];
  // Rascunho local (sem `draft`): a troca de forma precisa poder acontecer.
  const screen = await mount(GatedCheckout, { ...base, store: { ...base.store, variants: { checkout: "SINGLE" } },
    onSubmit: async (form: typeof sent[number]) => { sent.push(form); if (form.payment.intent === "CARD_ONLINE") throw declined(null); } });
  try {
    await click(screen.element.querySelector('input[name="payment"][value="CARD_ONLINE"]'));
    await click(screen.element.querySelector('button[type="submit"]'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    // Sem frase do servidor, a frase propria: nada foi cobrado.
    assert.match(screen.element.querySelector(".shop-co__cardrefusal")?.textContent ?? "", /Nada foi cobrado/);
    await click(screen.element.querySelector(".shop-co__cardrefusal button"));
    assert.equal(screen.element.querySelector(".shop-co__cardrefusal"), null);
    const submit = screen.element.querySelector('button[type="submit"]')!;
    assert.match(submit.textContent ?? "", /Pagar com Pix/);
    await click(submit);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].payment.intent, "PIX_ONLINE");
    assert.equal(sent[1].payment.card, null);
  } finally { await screen.unmount(); }
});

test("without online Pix the first way out leads back to the payment choice instead of promising Pix (P0)", async () => {
  const screen = await mount(GatedCheckout, { ...base,
    store: { ...base.store, variants: { checkout: "SINGLE" }, onlinePayment: { ...base.store.onlinePayment, pix: "disabled" } },
    draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" },
    onSubmit: async () => { throw declined(AMOUNT_REFUSAL); } });
  try {
    await click(screen.element.querySelector('button[type="submit"]'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    const actions = [...screen.element.querySelectorAll(".shop-co__cardrefusal button")].map(button => button.textContent);
    assert.deepEqual(actions, ["Escolher outra forma de pagamento", "Digitar de novo"]);
  } finally { await screen.unmount(); }
});

/*
 * AS SAIDAS PELO MOTIVO FECHADO DO 402 (onda R4, contrato k1; UX m7 da R3).
 * Na recusa por VALOR outro cartao recebe a mesma recusa: so a troca de forma
 * fica. Num DADO recusado (cartao, CPF, e-mail, parcelas) a saida e corrigir o
 * mesmo formulario. Na do emissor, outro cartao pode passar. Sem motivo (API
 * anterior), as duas saidas de sempre. E a frase fora do teto de 50
 * caracteres cede a reserva curta: a regra das duas linhas nao depende de
 * quem escreveu a frase.
 */
test("the refusal reason picks the ways out: amount hides another card, data fixes the form, issuer keeps another card (R4)", async () => {
  /*
   * CORRECOES DA R4 (revisao de UX da R4, M1, m1 e m2): o RODAPE faz o mesmo
   * que a saida do bloco — nunca mais "Pagar com cartao" com o corpo que
   * acabou de ser recusado (valor e dados); o DADO volta no MESMO formulario
   * (nada remonta); token, emissor e generico renascem o formulario, com o
   * rotulo que diz o que acontece ("Digitar de novo"); e so o emissor
   * (e o generico, e a API anterior) mantem "Pagar com cartao" no rodape.
   */
  const exitsFor = async (reason: string | null, message = AMOUNT_REFUSAL, via = ".shop-co__cardrefusal button:last-child") => {
    const cardPages: boolean[] = [];
    const sent: unknown[] = [];
    const props = { ...base, store: { ...base.store, variants: { checkout: "SINGLE" } },
      draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
      onSubmit: async (form: unknown) => { sent.push(form); const error = declined(message); error.cardRefusalReason = reason as never; throw error; } };
    const screen = await mount(GatedCheckout, props);
    try {
      await click(screen.element.querySelector('button[type="submit"]'));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      const refusal = screen.element.querySelector(".shop-co__cardrefusal")!;
      const actions = [...refusal.querySelectorAll("button")].map(button => button.textContent);
      const text = refusal.querySelector("p")?.textContent ?? "";
      const footer = screen.element.querySelector(".shop-bar button")?.textContent ?? "";
      const before = screen.element.querySelector("[data-secure-fixture]");
      let remounted: boolean | null = null;
      if (actions.length > 1) {
        await screen.render({ ...props, onCardPageChange: (open: boolean) => cardPages.push(open) });
        await click(screen.element.querySelector(via));
        remounted = screen.element.querySelector("[data-secure-fixture]") !== before;
      }
      return { actions, text, footer, cardPages, remounted, sent: sent.length };
    } finally { await screen.unmount(); }
  };
  const amount = await exitsFor("AMOUNT");
  assert.deepEqual(amount.actions, ["Trocar para Pix"]);
  assert.match(amount.footer, /^Trocar para Pix/, "the footer takes the same way out instead of paying again");
  assert.doesNotMatch(amount.footer, /Pagar com cartão/);
  for (const reason of ["CARD_DATA", "PAYER_DOCUMENT", "PAYER_EMAIL"]) {
    const data = await exitsFor(reason, "Nada foi cobrado: confira os dados do cartão.");
    assert.deepEqual(data.actions, ["Trocar para Pix", "Corrigir dados"], reason);
    assert.match(data.footer, /^Corrigir dados/, reason);
    assert.deepEqual(data.cardPages, [true], reason + ": the card page opens");
    assert.equal(data.remounted, false, reason + ": the typed card stays (no remount)");
  }
  const installments = await exitsFor("INSTALLMENTS", "Nada foi cobrado: escolha outras parcelas.");
  assert.deepEqual(installments.actions, ["Trocar para Pix", "Escolher parcelas"]);
  assert.match(installments.footer, /^Escolher parcelas/);
  assert.equal(installments.remounted, false);
  // O rodape faz o mesmo que o bloco: tocar nele abre a mesma pagina.
  const viaFooter = await exitsFor("PAYER_DOCUMENT", "Nada foi cobrado: o CPF não foi aceito.", ".shop-bar button");
  assert.deepEqual(viaFooter.cardPages, [true]);
  assert.equal(viaFooter.remounted, false);
  assert.equal(viaFooter.sent, 1, "no way out sends anything");
  const token = await exitsFor("CARD_TOKEN", "Nada foi cobrado: digite o cartão de novo.");
  assert.deepEqual(token.actions, ["Trocar para Pix", "Digitar de novo"]);
  assert.match(token.footer, /^Digitar de novo/);
  assert.equal(token.remounted, true);
  for (const reason of ["ISSUER_DECLINED", "GENERIC", null]) {
    const issuer = await exitsFor(reason);
    assert.deepEqual(issuer.actions, ["Trocar para Pix", "Digitar de novo"], String(reason));
    assert.match(issuer.footer, /Pagar com cartão/, String(reason) + ": trying again from the footer is legitimate");
    assert.equal(issuer.remounted, true, String(reason));
  }
  const long = await exitsFor("ISSUER_DECLINED", "Nada foi cobrado: uma frase longa demais para caber em duas linhas a 360 px.");
  assert.match(long.text, /Não foi possível pagar com cartão\. Nada foi cobrado\. Tente outro cartão\./);
});

test("an amount refusal holds the footer only for THAT total, and Corrigir dados keeps the typed holder with focus on the refused field (R4)", async () => {
  // O TOTAL MUDOU (a pessoa tirou um item): a recusa por valor era daquele
  // total, e o rodape volta a pagar.
  const props = { ...base, store: { ...base.store, variants: { checkout: "SINGLE" } },
    draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
    onSubmit: async () => { const error = declined(AMOUNT_REFUSAL); error.cardRefusalReason = "AMOUNT"; throw error; } };
  const screen = await mount(GatedCheckout, props);
  try {
    await click(screen.element.querySelector('button[type="submit"]'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.match(screen.element.querySelector(".shop-bar button")?.textContent ?? "", /^Trocar para Pix/);
    await screen.render({ ...props, cart: { ...base.cart, subtotalCents: 2000, lines: [{ ...base.cart.lines[0], priceCents: 2000 }] } });
    assert.match(screen.element.querySelector(".shop-bar button")?.textContent ?? "", /Pagar com cartão/);
  } finally { await screen.unmount(); }

  // O FORMULARIO DE VERDADE: o CPF recusado volta digitado, com o foco nele.
  preparations = 0;
  let sent = 0;
  function Host(hostProps: Record<string, unknown>) {
    const [page, setPage] = React.useState(false);
    return React.createElement(CheckoutScreen, { ...hostProps, cardPage: page, onCardPageChange: setPage });
  }
  const real = await mount(Host, { ...base, store: { ...base.store, variants: { checkout: "SINGLE" } },
    onSubmit: async () => { sent += 1; const error = declined("Nada foi cobrado: o CPF não foi aceito."); error.cardRefusalReason = "PAYER_DOCUMENT"; throw error; } });
  try {
    await click(real.element.querySelector('input[name="payment"][value="CARD_ONLINE"]'));
    await act(async () => { await Promise.resolve(); });
    await input(real.element.querySelector('input[autocomplete="cc-name"]'), "Cliente Titular");
    await input(real.element.querySelector('.shop-cardpay input[inputmode="numeric"]'), "11144477735");
    await input(real.element.querySelector('.shop-cardpay input[type="email"]'), "cliente@exemplo.com");
    await click(real.element.querySelector(".shop-cardpay__confirm"));
    await click(real.element.querySelector('button[type="submit"]'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(sent, 1); assert.equal(preparations, 1);
    assert.match(real.element.querySelector(".shop-bar button")?.textContent ?? "", /^Corrigir dados/);
    await click(real.element.querySelector(".shop-co__cardrefusal button:last-child"));
    await act(async () => { await new Promise(resolve => requestAnimationFrame(() => resolve(null))); });
    const taxId = real.element.querySelector('.shop-cardpay input[inputmode="numeric"]') as HTMLInputElement;
    assert.equal((real.element.querySelector('input[autocomplete="cc-name"]') as HTMLInputElement).value, "Cliente Titular");
    assert.equal(taxId.value.replace(/\D/g, ""), "11144477735");
    assert.equal((real.element.querySelector('.shop-cardpay input[type="email"]') as HTMLInputElement).value, "cliente@exemplo.com");
    assert.equal(document.activeElement, taxId, "focus lands on the refused CPF");
    assert.equal(sent, 1, "correcting sends nothing");
    assert.equal(preparations, 1, "and seals no token");

    // VOLTAR SEM MEXER EM NADA (nota N1 da revisao final de pagamento da R4):
    // o "Confirmar" foi desfeito junto, entao o rodape NAO volta a "Pagar com
    // cartao" com o corpo que acabou de ser recusado — pede o cartao de novo.
    await click(real.element.querySelector(".shop-cardpay__page-head button"));
    assert.equal(Boolean(real.element.querySelector("[data-card-page]")), false, "back on the order page");
    const footer = () => real.element.querySelector(".shop-bar button")?.textContent ?? "";
    assert.match(footer(), /^Adicionar cartão/, "the footer asks for the card again");
    assert.doesNotMatch(footer(), /Pagar com cartão/);
    // Booleanos, e nao o no: um AssertionError com o elemento do DOM no `actual`
    // estoura a memoria ao ser inspecionado, em vez de dizer o que falhou.
    assert.equal(Boolean(real.element.querySelector(".shop-cardpay__confirmed")), false, "the form no longer says the card is ready");
    assert.equal(Boolean(real.element.querySelector('button[type="submit"]')), false, "nothing left to submit the refused body");
    assert.equal(sent, 1); assert.equal(preparations, 1);

    // E NAO E BECO SEM SAIDA: o rodape abre a pagina com o que foi digitado,
    // "Confirmar" acende "Pagar com cartao" de novo, e o toque sela um token
    // NOVO dos mesmos campos (um envio a mais, uma preparacao a mais).
    await click(real.element.querySelector(".shop-bar button"));
    assert.equal((real.element.querySelector('input[autocomplete="cc-name"]') as HTMLInputElement).value, "Cliente Titular");
    await click(real.element.querySelector(".shop-cardpay__confirm"));
    assert.match(footer(), /Pagar com cartão/, "confirming again brings the pay verb back");
    await click(real.element.querySelector('button[type="submit"]'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.equal(sent, 2); assert.equal(preparations, 2, "the next payment seals a fresh token");
  } finally { await real.unmount(); }
});

test("opening the order note brings the field into view and focuses it; a note already open on return does not steal focus (X16)", async () => {
  const scrolled: Element[] = [];
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { scrolled.push(this); };
  try {
    const screen = await mount(CheckoutScreen, { ...base, store: { ...base.store, variants: { checkout: "SINGLE" } } });
    try {
      const details = screen.element.querySelector(".shop-co__optional") as HTMLDetailsElement;
      const textarea = details.querySelector("textarea")!;
      await act(async () => {
        details.open = true;
        details.dispatchEvent(new window.Event("toggle"));
        await new Promise(resolve => setTimeout(resolve, 40));
      });
      assert.ok(scrolled.includes(textarea), "the opened field is scrolled into the visible part of the scroller");
      assert.equal(document.activeElement, textarea);
    } finally { await screen.unmount(); }
    scrolled.length = 0;
    const back = await mount(CheckoutScreen, { ...base, store: { ...base.store, variants: { checkout: "SINGLE" } },
      draft: { ...createCheckoutDraft(), note: "Sem cebola" }, onDraftChange: noop });
    try {
      const details = back.element.querySelector(".shop-co__optional") as HTMLDetailsElement;
      await act(async () => { details.dispatchEvent(new window.Event("toggle")); await new Promise(resolve => setTimeout(resolve, 40)); });
      assert.notEqual(document.activeElement, details.querySelector("textarea"));
    } finally { await back.unmount(); }
  } finally { HTMLElement.prototype.scrollIntoView = original; }
});

/*
 * A RECUSA E DITA UMA VEZ, PELO ENVIO DIRETO (revisao de pagamento da R3, m4;
 * de engenharia, E8). A recuperacao ("Verificar meu pedido") nunca produz
 * `rejected` — no `sendFrozen` congelado, falha depois de tentativa anterior
 * vira `unknown` —, entao a prop que a "explicava" so repetia a recusa: a cada
 * remontagem (voltar a sacola e reabrir o fechamento) a frase reaparecia sem
 * envio novo. Ela saiu; este teste prova as duas metades.
 */
test("the direct-send refusal is explained once with the server reason, and a remount does not repeat it (P0)", async () => {
  const props = { ...base, store: { ...base.store, variants: { checkout: "SINGLE" } },
    draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
    onSubmit: async () => { throw declined(AMOUNT_REFUSAL); } };
  const direct = await mount(GatedCheckout, props);
  try {
    await click(direct.element.querySelector('button[type="submit"]'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    assert.match(direct.element.querySelector(".shop-co__cardrefusal")?.textContent ?? "", /Não foi possível pagar com cartão\.[\s\S]*valor não aceito no cartão/);
    await direct.render(props);
    assert.match(direct.element.querySelector(".shop-co__cardrefusal")?.textContent ?? "", /valor não aceito no cartão/, "a re-render keeps the same refusal");
  } finally { await direct.unmount(); }

  // Voltou a sacola e reabriu o fechamento: nenhum envio novo, nenhuma recusa.
  const remounted = await mount(GatedCheckout, props);
  try {
    assert.equal(remounted.element.querySelector(".shop-co__cardrefusal"), null, "a remount without a new send says nothing");
    // A recuperacao que termina ociosa tambem nao inventa recusa.
    await remounted.render({ ...props, transactionState: "recovering" });
    await remounted.render({ ...props, transactionState: "idle" });
    assert.equal(remounted.element.querySelector(".shop-co__cardrefusal"), null);
  } finally { await remounted.unmount(); }
});
