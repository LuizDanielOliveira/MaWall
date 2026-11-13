import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const translate = (key, options) =>
  options ? `${key} ${Object.values(options).join(" ")}` : key;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({
  locale: "en-US",
  currency: "USD",
  timeZone: "UTC",
});
const stubs = {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "../../i18n": { __esModule: true, default: { t: translate } },
  "../i18n": { __esModule: true, default: { t: translate } },
  "../../ui/formatters": formatting,
  "../../auth/use-auth": {
    useAuth: () => ({
      token: "fixture",
      user: { permissions: ["bill.courtesy.apply"] },
    }),
  },
  "@tanstack/react-query": {
    useQueryClient: () => ({ invalidateQueries: async () => {} }),
  },
  "../../app/use-branch-settings-context": {
    useBranchSettingsContext: () => ({ settings: {} }),
  },
  "../../lib/api": { api: {} },
  "../../lib/terminal-manual-api": { terminalManualApi: { live: async () => ({ charges: [], truncated: false }) } },
  "../../ui/components": {
    useToast: () => ({ success() {}, danger() {} }),
    Skeleton: () => null,
    SkeletonText: () => null,
    StatusBadge: () => null,
  },
  "../documents/PrintButton": { PrintButton: () => null },
  // O quadro da nota fiscal chega por import(); aqui fica de fora.
  "../settings/fiscal/fiscal-bill-entry": {
    loadFiscalBillStrip: async () => ({ default: () => null }),
  },
  "./PixChargeButton": { PixChargeButton: () => null },
  "./BillReceiptReview": { __esModule: true, default: () => null },
  // A faixa da maquininha tem prova propria (card-machine-link-picker.behavior).
  "../billing/CardMachineLinkPicker": { CardMachineLinkPicker: () => null },
  "../billing/card-machine-labels": {
    useCardMachineAvailability: () => false,
    cardMachineReceiptLabel: () => null,
  },
};
const { RegisterPaymentForm } = loadComponent(
  "components/billing/RegisterPaymentForm.tsx",
  stubs,
);
const { BillAdjustmentsPanel } = loadComponent(
  "components/billing/BillAdjustmentsPanel.tsx",
  stubs,
);
const { BillDetailPanel } = loadComponent(
  "components/billing/BillDetailPanel.tsx",
  stubs,
);
const { splitPaidCents, billPaymentTargets } = loadComponent(
  "components/billing/payment-balances.ts",
);
const bill = (id = "bill-A", overrides = {}) => ({
  id,
  status: "PAYMENT_REQUESTED",
  totalCents: 10000,
  paidCents: 0,
  subtotalCents: 10000,
  serviceFeeCents: 0,
  discountCents: 0,
  tableSessionId: null,
  orderId: null,
  channel: "COUNTER",
  createdAt: "2026-09-05T10:00:00Z",
  updatedAt: "2026-09-05T10:00:00Z",
  items: [],
  payments: [],
  splits: [],
  ...overrides,
});
const paymentAmount = (ui) =>
  ui.element.querySelector(".register-payment-form input");
const paymentNote = (ui) =>
  ui.element.querySelector(".register-payment-form textarea");
const paymentSubmit = (ui) =>
  ui.element.querySelector(".payment-form-actions .is-primary");
const formProps = (targetId, onSubmit = async () => true) => ({
  targetId,
  targetLabel: targetId,
  remainingCents: 10000,
  busy: false,
  onSubmit,
});

for (const balance of [10000, 7500]) {
  test(`warm target A → B → A clears amount, method, note and courtesy confirmation (balance ${balance})`, async (t) => {
    const requests = [];
    const propsA = formProps("bill-A/part-A", async (payment) => {
      requests.push(["A", payment]);
      return true;
    });
    const propsB = {
      ...formProps("bill-B/part-B", async (payment) => {
        requests.push(["B", payment]);
        return true;
      }),
      remainingCents: balance,
    };
    const ui = await mount(RegisterPaymentForm, propsA);
    t.after(() => ui.unmount());
    await input(ui.element.querySelector("select"), "COURTESY");
    await input(paymentAmount(ui), "20.00");
    await input(paymentNote(ui), "Customer A");
    await click(paymentSubmit(ui));
    assert.equal(requests.length, 0);
    assert.match(
      ui.element.querySelector('[role="status"]').textContent,
      /bill-A\/part-A/,
    );
    await ui.render(propsB);
    assert.equal(ui.element.querySelector("select").value, "CREDIT_MACHINE");
    assert.equal(paymentNote(ui).value, "");
    assert.equal(
      formatting.parseMoneyInput(paymentAmount(ui).value).cents,
      balance,
    );
    await input(ui.element.querySelector("select"), "COURTESY");
    await click(paymentSubmit(ui));
    assert.equal(
      requests.length,
      0,
      "a different target requires its own first confirmation",
    );
    await ui.render(propsA);
    assert.equal(paymentNote(ui).value, "");
    assert.equal(
      formatting.parseMoneyInput(paymentAmount(ui).value).cents,
      10000,
    );
  });
}

test("same-target settlement refreshes preserve a typed partial value and revalidate a reduced balance", async (t) => {
  const submitted = [];
  const props = formProps("bill-A", async (payment) => {
    submitted.push(payment);
    return true;
  });
  const ui = await mount(RegisterPaymentForm, props);
  t.after(() => ui.unmount());
  await ui.render({ ...props, remainingCents: 8000 });
  assert.equal(
    formatting.parseMoneyInput(paymentAmount(ui).value).cents,
    8000,
    "untouched amount follows a live receipt",
  );
  await input(paymentAmount(ui), "20.00");
  for (const [source, remainingCents] of [
    ["cashier", 8000],
    ["Pix", 6000],
    ["card", 1000],
  ]) {
    await ui.render({ ...props, remainingCents });
    assert.equal(
      paymentAmount(ui).value,
      "20.00",
      `${source} settlement must not rewrite intent`,
    );
  }
  assert.match(
    ui.element.querySelector('[role="alert"]').textContent,
    /errorOverRemaining/,
  );
  await click(paymentSubmit(ui));
  assert.equal(submitted.length, 0);
  await click(ui.element.querySelector(".payment-form-actions button"));
  assert.equal(formatting.parseMoneyInput(paymentAmount(ui).value).cents, 1000);
  await click(paymentSubmit(ui));
  assert.equal(submitted[0].amountCents, 1000);
});

test("confirmation is bound to amount, note and live balance; edits always require another first click", async (t) => {
  const submitted = [];
  const props = formProps("bill-A", async (payment) => {
    submitted.push(payment);
    return true;
  });
  const ui = await mount(RegisterPaymentForm, props);
  t.after(() => ui.unmount());
  await input(ui.element.querySelector("select"), "COURTESY");
  await click(paymentSubmit(ui));
  await input(paymentAmount(ui), "20.00");
  await click(paymentSubmit(ui));
  assert.equal(submitted.length, 0);
  await input(paymentNote(ui), "Approved reason");
  await click(paymentSubmit(ui));
  assert.equal(submitted.length, 0);
  await ui.render({ ...props, remainingCents: 8000 });
  await ui.render(props);
  await click(paymentSubmit(ui));
  assert.equal(submitted.length, 0);
  await click(paymentSubmit(ui));
  assert.deepEqual(submitted, [
    { method: "COURTESY", amountCents: 2000, note: "Approved reason" },
  ]);
});

test("slow payment acknowledgement for A cannot clear the newly opened B draft", async (t) => {
  const request = deferred();
  const ui = await mount(
    RegisterPaymentForm,
    formProps("A", () => request.promise),
  );
  t.after(() => ui.unmount());
  await input(paymentNote(ui), "A note");
  await click(paymentSubmit(ui));
  await ui.render(formProps("B"));
  await input(paymentNote(ui), "B note");
  await input(paymentAmount(ui), "12.00");
  await act(async () => request.resolve(true));
  assert.equal(paymentNote(ui).value, "B note");
  assert.equal(paymentAmount(ui).value, "12.00");
});

test("discount/reversal drafts reset by bill, survive same-bill refresh and ignore an old save result", async (t) => {
  const request = deferred();
  const requests = [];
  const props = {
    bill: bill(),
    canDiscount: true,
    canReverse: true,
    busy: false,
    onDiscount: async (value, key) => {
      requests.push([value, key]);
      return request.promise;
    },
    onReverse: async () => true,
  };
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  // O desconto (11/11/2026): valor, o motivo (Cortesia) e a observacao.
  const fields = () => [
    ui.element.querySelector("#bil-disc-in"),
    ui.element.querySelector("#bil-disc-note"),
  ];
  const courtesy = () => ui.element.querySelector(".bill-discount-chip");
  await input(fields()[0], "20.00");
  await click(courtesy());
  await input(fields()[1], "Customer A");
  await ui.render({ ...props, bill: { ...props.bill, paidCents: 1000 } });
  assert.equal(fields()[0].value, "20.00");
  await click(ui.element.querySelector("#bil-disc-go"));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0][0], {
    discountCents: 2000,
    reason: "CORTESIA",
    note: "Customer A",
  });
  assert.equal(typeof requests[0][1], "string");
  await ui.render({ ...props, bill: bill("bill-B") });
  assert.equal(fields()[0].value, "");
  assert.equal(fields()[1].value, "");
  await input(fields()[0], "5.00");
  await input(fields()[1], "Customer B");
  await act(async () => request.resolve(true));
  assert.equal(fields()[0].value, "5.00");
  assert.equal(fields()[1].value, "Customer B");
});

test("real bill detail isolates equal-value split forms and does not mark PENDING money as received", async (t) => {
  const requests = [];
  const splits = [
    {
      id: "part-A",
      name: "Alice",
      totalCents: 5000,
      isPaid: true,
      payments: [{ id: "debt", method: "PENDING", amountCents: 5000 }],
    },
    {
      id: "part-B",
      name: "Bob",
      totalCents: 5000,
      isPaid: false,
      payments: [],
    },
  ];
  const props = {
    bill: bill("bill-A", { splits }),
    loading: false,
    busyAction: null,
    permissions: {
      canRegisterPayment: true,
      canSplit: true,
      canApplyDiscount: true,
    },
    allowCourtesy: true,
    onRegisterPayment: async (payment) => {
      requests.push(payment);
      return true;
    },
    onCreateSplit: async () => true,
    onApplyDiscount: async () => true,
    onReversePayment: async () => true,
    onClose() {},
    onOpenTable() {},
  };
  const ui = await mount(BillDetailPanel, props);
  t.after(() => ui.unmount());
  // A tela nova (17/09/2026): a divisao e o formulario de receber vivem na
  // folha que sobe de dentro do rodape do recibo; "Receber" a abre.
  await click(ui.element.querySelector(".bil-rc-actions .bil-primary"));
  const radios = () => ui.element.querySelectorAll(".bill-split-options input");
  assert.equal(radios()[0].disabled, false);
  assert.equal(radios()[0].checked, true);
  assert.equal(formatting.parseMoneyInput(paymentAmount(ui).value).cents, 5000);
  assert.equal(
    ui.element.querySelector(".bill-split-builder"),
    null,
    "pending records still lock audited split IDs",
  );
  await input(
    ui.element.querySelector(".register-payment-form select"),
    "COURTESY",
  );
  await input(paymentNote(ui), "Alice reason");
  await click(paymentSubmit(ui));
  await click(radios()[1]);
  assert.equal(paymentNote(ui).value, "");
  assert.equal(
    ui.element.querySelector(".register-payment-form select").value,
    "CREDIT_MACHINE",
  );
  await click(paymentSubmit(ui));
  assert.deepEqual(requests, [
    {
      method: "CREDIT_MACHINE",
      amountCents: 5000,
      note: undefined,
      billSplitId: "part-B",
    },
  ]);
  const paidB = {
    ...splits[1],
    isPaid: true,
    payments: [{ id: "received", method: "CREDIT_MACHINE", amountCents: 5000 }],
  };
  await ui.render({
    ...props,
    bill: bill("bill-A", { paidCents: 5000, splits: [splits[0], paidB] }),
  });
  assert.equal(
    radios()[0].checked,
    true,
    "advance only when the selected part becomes paid",
  );
  assert.equal(radios()[1].disabled, true);
  assert.equal(formatting.parseMoneyInput(paymentAmount(ui).value).cents, 5000);
});

test("payment target projection separates split debt, net receipts and resumed consumption", () => {
  const split = {
    id: "part-A",
    totalCents: 5000,
    isPaid: true,
    payments: [
      { method: "PENDING", amountCents: 5000 },
      {
        method: "PIX_ONLINE",
        amountCents: 2000,
        reversals: [{ amountCents: 500 }],
      },
    ],
  };
  assert.equal(splitPaidCents(split), 1500);
  assert.deepEqual(
    billPaymentTargets(
      bill("A", { totalCents: 7000, paidCents: 1500, splits: [split] }),
    ),
    [
      { billSplitId: "part-A", name: undefined, amountCents: 3500 },
      { amountCents: 2000 },
    ],
  );
});

test("table payment panel keeps a historical PENDING share open and sends its exact split ID", async (t) => {
  const submitted = [];
  const split = {
    id: "part-A",
    name: "Alice",
    totalCents: 10000,
    isPaid: true,
    payments: [{ id: "pending-debt", method: "PENDING", amountCents: 10000 }],
  };
  const current = bill("table-bill", { splits: [split] });
  const { PaymentPanel } = loadComponent(
    "components/table-action/PaymentPanel.tsx",
    {
      ...stubs,
      "../../lib/use-operational-flags": {
        useOperationalFlags: () => ({ allowCourtesy: false }),
      },
      "../../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({
          releaseCapabilitiesKnown: true,
          releaseCapabilities: { PUBLIC_PIX_ONLINE: false },
        }),
      },
      "../../lib/api": {
        api: {
          registerBillPayment: async (_token, id, payment) => {
            submitted.push({ id, payment });
            return {
              bill: { ...current, paidCents: 10000 },
              idempotencyKey: "fixture",
            };
          },
          confirmBillPaymentIntent: async () => {},
        },
      },
    },
  );
  const ui = await mount(PaymentPanel, {
    token: "fixture",
    bill: current,
    canRegister: true,
    canSplit: true,
    onBillChange() {},
    onNotify() {},
  });
  t.after(() => ui.unmount());
  const part = ui.element.querySelector(".paypanel-part");
  assert.equal(part.disabled, false);
  assert.equal(part.classList.contains("is-paid"), false);
  const submit = ui.element.querySelector(".paypanel-register");
  assert.ok(submit);
  assert.equal(submit.disabled, false);
  await click(submit);
  assert.deepEqual(submitted, [
    {
      id: "table-bill",
      payment: {
        method: "PIX_EXTERNAL",
        amountCents: 10000,
        billSplitId: "part-A",
      },
    },
  ]);
});

/*
 * O QUINHAO QUITADO NAO VIRA ALVO DE PAGAMENTO (auditoria de testes, item 12,
 * fase 5). O caso acima prova o lado aberto (PENDING nao quita); faltava o
 * lado fechado: com dinheiro de verdade cobrindo a parte, o botao dela fica
 * desabilitado — senao o operador escolhe a parte paga e cobra de novo quem
 * ja pagou. O mutante W4 (tirar `partPaid` do `disabled`) sobrevivia a suite.
 */
test("table payment panel disables a share already settled with real money", async (t) => {
  const current = bill("table-bill", {
    paidCents: 5000,
    status: "PARTIALLY_PAID",
    splits: [
      {
        id: "part-A",
        name: "Alice",
        totalCents: 5000,
        isPaid: true,
        payments: [{ id: "cash-A", method: "CASH", amountCents: 5000 }],
      },
      {
        id: "part-B",
        name: "Bob",
        totalCents: 5000,
        isPaid: false,
        payments: [],
      },
    ],
  });
  const { PaymentPanel } = loadComponent(
    "components/table-action/PaymentPanel.tsx",
    {
      ...stubs,
      "../../lib/use-operational-flags": {
        useOperationalFlags: () => ({ allowCourtesy: false }),
      },
      "../../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({
          releaseCapabilitiesKnown: true,
          releaseCapabilities: { PUBLIC_PIX_ONLINE: false },
        }),
      },
      "../../lib/api": {
        api: {
          registerBillPayment: async () =>
            assert.fail("no payment in this case"),
          confirmBillPaymentIntent: async () => {},
        },
      },
    },
  );
  const ui = await mount(PaymentPanel, {
    token: "fixture",
    bill: current,
    canRegister: true,
    canSplit: true,
    onBillChange() {},
    onNotify() {},
  });
  t.after(() => ui.unmount());
  const [paid, open] = ui.element.querySelectorAll(".paypanel-part");
  assert.equal(paid.classList.contains("is-paid"), true);
  assert.equal(paid.disabled, true, "a parte quitada nao pode ser escolhida");
  assert.equal(open.classList.contains("is-paid"), false);
  assert.equal(open.disabled, false);
});

test("cashier prioritizes reported receipts, closes existing payment draft and preserves official paid balance", async (t) => {
  const props = {
    bill: bill("bill-A", { receiptDeclarations: [] }),
    now: Date.now(),
    loading: false,
    busyAction: null,
    origin: null,
    urgent: [],
    permissions: {
      canRegisterPayment: true,
      canSplit: true,
      canCloseBill: true,
    },
    onRegisterPayment: async () =>
      assert.fail("pending receipt cannot create another charge"),
    onRefreshReceipts: async () => {},
    onClose() {},
    onOpenTable() {},
  };
  const ui = await mount(BillDetailPanel, props);
  t.after(() => ui.unmount());
  await click(ui.element.querySelector(".bil-rc-actions .bil-primary"));
  assert.ok(paymentAmount(ui));
  await ui.render({
    ...props,
    bill: bill("bill-A", {
      receiptDeclarations: [
        { id: "receipt-1", status: "PENDING_REVIEW", amountCents: 10000 },
      ],
    }),
  });
  assert.equal(
    paymentAmount(ui),
    null,
    "an existing payment draft closes when reported money arrives",
  );
  assert.equal(
    ui.element.querySelector(".bil-rc-actions .bil-primary").textContent,
    "billing.receiptReview.review",
  );
  assert.ok(
    ui.element.textContent.includes("billing.receiptReview.pendingHint"),
  );
  const split = [...ui.element.querySelectorAll(".bil-rc-actions button")].find(
    (el) => el.textContent === "billing.detail.split",
  );
  assert.equal(split.disabled, true);
  assert.ok(
    ui.element
      .querySelector(".bil-progress")
      .textContent.includes(formatting.formatCurrency(0)),
    "reported money is not settled money",
  );
});

test("cashier cannot interpret missing declarations field as a verified empty list", async (t) => {
  const ui = await mount(BillDetailPanel, {
    bill: bill(),
    now: Date.now(),
    loading: false,
    busyAction: null,
    origin: null,
    urgent: [],
    permissions: { canRegisterPayment: true },
    onRefreshReceipts: async () => {},
    onClose() {},
  });
  t.after(() => ui.unmount());
  assert.equal(
    ui.element.querySelector(".bil-rc-actions .bil-primary").disabled,
    true,
  );
  assert.ok(
    ui.element.textContent.includes("billing.receiptReview.refreshRequired"),
  );
});
