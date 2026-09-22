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

test("conferir dados não esconde campos inválidos nem aceita privacidade automaticamente", async () => {
  const screen = await mount(CheckoutScreen, {
    ...props,
    customer: { name: "", phone: "" },
  });
  try {
    await click(screen.element.querySelector(".shop-co__contact-confirm"));
    assert.equal(
      screen.element.querySelector(".shop-co__contact-summary"),
      null,
    );
    assert.equal(
      document.activeElement,
      screen.element.querySelector('input[type="tel"]'),
    );
    await input(
      screen.element.querySelector('input[type="tel"]'),
      "11987654321",
    );
    await input(
      screen.element.querySelector('input[autocomplete="name"]'),
      "Cliente Teste",
    );
    await click(screen.element.querySelector(".shop-co__contact-confirm"));
    assert.match(
      screen.element.querySelector(".shop-co__contact-summary")!.textContent!,
      /Cliente Teste/,
    );
    assert.equal(
      (
        screen.element.querySelector(
          ".shop-co__consent input",
        ) as HTMLInputElement
      ).checked,
      false,
    );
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

test("voltar do endereço preserva forma, troco, observação e agendamento em memória", async () => {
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
    await click(
      screen.element.querySelector('input[name="schedule"][value="later"]'),
    );
    const chosenTime = (
      screen.element.querySelector(
        'input[type="datetime-local"]',
      ) as HTMLInputElement
    ).value;
    await click(
      screen.element.querySelectorAll('input[name="cash-change"]')[1],
    );
    await input(
      screen.element.querySelector('.shop-change input[inputmode="decimal"]'),
      "50,00",
    );
    await click(screen.element.querySelector(".shop-co__alter"));
    await click(screen.element.querySelector("button"));
    assert.equal(
      (
        screen.element.querySelectorAll(
          'input[name="cash-change"]',
        )[1] as HTMLInputElement
      ).checked,
      true,
    );
    assert.equal(
      (
        screen.element.querySelector(
          '.shop-change input[inputmode="decimal"]',
        ) as HTMLInputElement
      ).value,
      "50,00",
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
    assert.equal(
      (
        screen.element.querySelector(
          'input[type="datetime-local"]',
        ) as HTMLInputElement
      ).value,
      chosenTime,
    );
    // The draft never grants a new privacy consent and does not store card fields.
    assert.equal(
      (
        screen.element.querySelector(
          ".shop-co__consent input",
        ) as HTMLInputElement
      ).checked,
      false,
    );
  } finally {
    await screen.unmount();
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
        screen.element.querySelectorAll('input[name="cash-change"]')[1],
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
      await click(screen.element.querySelector(".shop-co__consent input"));
      await click(screen.element.querySelector('button[type="submit"]'));
      assert.equal(submitted.length, 0);
      assert.match(
        screen.element.querySelector('[role="alert"]')!.textContent!,
        /troco/i,
      );
      const choices = screen.element.querySelectorAll<HTMLInputElement>(
        'input[name="cash-change"]',
      );
      assert.equal(choices[1].disabled, changed.maxChangeCents === 0);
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
    await click(screen.element.querySelector(".shop-co__consent input"));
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
