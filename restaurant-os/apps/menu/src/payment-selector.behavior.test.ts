import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  React,
  click,
  loadComponent,
  mount,
} from "../../web/src/lib/test-support/component-harness.mjs";
import type { PaymentIntent } from "./api.ts";
import { paymentPolicy } from "./state/online-payment.ts";
import { t } from "./strings.ts";

const { PaymentSelector } = loadComponent(
  fileURLToPath(new URL("./components/PaymentSelector.tsx", import.meta.url)),
);
const online = paymentPolicy(
  { pix: "offered", requiredAboveCents: 0 },
  null,
  2500,
);
const base = { online, pickup: false, currency: "BRL", locale: "pt-BR" };
const noop = () => {};

function option(root: ParentNode, intent: PaymentIntent) {
  const radio = root.querySelector<HTMLInputElement>(
    `input[value="${intent}"]`,
  );
  assert.ok(radio, `Expected ${intent}`);
  const label = radio.closest("label");
  assert.ok(label);
  return { radio, label };
}

test("payment details follow the selected native radio without changing the offered methods", async () => {
  const choices: PaymentIntent[] = [];
  const props = {
    ...base,
    value: "PIX_ONLINE",
    onChange: (intent: PaymentIntent) => choices.push(intent),
    expansion: React.createElement("p", null, "Detalhes do Pix selecionado"),
  };
  const screen = await mount(PaymentSelector, props);
  try {
    assert.equal(
      screen.element.querySelectorAll('input[type="radio"]').length,
      4,
    );
    assert.ok(
      option(screen.element, "PIX_ONLINE").label.textContent?.includes(
        t.payment.pixOnlineHint,
      ),
    );
    assert.equal(
      option(screen.element, "CASH_ON_DELIVERY").label.querySelector("em"),
      null,
    );
    assert.equal(
      option(screen.element, "CARD_ON_DELIVERY").label.querySelector("em"),
      null,
    );
    assert.equal(
      screen.element.querySelector(".shop-pay__expand")?.previousElementSibling,
      option(screen.element, "PIX_ONLINE").label,
    );

    await click(option(screen.element, "CASH_ON_DELIVERY").radio);
    assert.deepEqual(choices, ["CASH_ON_DELIVERY"]);
    await screen.render({
      ...props,
      value: "CASH_ON_DELIVERY",
      expansion: React.createElement("p", null, "Escolha de troco"),
    });
    assert.equal(
      option(screen.element, "PIX_ONLINE").label.querySelector("em"),
      null,
    );
    assert.ok(
      option(screen.element, "CASH_ON_DELIVERY").label.textContent?.includes(
        t.payment.cashHint,
      ),
    );
    assert.equal(
      screen.element.querySelectorAll(".shop-pay__expand").length,
      1,
    );
    assert.equal(
      screen.element.querySelector(".shop-pay__expand")?.previousElementSibling,
      option(screen.element, "CASH_ON_DELIVERY").label,
    );
    assert.ok(
      !screen.element.textContent?.includes("Detalhes do Pix selecionado"),
    );
  } finally {
    await screen.unmount();
  }
});

test("installment information remains available before choosing online card", async () => {
  const screen = await mount(PaymentSelector, {
    ...base,
    value: "PIX_ONLINE",
    onChange: noop,
    online: paymentPolicy(
      {
        pix: "offered",
        requiredAboveCents: 0,
        card: {
          mode: "offered",
          provider: "mercadopago",
          publicKey: "TEST-PUBLIC-KEY",
          maxInstallments: 6,
          minInstallmentCents: 500,
        },
      },
      null,
      6000,
    ),
  });
  try {
    const card = option(screen.element, "CARD_ONLINE");
    assert.equal(card.radio.checked, false);
    assert.ok(
      card.label.textContent?.includes(t.payment.cardOnlineInstallmentsHint(6)),
    );
    assert.equal(screen.element.querySelector(".shop-pay__expand"), null);
  } finally {
    await screen.unmount();
  }
});

test("mandatory prepayment and a locked checkout retain their noninteractive restrictions", async () => {
  const choices: PaymentIntent[] = [];
  const screen = await mount(PaymentSelector, {
    ...base,
    value: "PIX_ONLINE",
    disabled: true,
    online: { ...online, mandatory: true, thresholdCents: 1000 },
    onChange: (intent: PaymentIntent) => choices.push(intent),
  });
  try {
    const pix = option(screen.element, "PIX_ONLINE").radio;
    assert.equal(pix.disabled, true);
    await click(pix);
    assert.deepEqual(choices, []);
    assert.equal(
      screen.element.querySelectorAll('input[type="radio"]').length,
      1,
    );
    const unavailable = screen.element.querySelectorAll(
      ".shop-pay__card.is-off",
    );
    assert.equal(unavailable.length, 3);
    for (const row of unavailable) {
      assert.equal(row.querySelector("input, button"), null);
      assert.ok(
        row.textContent?.includes(
          t.payment.onDeliveryUnavailable("R$\u00a010,00"),
        ),
      );
    }
  } finally {
    await screen.unmount();
  }
});
