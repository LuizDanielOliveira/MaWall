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

let gatedPreparations = 0;
function GatedCardForm({ ref }: { ref: unknown }) {
  React.useImperativeHandle(ref, () => ({ validateHolder: () => true, seal: async () => {
    gatedPreparations += 1; return sealed;
  } }));
  return React.createElement("div", { "data-secure-fixture": true });
}
const { CheckoutScreen: GatedCheckout } = loadComponent(fileURLToPath(new URL("./screens/CheckoutScreen.tsx", import.meta.url)), {
  "../api": apiModule, "../api.ts": apiModule,
  "../state/lazy-screens": { CardPaymentForm: GatedCardForm, prefetchCardForm: noop },
  "../components/AccountCardPaymentForm": { AccountCardPaymentForm: GatedCardForm },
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

test("review omits when and its edit action when scheduling is disabled, preserving enabled scheduling", async () => {
  for (const enabled of [false, true]) {
    const changed: number[] = [];
    const screen = await mount(CheckoutScreen, { ...base,
      store: { ...base.store, schedule: { enabled, minLeadMinutes: 30, maxDays: 7, slotMinutes: 30 } },
      checkoutStep: 2, onCheckoutStepChange: (step: number) => changed.push(step),
      draft: { ...createCheckoutDraft(), intent: "PIX_ONLINE" }, onDraftChange: noop,
    });
    try {
      const review = screen.element.querySelector('.shop-checkout-review')!;
      const changeWhen = review.querySelector('[aria-label="Alterar quando"]');
      assert.equal(Boolean(changeWhen), enabled);
      assert.equal(review.querySelectorAll('.shop-checkout-review__row').length, enabled ? 3 : 2);
      assert.match(review.textContent ?? '', /Pagamento/);
      if (changeWhen) { await click(changeWhen); assert.deepEqual(changed, [0]); }
    } finally { await screen.unmount(); }
  }
});

test("required account gates step changes and synthetic submits before any card preparation or order command", async () => {
  let authRequests = 0, submitted = 0;
  gatedPreparations = 0;
  const props = { ...base, store: { ...base.store, requireCustomerAccountBeforePayment: true, variants: { checkout: "SINGLE" } },
    draft: { ...createCheckoutDraft(), intent: "CARD_ONLINE" }, onDraftChange: noop,
    onBeforePayment: () => { authRequests += 1; }, onSubmit: async () => { submitted += 1; } };
  const screen = await mount(GatedCheckout, props);
  try {
    assert.equal(screen.element.querySelector("form")?.getAttribute("data-checkout-step"), "0", "required account always gates the payment step, including SINGLE stores");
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
    assert.match(screen.element.querySelector('.shop-cardpay__confirmed')?.textContent ?? '', /Cartão pronto para confirmar/);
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
