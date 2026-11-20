import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as apiModule from "./api.ts";
import { createCheckoutDraft } from "./state/checkout-draft.ts";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
} from "../../web/src/lib/test-support/component-harness.mjs";

const noop = () => {};
let pendingCardPreparation: Promise<null> | null = null;
window.matchMedia = (media: string) => ({
  media,
  matches: false,
  onchange: null,
  addEventListener: noop,
  removeEventListener: noop,
  addListener: noop,
  removeListener: noop,
  dispatchEvent: () => true,
});
window.scrollTo = noop;
HTMLElement.prototype.scrollIntoView = noop;
const { CheckoutScreen } = loadComponent(
  fileURLToPath(new URL("./screens/CheckoutScreen.tsx", import.meta.url)),
  {
    "../api": apiModule,
    "../api.ts": apiModule,
    "../state/lazy-screens": {
      prefetchCardForm: noop,
      CardPaymentForm: ({ ref }: { ref: unknown }) => {
        React.useImperativeHandle(ref, () => ({
          seal: () => pendingCardPreparation ?? Promise.resolve(null),
        }));
        return null;
      },
    },
  },
);

// Sem botao "Confirmar" (19/11/2026): com os dois campos validos, SAIR do bloco recolhe os dados no resumo.
async function leaveContact(root: Element) {
  const field = root.querySelector('input[autocomplete="name"]')!;
  await act(async () => {
    field.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    await new Promise((resolve) => setTimeout(resolve, 320));
  });
}

test("conferir dados não esconde campos inválidos e mantém aviso informativo sem fabricar consentimento", async () => {
  const screen = await mount(CheckoutScreen, {
    ...props,
    customer: { name: "", phone: "" },
  });
  try {
    await leaveContact(screen.element);
    assert.equal(
      screen.element.querySelector(".shop-co__contact-summary"),
      null,
    );
    await input(
      screen.element.querySelector('input[type="tel"]'),
      "11987654321",
    );
    await input(
      screen.element.querySelector('input[autocomplete="name"]'),
      "Cliente Teste",
    );
    await leaveContact(screen.element);
    assert.match(
      screen.element.querySelector(".shop-co__contact-summary")!.textContent!,
      /Cliente Teste/,
    );
    assert.equal(screen.element.querySelector(".shop-co__consent input"), null);
    assert.ok(screen.element.querySelector(".shop-co__privacy-link"));
    assert.equal(
      (
        screen.element
          .querySelector('input[autocomplete="name"]')!
          .closest("[hidden]") as HTMLElement
      ).hidden,
      true,
    );
    await click(screen.element.querySelector(".shop-co__contact-edit"));
    assert.equal(
      screen.element
        .querySelector('input[autocomplete="name"]')!
        .closest("[hidden]"),
      null,
    );
    assert.equal(
      (
        screen.element.querySelector(
          'input[autocomplete="name"]',
        ) as HTMLInputElement
      ).value,
      "Cliente Teste",
    );
  } finally {
    await screen.unmount();
  }
});
const props = {
  store: {
    name: "Minha loja",
    currency: "BRL",
    locale: "pt-BR",
    timezone: "America/Sao_Paulo",
    capabilities: { coupon: false },
    minOrderCents: 0,
    maxOrderCents: 100000,
    maxItems: 100,
    maxChangeCents: 5000,
    fulfillment: { pickup: true, delivery: true },
    prepMinutes: { min: 10, max: 20 },
    onlinePayment: {
      pix: "offered",
      requiredAboveCents: 0,
      card: {
        mode: "offered",
        provider: "mercadopago",
        publicKey: "TEST-PUBLIC-KEY",
        maxInstallments: 1,
        minInstallmentCents: 0,
      },
    },
    onDeliveryPayment: { cash: true, card: false, pix: false, voucher: false },
  },
  cart: {
    count: 1,
    subtotalCents: 1000,
    lines: [
      {
        productId: "test",
        name: "Produto",
        priceCents: 1000,
        quantity: 1,
        note: null,
      },
    ],
    stepQuantity: noop,
    remove: noop,
  },
  availability: "open",
  fulfillment: "PICKUP",
  deliveryForm: null,
  deliveryQuote: null,
  couponCode: "",
  onFulfillmentChange: noop,
  onApplyCoupon: async () => false,
  onEditAddress: noop,
  onBack: noop,
  onEditLine: noop,
  onRemoveLine: noop,
  onForget: noop,
  customer: { name: "Cliente Teste", phone: "11987654321" },
  rememberCustomer: false,
  onCustomerChange: noop,
  onRememberCustomer: noop,
  transactionState: "idle",
  onRecover: async () => {},
  onSubmit: async () => {},
};

const canonicalAccount = {
  token: "authenticated-canonical-contact-fixture",
  customerContextRef: "account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2",
  name: "Alice",
  phone: "+5511999990001",
  phoneMasked: "***0001",
  since: "2026-09-30T12:00:00Z",
  preferredBranchSlug: null,
  loyalty: null,
  addresses: [],
};
const previousDeviceContact = { name: "Bob", phone: "+5511987654321" };

test("conta já pronta usa o contato autenticado mesmo com outro cliente lembrado no aparelho", async () => {
  const submitted: { name: string; phone: string }[] = [];
  const screen = await mount(CheckoutScreen, {
    ...props,
    store: { ...props.store, requireCustomerAccountBeforePayment: true },
    checkoutStep: 2,
    customerAccount: canonicalAccount,
    customer: previousDeviceContact,
    draft: { ...createCheckoutDraft(), intent: "PIX_ONLINE" },
    onSubmit: async (form: { name: string; phone: string }) => {
      submitted.push(form);
    },
  });
  try {
    const phone = screen.element.querySelector('input[type="tel"]') as HTMLInputElement;
    const name = screen.element.querySelector('input[autocomplete="name"]') as HTMLInputElement;
    assert.equal(phone.value.replace(/\D/g, ""), "11999990001");
    assert.equal(phone.disabled || phone.readOnly, true);
    assert.equal(name.value, "Alice");
    assert.doesNotMatch(screen.element.querySelector(".shop-co__contact-summary")?.textContent ?? "", /Bob|98765/);
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].phone, "11999990001");
    assert.equal(submitted[0].name, "Alice");
  } finally {
    await screen.unmount();
  }
});

test("restaurar a conta atualiza o contato montado e renovar a prova preserva o nome opcional editado", async () => {
  const submitted: { name: string; phone: string }[] = [];
  const checkoutProps = {
    ...props,
    store: { ...props.store, requireCustomerAccountBeforePayment: true },
    checkoutStep: 2,
    customer: previousDeviceContact,
    draft: { ...createCheckoutDraft(), intent: "PIX_ONLINE" },
    onSubmit: async (form: { name: string; phone: string }) => {
      submitted.push(form);
    },
  };
  const screen = await mount(CheckoutScreen, {
    ...checkoutProps,
    customerAccount: null,
    accountBusy: true,
  });
  try {
    const originalForm = screen.element.querySelector("form");
    await screen.render({
      ...checkoutProps,
      customerAccount: canonicalAccount,
      accountBusy: false,
    });
    assert.equal(screen.element.querySelector("form") === originalForm, true);
    const phone = screen.element.querySelector('input[type="tel"]') as HTMLInputElement;
    const name = screen.element.querySelector('input[autocomplete="name"]') as HTMLInputElement;
    assert.equal(phone.value.replace(/\D/g, ""), "11999990001");
    assert.equal(phone.disabled || phone.readOnly, true);
    assert.equal(name.value, "Alice");
    await click(screen.element.querySelector(".shop-co__contact-edit"));
    await input(name, "Alice — portaria");
    // Refresh changes the proof, not the account/profile or this order's optional name.
    await screen.render({
      ...checkoutProps,
      customer: { name: "Alice", phone: canonicalAccount.phone },
      customerAccount: { ...canonicalAccount, token: "rotated-after-fifteen-minutes-fixture" },
      accountBusy: false,
    });
    assert.equal(screen.element.querySelector("form") === originalForm, true);
    assert.equal(name.value, "Alice — portaria");
    assert.equal(phone.value.replace(/\D/g, ""), "11999990001");
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].phone, "11999990001");
    assert.equal(submitted[0].name, "Alice — portaria");
  } finally {
    await screen.unmount();
  }
});

test("o resumo lateral descreve Pix e cartão sem dizer que serão pagos na retirada", async () => {
  const screen = await mount(CheckoutScreen, props);
  try {
    for (const method of ["PIX_ONLINE", "CARD_ONLINE"]) {
      await click(
        screen.element.querySelector(
          `input[name="payment"][value="${method}"]`,
        ),
      );
      const aside = screen.element.querySelector(".shop-co__where")!;
      assert.doesNotMatch(aside.textContent!, /paga na (retirada|entrega)/i);
      assert.match(
        aside.textContent!,
        method === "PIX_ONLINE" ? /Pix/i : /confirmação do seu banco/i,
      );
    }
  } finally {
    await screen.unmount();
  }
});

test("voltar do endereço preserva forma, troco e observação em memória (sem agendamento desde a onda R3)", async () => {
  function Journey() {
    const [away, setAway] = React.useState(false);
    const [draft, setDraft] = React.useState(createCheckoutDraft);
    return away
      ? React.createElement(
          "button",
          { onClick: () => setAway(false) },
          "Usar endereço",
        )
      : React.createElement(CheckoutScreen, {
          ...props,
          fulfillment: "DELIVERY",
          deliveryForm: { number: "10", complement: "", reference: "" },
          deliveryQuote: {
            delivery: { feeCents: 500 },
            address: {
              street: "Rua de teste",
              district: "Centro",
              city: "Cidade teste",
            },
          },
          draft,
          onDraftChange: setDraft,
          onEditAddress: () => setAway(true),
        });
  }
  const screen = await mount(Journey);
  try {
    const note = screen.element.querySelector("textarea")!;
    await input(note, "Tocar a campainha");
    // A loja nao agenda mais pedido (decisao do dono, 02/10/2026): nenhum
    // controle de "quando" nasce no checkout.
    assert.equal(screen.element.querySelector('input[name="schedule"]'), null);
    assert.equal(screen.element.querySelector('input[type="datetime-local"]'), null);
    // v7 (19/11/2026): o troco e uma linha so; "Outro valor" (o ultimo radio) abre o campo.
    await click(
      [...screen.element.querySelectorAll('input[name="cash-change"]')].at(-1),
    );
    await input(
      screen.element.querySelector('.shop-change input[inputmode="decimal"]'),
      "50,00",
    );
    await click(screen.element.querySelector(".shop-co__alter"));
    await click(screen.element.querySelector("button"));
    // Voltando, a resposta "preciso de troco" continua marcada (a nota de R$ 50 ou "Outro valor").
    assert.ok(
      [...screen.element.querySelectorAll<HTMLInputElement>('input[name="cash-change"]')].slice(1).some((radio) => radio.checked),
    );
    // Os R$ 50,00 digitados voltam: como nota de um toque marcada (campo fechado) ou no campo.
    assert.ok(
      screen.element.querySelector('#change-hint') !== null ||
        (screen.element.querySelector('.shop-change input[inputmode="decimal"]') as HTMLInputElement | null)?.value === "50,00",
    );
    await click(
      screen.element.querySelector('input[name="payment"][value="PIX_ONLINE"]'),
    );
    await click(screen.element.querySelector(".shop-co__alter"));
    await click(screen.element.querySelector("button"));
    assert.equal(
      (screen.element.querySelector("textarea") as HTMLTextAreaElement).value,
      "Tocar a campainha",
    );
    assert.equal(
      (
        screen.element.querySelector(
          'input[name="payment"]:checked',
        ) as HTMLInputElement
      ).value,
      "PIX_ONLINE",
    );
    // Returning presents the notice again without manufacturing an affirmative consent.
    assert.equal(screen.element.querySelector(".shop-co__consent input"), null);
    assert.ok(screen.element.querySelector(".shop-co__privacy-link"));
  } finally {
    await screen.unmount();
  }
});

test("entrar antes de pagar preserva o rascunho e volta ao pagamento sem enviar o pedido, na forma que a filial publicou", async () => {
  const account = { token: "authenticated-return-fixture", customerContextRef: "account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2",
    name: null, phone: "5511987654321", phoneMasked: "***4321", since: "2026-09-30T12:00:00Z",
    preferredBranchSlug: null, loyalty: null, addresses: [] };
  /*
   * A CONTA EXIGIDA NAO FORCA MAIS AS ETAPAS (onda R3, m36): a pagina unica
   * continua unica antes e depois da entrada, e as etapas continuam etapas.
   * Nos dois casos o primeiro toque leva a entrada sem enviar nada, e a volta
   * encontra forma, observacao e cupom digitado como estavam.
   */
  for (const checkout of ["SINGLE", "STEPS"] as const) {
    const observedDrafts: ReturnType<typeof createCheckoutDraft>[] = [];
    let submitted = 0;
    function Journey() {
      const [loggingIn, setLoggingIn] = React.useState(false);
      const [authenticated, setAuthenticated] = React.useState(false);
      const [draft, setDraft] = React.useState(() => ({ ...createCheckoutDraft(), intent: "PIX_ONLINE", note: "Tocar a campainha", couponDraft: "BOASVINDAS" }));
      React.useEffect(() => { observedDrafts.push(draft); }, [draft]);
      if (loggingIn) return React.createElement("button", { onClick: () => { setAuthenticated(true); setLoggingIn(false); } }, "Retornar com conta autenticada");
      return React.createElement(CheckoutScreen, {
        ...props, store: { ...props.store, requireCustomerAccountBeforePayment: true, variants: { checkout } }, draft, onDraftChange: setDraft,
        customerAccount: authenticated ? account : null, customer: { name: "", phone: authenticated ? account.phone : "" },
        // O App poe o passo 1 na volta da entrada; a pagina unica o ignora.
        checkoutStep: authenticated ? 1 : 0,
        onBeforePayment: () => setLoggingIn(true), onSubmit: async () => { submitted += 1; },
      });
    }
    const screen = await mount(Journey);
    try {
      const form = screen.element.querySelector("form")!;
      if (checkout === "SINGLE") {
        assert.equal(form.getAttribute("data-checkout-step"), null, "required account keeps a SINGLE store on one page");
        assert.equal(screen.element.querySelector(".shop-checkout-steps"), null);
        assert.match(screen.element.querySelector(".shop-bar button")?.textContent ?? "", /Entrar para fazer o pedido/);
        assert.equal(screen.element.querySelector('.shop-bar button[type="submit"]'), null, "the sign-in verb never submits");
      } else {
        assert.equal(form.getAttribute("data-checkout-step"), "0");
      }
      await click(screen.element.querySelector(".shop-bar button"));
      assert.match(screen.element.textContent ?? "", /Retornar com conta autenticada/);
      assert.equal(screen.element.querySelector("form"), null);
      assert.equal(submitted, 0);
      await click(screen.element.querySelector("button"));
      const back = screen.element.querySelector("form")!;
      if (checkout === "SINGLE") {
        assert.equal(back.getAttribute("data-checkout-step"), null, "returning from sign-in does not turn the page into steps");
        assert.equal(screen.element.querySelector(".shop-checkout-steps"), null);
        assert.match(screen.element.querySelector('.shop-bar button[type="submit"]')?.textContent ?? "", /Pagar com Pix/);
      } else {
        assert.equal(back.getAttribute("data-checkout-step"), "1");
      }
      assert.equal((screen.element.querySelector('input[name="payment"]:checked') as HTMLInputElement).value, "PIX_ONLINE");
      // Por etapas o recado mora numa folha da revisao; o rascunho e quem prova que ele sobreviveu.
      if (checkout === "SINGLE") assert.equal((screen.element.querySelector("textarea") as HTMLTextAreaElement).value, "Tocar a campainha");
      else assert.equal(observedDrafts.at(-1)?.note, "Tocar a campainha");
      assert.equal(observedDrafts.at(-1)?.couponDraft, "BOASVINDAS");
      assert.doesNotMatch(JSON.stringify(observedDrafts), /authenticated-return-fixture|privacyNoticeVersion|cardNumber|securityCode/);
      assert.equal(submitted, 0);
    } finally { await screen.unmount(); }
  }
});

test("voltar do endereço exige nova escolha de troco se modalidade ou política mudou", async () => {
  for (const changed of [
    { fulfillment: "DELIVERY" as const, maxChangeCents: 0 },
    { fulfillment: "PICKUP" as const, maxChangeCents: 5000 },
  ]) {
    const submitted: { payment: { tenderedCents: number | null } }[] = [];
    function Journey({
      fulfillment,
      maxChangeCents,
    }: {
      fulfillment: "DELIVERY" | "PICKUP";
      maxChangeCents: number;
    }) {
      const [away, setAway] = React.useState(false);
      const [draft, setDraft] = React.useState(createCheckoutDraft);
      return away
        ? React.createElement(
            "button",
            { onClick: () => setAway(false) },
            "Usar endereço",
          )
        : React.createElement(CheckoutScreen, {
            ...props,
            store: { ...props.store, maxChangeCents },
            fulfillment,
            deliveryForm: { number: "10", complement: "", reference: "" },
            deliveryQuote: {
              delivery: { feeCents: 500 },
              address: {
                street: "Rua de teste",
                district: "Centro",
                city: "Cidade teste",
              },
            },
            draft,
            onDraftChange: setDraft,
            onEditAddress: () => setAway(true),
            onSubmit: async (form: {
              payment: { tenderedCents: number | null };
            }) => {
              submitted.push(form);
            },
          });
    }
    const screen = await mount(Journey, {
      fulfillment: "DELIVERY",
      maxChangeCents: 5000,
    });
    try {
      await click(
        [...screen.element.querySelectorAll('input[name="cash-change"]')].at(-1),
      );
      await input(
        screen.element.querySelector('.shop-change input[inputmode="decimal"]'),
        "50,00",
      );
      await click(screen.element.querySelector(".shop-co__alter"));
      // The checkout is unmounted when fresh policy or fulfillment arrives.
      await screen.render(changed);
      await click(screen.element.querySelector("button"));
      assert.equal(
        screen.element.querySelector('input[name="cash-change"]:checked'),
        null,
      );
      assert.equal(
        screen.element.querySelector('.shop-change input[inputmode="decimal"]'),
        null,
      );
      await click(screen.element.querySelector('button[type="submit"]'));
      assert.equal(submitted.length, 0);
      assert.match(
        screen.element.querySelector('[role="alert"]')!.textContent!,
        /troco/i,
      );
      const choices = screen.element.querySelectorAll<HTMLInputElement>(
        'input[name="cash-change"]',
      );
      // Sem troco, a pergunta tem UMA resposta (ativa) em vez de uma apagada.
      // v7: com troco, "Nao preciso" + as notas de um toque + "Outro valor".
      assert.ok(changed.maxChangeCents === 0 ? choices.length === 1 : choices.length >= 2);
      assert.equal(choices[0].disabled, false);
      await click(choices[0]);
      await click(screen.element.querySelector('button[type="submit"]'));
      assert.equal(submitted.length, 1);
      assert.equal(submitted[0].payment.tenderedCents, null);
    } finally {
      await screen.unmount();
    }
  }
});

test("rede lenta no preparo do cartão bloqueia alterações e libera após falha sem criar pedido", async () => {
  let finish!: (value: null) => void;
  pendingCardPreparation = new Promise<null>((resolve) => {
    finish = resolve;
  });
  let submits = 0;
  const screen = await mount(CheckoutScreen, {
    ...props,
    onSubmit: async () => {
      submits++;
    },
  });
  try {
    await click(
      screen.element.querySelector(
        'input[name="payment"][value="CARD_ONLINE"]',
      ),
    );
    await click(screen.element.querySelector('button[type="submit"]'));
    assert.equal(
      (screen.element.querySelector(".shop-co__back") as HTMLButtonElement)
        .disabled,
      true,
    );
    assert.equal(
      (
        screen.element.querySelector(
          'input[name="payment"][value="PIX_ONLINE"]',
        ) as HTMLInputElement
      ).disabled,
      true,
    );
    assert.equal(
      (screen.element.querySelector('input[type="tel"]') as HTMLInputElement)
        .disabled,
      true,
    );
    assert.equal(submits, 0);
    await act(async () => {
      finish(null);
    });
    assert.equal(
      (screen.element.querySelector(".shop-co__back") as HTMLButtonElement)
        .disabled,
      false,
    );
    assert.equal(submits, 0);
  } finally {
    await act(async () => {
      finish(null);
    });
    pendingCardPreparation = null;
    await screen.unmount();
  }
});
