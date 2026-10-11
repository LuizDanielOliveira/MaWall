import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

const require = createRequire(import.meta.url);
const i18next = require("i18next");
const {
  QueryClient,
  QueryClientProvider,
  useQuery,
} = require("@tanstack/react-query");
const clone = (value) => structuredClone(value);
/*
 * "Este no nao esta na tela", sem entregar o no ao assert: quando a assercao
 * falha com um no do jsdom, a mensagem de erro inspeciona a arvore inteira e o
 * processo estoura a memoria em vez de reprovar.
 */
const absent = (node, message = "elemento nao deveria estar na tela") =>
  assert.equal(node == null, true, message);
const balance = (bill) =>
  bill ? Math.max(0, bill.totalCents - bill.paidCents) : 0;
const ALL = [
  "table.view",
  "bill.view",
  "bill.payment.register",
  "bill.close",
  "table.session.close",
];

async function setup({
  paid = false,
  permissions = ALL,
  closingStatus = "DIRTY",
  committedCloseError = false,
  bill: billOverrides = {},
  demoMode = false,
  translate = (key, args) => key + (args ? JSON.stringify(args) : ""),
  otherTables = [],
  allowOverpayment = false,
} = {}) {
  const calls = [],
    paths = [],
    splitRequests = [],
    confirmations = [],
    registered = [];
  // Mesa da rota, mutavel: `view.goTo()` troca de mesa como a navegacao faz.
  const params = { tableId: "table-1" };
  const server = {
    bill: {
      id: "bill-1",
      tableSessionId: "session-1",
      status: paid ? "PAID" : "PAYMENT_REQUESTED",
      totalCents: 2000,
      paidCents: paid ? 2000 : 0,
      subtotalCents: 2000,
      serviceFeeCents: 0,
      discountCents: 0,
      payments: [],
      splits: [],
      items: [],
      ...billOverrides,
    },
    sessionStatus: "OPEN",
    tableStatus: "WAITING_PAYMENT",
  };
  const session = () => ({
    id: "session-1",
    tableId: "table-1",
    status: server.sessionStatus,
    partySize: 2,
    orders: [],
    bill: clone(server.bill),
    table: { id: "table-1", status: server.tableStatus },
  });
  const tables = () => [
    {
      id: "table-1",
      code: "01",
      status: server.tableStatus,
      currentSessionId: server.sessionStatus === "OPEN" ? "session-1" : null,
      sessions: server.sessionStatus === "OPEN" ? [session()] : [],
    },
    ...otherTables.map((other) => clone(other)),
  ];
  const otherSession = (id) =>
    otherTables.flatMap((other) => other.sessions).find((row) => row.id === id);
  const billOf = (id) =>
    otherSession(id) ? clone(otherSession(id).bill) : clone(server.bill);
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const api = {
    billBySession: async () => {
      calls.push("read-bill");
      return clone(server.bill);
    },
    bill: async () => clone(server.bill),
    tableSession: async () => {
      calls.push("read-session");
      return session();
    },
    closeBill: async () => {
      calls.push("close-bill");
      server.bill.status = "CLOSED";
      return clone(server.bill);
    },
    closeTableSession: async () => {
      calls.push("close-session");
      server.sessionStatus = "CLOSED";
      server.tableStatus = closingStatus;
      if (committedCloseError) throw new Error("Response lost after commit");
      return session();
    },
    registerBillPayment: async (_token, _id, payment) => {
      calls.push("register-payment");
      registered.push(clone(payment));
      const applied = Math.min(payment.amountCents, balance(server.bill));
      server.bill.paidCents += applied;
      server.bill.status =
        balance(server.bill) === 0 ? "PAID" : "PARTIALLY_PAID";
      server.bill.payments.push({
        id: `payment-${server.bill.payments.length + 1}`,
        method: payment.method,
        amountCents: applied,
        tenderedCents: payment.amountCents,
        changeCents: payment.amountCents - applied,
        note: payment.note ?? null,
        billSplitId: payment.billSplitId ?? null,
      });
      return { bill: clone(server.bill), idempotencyKey: "intent-1" };
    },
    confirmBillPaymentIntent: async (id, payment, idempotencyKey) => {
      confirmations.push({ id, payment: clone(payment), idempotencyKey });
    },
    // O servidor e quem divide: a tela manda o pedido canonico e mostra os
    // quinhoes que voltam.
    splitBill: async (_token, id, request) => {
      calls.push("split");
      splitRequests.push({ id, request: clone(request) });
      const groups =
        request.mode === "BY_ITEM"
          ? request.groups
          : Array.from({ length: request.count }, (_, index) => ({
              name: `part-${index + 1}`,
            }));
      server.bill.splits = groups.map((group, index) => ({
        id: `split-${index + 1}`,
        name: group.name,
        totalCents: Math.round(server.bill.totalCents / groups.length),
        isPaid: false,
        payments: [],
      }));
      return clone(server.bill);
    },
  };
  const { WaiterCheckout } = loadComponent("waiter/routes/WaiterCheckout.tsx", {
    "react-i18next": {
      useTranslation: () => ({ t: translate }),
    },
    "react-router-dom": {
      useParams: () => params,
      useNavigate: () => (path) => paths.push(path),
    },
    "../../auth/use-auth": {
      useAuth: () => ({
        token: "fixture",
        user: { id: "waiter", permissions },
      }),
    },
    "../../lib/api": { api, ApiError: class ApiError extends Error {} },
    "../../lib/haptics": { haptic() {} },
    "../../app/use-effective-feature-flags": {
      useEffectiveFeatureFlags: () => ({}),
    },
    "../../lib/use-operational-flags": {
      useOperationalFlags: () => ({ allowOverpayment }),
    },
    "../../lib/pix-online-capability.js": { canOfferPixOnline: () => false },
    "../../lib/point-terminal.js": {
      canOfferTerminalCharge: () => false,
      terminalChargeIsDead: () => false,
      terminalChargeIsLive: () => false,
      terminalChargeNeedsPoll: () => false,
    },
    "../../lib/payment-error-code": {
      isCashRegisterRequired: () => false,
      paymentErrorMessageName: () => null,
    },
    "../../ui/formatters": {
      MAX_MONEY_INPUT_CENTS: 1000000,
      formatCurrency: (cents) => (cents / 100).toFixed(2),
      moneyInputErrorKey: () => "invalid-amount",
      parseMoneyInput: (value) =>
        Number(value) > 0
          ? { ok: true, cents: Math.round(Number(value) * 100) }
          : { ok: false, code: "EMPTY" },
    },
    "../../ui/status": { paymentMethodLabel: { CASH: "Cash" } },
    "../waiter-demo-data": { useWaiterDemo: () => ({ demoMode }) },
    "../waiter-data": {
      billRemainingCents: balance,
      money: (cents) => `money:${cents}`,
      openSessionOf: (table) =>
        table.sessions?.find((row) => row.status === "OPEN") ?? null,
      useWaiterTables: () =>
        useQuery({
          queryKey: ["tables"],
          queryFn: tables,
          initialData: tables,
        }),
      useSessionDetail: (id) =>
        useQuery({
          queryKey: ["table-session-detail", id],
          enabled: Boolean(id),
          queryFn: () => clone(otherSession(id)) ?? session(),
          initialData: id
            ? () => clone(otherSession(id)) ?? session()
            : undefined,
        }),
      useBillBySession: (id) =>
        useQuery({
          queryKey: ["bill", "session", id],
          enabled: Boolean(id),
          queryFn: () => billOf(id),
          initialData: id ? () => billOf(id) : undefined,
        }),
    },
  });
  const view = await mount(WaiterCheckout, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    client,
    server,
    calls,
    paths,
    splitRequests,
    confirmations,
    registered,
    button: (key) =>
      [...view.element.querySelectorAll("button")].find((node) =>
        node.textContent.startsWith(`waiter.checkout.${key}`),
      ),
    amountField: () =>
      view.element.querySelector('[aria-label="waiter.checkout.amountTitle"]'),
    async goTo(tableId) {
      params.tableId = tableId;
      await view.render({});
    },
    async publishBill(changes) {
      Object.assign(server.bill, changes);
      await act(async () => {
        client.setQueryData(
          ["bill", "session", "session-1"],
          clone(server.bill),
        );
      });
      // O react-query avisa os observadores num setTimeout(0): sem esperar a
      // volta, a tela ainda mostra a conta anterior.
      await flush();
    },
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

test("receipt retains its payment but shows the current bill balance after another operator settles", async () => {
  const view = await setup();
  try {
    await input(
      view.element.querySelector('[aria-label="waiter.checkout.amountTitle"]'),
      "10.00",
    );
    await click(view.button("register"));
    await waitFor(() => view.button("continuePayment"));
    assert.match(
      view.element.querySelector(".wt-payment-balance").textContent,
      /successRemainingmoney:1000/,
    );
    await view.publishBill({ paidCents: 2000, status: "PAID" });
    await waitFor(() => view.button("finishTable"));
    assert.match(
      view.element.querySelector(".wt-payment-balance").textContent,
      /appliedmoney:1000.*successRemainingmoney:0/,
    );
    assert.match(
      view.element.querySelector(".wt-payment-receipt").textContent,
      /money:1000/,
    );
    absent(view.button("continuePayment"));
    assert.deepEqual(
      view.calls.filter((call) => call === "register-payment"),
      ["register-payment"],
    );
  } finally {
    await view.cleanup();
  }
});

test("new balance during close confirmation replaces it with explicit continue and reanchors payment", async () => {
  const view = await setup();
  try {
    await click(view.button("register"));
    await waitFor(() => view.button("finishTable"));
    await click(view.button("finishTable"));
    assert.ok(view.button("confirmRelease"));
    await view.publishBill({ totalCents: 2500, status: "PARTIALLY_PAID" });
    await waitFor(() => view.button("continuePayment"));
    absent(view.button("confirmRelease"));
    assert.match(
      view.element.querySelector(".wt-payment-balance").textContent,
      /successRemainingmoney:500/,
    );
    await click(view.button("continuePayment"));
    assert.equal(
      view.element.querySelector('[aria-label="waiter.checkout.amountTitle"]')
        .value,
      "5.00",
    );
    absent(view.element.querySelector(".wt-amount-stale"));
    assert.equal(view.button("register").disabled, false);
    assert.equal(view.calls.includes("close-session"), false);
  } finally {
    await view.cleanup();
  }
});

for (const [status, key] of [
  ["DIRTY", "releasedDirty"],
  ["AVAILABLE", "releasedAvailable"],
  [null, "releasedBody"],
]) {
  test(`closed receipt uses canonical ${status ?? "unknown"} status and remains after session disappears`, async () => {
    const view = await setup({ paid: true, closingStatus: status });
    try {
      await click(view.button("finishTable"));
      await click(view.button("confirmRelease"));
      await waitFor(() => view.button("backToFloor"));
      assert.match(
        view.element.textContent,
        new RegExp(`waiter.checkout.${key}`),
      );
      absent(view.button("confirmRelease"));
      assert.equal(view.button("backToFloor").disabled, false);
      assert.equal(view.client.getQueryData(["tables"])[0].sessions.length, 0);
      assert.deepEqual(view.calls, [
        "read-bill",
        "close-bill",
        "read-session",
        "close-session",
      ]);
      await click(view.button("backToFloor"));
      assert.deepEqual(view.paths, ["/tables"]);
    } finally {
      await view.cleanup();
    }
  });
}

test("close retry verified as committed uses verified table status without a second mutation", async () => {
  const view = await setup({ paid: true, committedCloseError: true });
  try {
    await click(view.button("finishTable"));
    await click(view.button("confirmRelease"));
    await waitFor(() => view.button("backToFloor"));
    assert.match(view.element.textContent, /waiter.checkout.releasedDirty/);
    assert.equal(
      view.calls.filter((call) => call === "close-session").length,
      1,
    );
    assert.equal(
      view.calls.filter((call) => call === "read-session").length,
      2,
    );
    absent(view.element.querySelector(".wt-toast-error"));
  } finally {
    await view.cleanup();
  }
});

test("missing close permission does not authorize closure from an already settled receipt", async () => {
  const view = await setup({
    paid: true,
    permissions: ALL.filter(
      (permission) => permission !== "table.session.close",
    ),
  });
  try {
    assert.equal(view.button("finishTable").disabled, true);
    assert.match(
      view.element.textContent,
      /waiter.checkout.errors.releasePermission/,
    );
    await click(view.button("finishTable"));
    absent(view.button("confirmRelease"));
    assert.equal(view.calls.length, 0);
  } finally {
    await view.cleanup();
  }
});

test("closing re-reads the server balance and refuses unseen debt before any close command", async () => {
  const view = await setup({ paid: true });
  try {
    await click(view.button("finishTable"));
    view.server.bill.totalCents = 2500;
    await click(view.button("confirmRelease"));
    await waitFor(() =>
      view.element.textContent.includes(
        "waiter.checkout.errors.releaseOpenAmount",
      ),
    );
    assert.deepEqual(view.calls, ["read-bill"]);
    absent(view.button("backToFloor"));
  } finally {
    await view.cleanup();
  }
});

/*
 * O QUE `waiter-checkout-safety-contract.test.mjs` PRENDIA POR REGEX, AGORA
 * MONTADO (auditoria de testes, item 12, fase 2). Aquele contrato aceitava
 * `||` trocado por `&&` em `hasPaymentHistory` — a divisao da conta voltava a
 * abrir depois de um pagamento parcial — e reprovava ao renomear uma variavel.
 * Os casos abaixo afirmam o que o garcom ve e o que vai ao servidor.
 */
for (const [label, history] of [
  [
    "valor ja pago",
    {
      paidCents: 500,
      status: "PARTIALLY_PAID",
      payments: [{ id: "p-1", method: "CASH", amountCents: 500 }],
    },
  ],
  [
    "registro de pagamento sem valor pago restante",
    { payments: [{ id: "p-estornado", method: "CASH", amountCents: 500 }] },
  ],
  [
    "pagamento dentro de um quinhao",
    {
      splits: [
        {
          id: "s-1",
          name: "Ana",
          totalCents: 1000,
          isPaid: false,
          payments: [{ id: "sp-1", method: "PENDING", amountCents: 1000 }],
        },
        {
          id: "s-2",
          name: "Bia",
          totalCents: 1000,
          isPaid: false,
          payments: [],
        },
      ],
    },
  ],
]) {
  test(`divisao trava depois de qualquer historico de pagamento: ${label}`, async () => {
    const view = await setup({ bill: history });
    try {
      assert.ok(
        view.element.querySelector(".wt-split-lock"),
        "aviso de divisao travada",
      );
      assert.equal(
        Boolean(view.element.querySelector(".wt-split-toggle")),
        false,
        "sem botao de dividir",
      );
    } finally {
      await view.cleanup();
    }
  });
}

test("conta sem pagamento nenhum continua divisivel", async () => {
  const view = await setup();
  try {
    assert.equal(Boolean(view.element.querySelector(".wt-split-lock")), false);
    assert.ok(view.element.querySelector(".wt-split-toggle"));
  } finally {
    await view.cleanup();
  }
});

test("divisao por item manda ao servidor um grupo por pessoa, com billItemId e quantidade", async () => {
  const view = await setup({
    bill: {
      items: [
        { id: "item-1", nameSnapshot: "Burger", quantity: 3, totalCents: 2000 },
      ],
    },
  });
  try {
    await click(view.element.querySelector(".wt-split-toggle"));
    await click(view.button("splitModes.BY_ITEM"));
    const increase = view.element.querySelector(
      '[aria-label^="waiter.checkout.splitItemIncrease"]',
    );
    await click(increase);
    await click(increase);
    await click(view.button("splitClosePerson"));
    await click(view.button("splitCreateItems"));
    await waitFor(() => view.splitRequests.length === 1);
    assert.deepEqual(view.splitRequests, [
      {
        id: "bill-1",
        request: {
          mode: "BY_ITEM",
          groups: [
            {
              name: 'waiter.checkout.splitPersonName{"count":1}',
              items: [{ billItemId: "item-1", quantity: 2 }],
            },
            {
              name: 'waiter.checkout.splitPersonName{"count":2}',
              items: [{ billItemId: "item-1", quantity: 1 }],
            },
          ],
        },
      },
    ]);
  } finally {
    await view.cleanup();
  }
});

test("modo demonstracao simula pagamento e liberacao sem nenhum comando ao servidor", async () => {
  const view = await setup({ demoMode: true });
  try {
    await click(view.button("register"));
    await waitFor(() => view.button("finishTable"));
    await click(view.button("finishTable"));
    await click(view.button("confirmRelease"));
    await waitFor(() => view.button("backToFloor"));
    assert.deepEqual(view.calls, []);
  } finally {
    await view.cleanup();
  }
});

test("metodos de pagamento formam um radiogroup com um unico marcado", async () => {
  const view = await setup();
  try {
    const group = view.element.querySelector(".wt-pay-methods");
    assert.equal(group.getAttribute("role"), "radiogroup");
    const radios = [...group.querySelectorAll('[role="radio"]')];
    assert.ok(radios.length >= 3);
    // Indices, e nao os nos: uma falha com nos de DOM faria o assert
    // inspecionar a arvore inteira do jsdom.
    const checked = () =>
      radios.flatMap((radio, index) =>
        radio.getAttribute("aria-checked") === "true" ? [index] : [],
      );
    assert.equal(checked().length, 1);
    const other = radios.findIndex(
      (radio) => radio.getAttribute("aria-checked") !== "true",
    );
    await click(radios[other]);
    assert.deepEqual(checked(), [other]);
  } finally {
    await view.cleanup();
  }
});

test("recibo mostra o aplicado e o troco que o servidor gravou, nao a estimativa local", async () => {
  const view = await setup();
  try {
    // Outro operador recebeu R$ 15 antes; a tela ainda ve a conta inteira em
    // aberto. O servidor aplica so o que falta e grava o resto como troco.
    view.server.bill.paidCents = 1500;
    await click(view.button("register"));
    await waitFor(() => view.element.querySelector(".wt-payment-balance"));
    const balanceText = view.element.querySelector(
      ".wt-payment-balance",
    ).textContent;
    assert.match(balanceText, /appliedmoney:500(?!\d)/);
    assert.match(balanceText, /changeToCustomermoney:1500/);
    // O valor RECEBIDO vai ao servidor (a regra canonica de troco e dele), e a
    // intencao registrada e confirmada com a mesma chave do registro.
    await waitFor(() => view.confirmations.length === 1);
    assert.equal(view.confirmations[0].id, "bill-1");
    assert.equal(view.confirmations[0].idempotencyKey, "intent-1");
    assert.equal(view.confirmations[0].payment.amountCents, 2000);
  } finally {
    await view.cleanup();
  }
});

test("dinheiro acima do restante: o servidor recebe o valor ENTREGUE e devolve o troco", async () => {
  // Auditoria de testes (item 12, fase 2, continuacao): a regra canonica de
  // troco e do servidor; mandar o valor ja aplicado faria o troco sumir. Antes
  // so o texto do `registerBillPayment` era procurado
  // (`waiter-backend-concurrency-contract`).
  const view = await setup({ allowOverpayment: true });
  try {
    await input(view.amountField(), "50.00");
    await click(view.button("register"));
    await waitFor(() => view.registered.length === 1);
    assert.equal(view.registered[0].method, "CASH");
    assert.equal(view.registered[0].amountCents, 5000);
    await waitFor(() => view.element.querySelector(".wt-payment-balance"));
    assert.match(
      view.element.querySelector(".wt-payment-balance").textContent,
      /changeToCustomermoney:3000/,
    );
  } finally {
    await view.cleanup();
  }
});

/*
 * O VALOR NO CAMPO E DO GARCOM — o que `waiter-amount-authority-contract`
 * prendia por regex, agora montado (auditoria de testes, item 12, fase 2,
 * continuacao). O defeito de origem: um efeito reescrevia o campo a cada
 * mudanca do restante; o cliente entrega R$ 200, o garcom digita, a conta se
 * move por baixo e o troco sai errado. Nao sobrescrever nao basta: a mutacao
 * le o restante VIVO no clique, entao a faixa "a conta mudou" precisa TRAVAR a
 * CTA ate o garcom aceitar o novo valor.
 */
test("conta que muda por baixo preserva o valor digitado e trava a CTA ate o garcom aceitar o novo restante", async () => {
  const view = await setup();
  try {
    // Chegada: o campo nasce com o restante e a CTA viva (o defeito do campo
    // vazio e da CTA cinza era exatamente aqui).
    assert.equal(view.amountField().value, "20.00");
    assert.equal(view.button("register").disabled, false);

    await input(view.amountField(), "15.00");
    await view.publishBill({ totalCents: 3000 });

    assert.equal(
      view.amountField().value,
      "15.00",
      "o valor digitado nao some",
    );
    const stale = view.element.querySelector(".wt-amount-stale");
    assert.ok(stale, "a faixa de conta alterada aparece");
    assert.equal(stale.getAttribute("role"), "alert");
    assert.match(
      stale.textContent,
      /waiter\.checkout\.remainingChanged\{"amount":"money:3000"\}/,
    );
    assert.equal(view.button("register").disabled, true, "a faixa trava a CTA");
    await click(view.button("register"));
    assert.equal(view.calls.includes("register-payment"), false);

    await click(view.button("useNewRemaining"));
    assert.equal(view.amountField().value, "30.00");
    absent(view.element.querySelector(".wt-amount-stale"));
    assert.equal(view.button("register").disabled, false);
    await click(view.button("register"));
    await waitFor(() => view.calls.includes("register-payment"));
    assert.equal(view.server.bill.paidCents, 3000);
  } finally {
    await view.cleanup();
  }
});

// "Parcial" so propoe a metade quando o campo esta vazio ou cobre a conta.
for (const [atalho, digitado, esperado] of [
  ["totalPayment", "12.00", "30.00"],
  ["partialPayment", "40.00", "15.00"],
  ["quickExact", "12.00", "30.00"],
]) {
  test(`atalho de valor ${atalho} re-semeia o campo E reancora o restante observado`, async () => {
    const view = await setup();
    try {
      await view.publishBill({ totalCents: 3000 });
      await input(view.amountField(), digitado);
      assert.ok(view.element.querySelector(".wt-amount-stale"));
      await click(view.button(atalho));
      assert.equal(view.amountField().value, esperado);
      absent(
        view.element.querySelector(".wt-amount-stale"),
        "o atalho e intencao do garcom: a faixa sai",
      );
      assert.equal(view.button("register").disabled, false);
    } finally {
      await view.cleanup();
    }
  });
}

test("escolher o quinhao re-semeia o campo com o restante daquela parte, sem travar a CTA", async () => {
  const view = await setup({
    bill: {
      splits: [
        {
          id: "s-1",
          name: "Ana",
          totalCents: 1200,
          isPaid: false,
          payments: [],
        },
        {
          id: "s-2",
          name: "Bia",
          totalCents: 800,
          isPaid: false,
          payments: [],
        },
      ],
    },
  });
  try {
    const chips = () => [
      ...view.element.querySelectorAll(".wt-payment-targets button"),
    ];
    assert.equal(chips().length, 2);
    await click(chips()[1]);
    assert.equal(chips()[1].getAttribute("aria-pressed"), "true");
    assert.equal(view.amountField().value, "8.00");
    absent(view.element.querySelector(".wt-amount-stale"));
    assert.equal(view.button("register").disabled, false);
  } finally {
    await view.cleanup();
  }
});

test("pagamento que deu certo reancora o campo no novo restante, e o proximo nasce destravado", async () => {
  const view = await setup();
  try {
    await input(view.amountField(), "5.00");
    await click(view.button("register"));
    await waitFor(() => view.button("continuePayment"));
    await click(view.button("continuePayment"));
    assert.equal(view.amountField().value, "15.00");
    absent(view.element.querySelector(".wt-amount-stale"));
    assert.equal(view.button("register").disabled, false);
  } finally {
    await view.cleanup();
  }
});

test("trocar de mesa nao carrega o recibo nem o valor da mesa anterior", async () => {
  const otherBill = {
    id: "bill-2",
    tableSessionId: "session-2",
    status: "PAYMENT_REQUESTED",
    totalCents: 4200,
    paidCents: 0,
    subtotalCents: 4200,
    serviceFeeCents: 0,
    discountCents: 0,
    payments: [],
    splits: [],
    items: [],
  };
  const view = await setup({
    otherTables: [
      {
        id: "table-2",
        code: "02",
        status: "WAITING_PAYMENT",
        currentSessionId: "session-2",
        sessions: [
          {
            id: "session-2",
            tableId: "table-2",
            status: "OPEN",
            partySize: 2,
            orders: [],
            bill: otherBill,
            table: { id: "table-2", status: "WAITING_PAYMENT" },
          },
        ],
      },
    ],
  });
  try {
    await input(view.amountField(), "5.00");
    await click(view.button("register"));
    await waitFor(() => view.button("continuePayment"));
    assert.ok(view.element.querySelector(".wt-payment-receipt"));

    await view.goTo("table-2");
    await waitFor(() => view.amountField());
    absent(
      view.element.querySelector(".wt-payment-receipt"),
      "o recibo da mesa 01 nao aparece na mesa 02",
    );
    assert.equal(
      view.amountField().value,
      "42.00",
      "o campo nasce com o restante da mesa nova",
    );
    absent(view.element.querySelector(".wt-amount-stale"));
    assert.equal(view.button("register").disabled, false);
  } finally {
    await view.cleanup();
  }
});

/*
 * A faixa so serve se disser QUAL e o novo restante, nos dois idiomas. Monta a
 * tela com o i18next real e o catalogo real do garcom (nucleo + parte), em vez
 * de procurar `{{amount}}` no texto do arquivo de traducao.
 */
registerTsxHooks();
for (const locale of ["pt-BR", "en-US"]) {
  test(`a faixa de conta alterada diz o novo restante em ${locale}`, async () => {
    const catalog = await loadCatalogWithParts(locale, ["waiter"]);
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: locale,
      resources: { [locale]: { translation: catalog } },
      interpolation: { escapeValue: false },
    });
    const view = await setup({ translate: i18n.t.bind(i18n) });
    try {
      await view.publishBill({ totalCents: 3000 });
      const stale = view.element.querySelector(".wt-amount-stale");
      assert.ok(stale);
      const frase = stale.querySelector("span").textContent;
      const botao = stale.querySelector("button").textContent;
      assert.match(frase, /money:3000/, "a frase interpola o novo restante");
      assert.doesNotMatch(frase, /waiter\.checkout|\{\{/);
      assert.ok(botao.trim().length > 0);
      assert.doesNotMatch(botao, /waiter\.checkout/);
    } finally {
      await view.cleanup();
    }
  });
}
