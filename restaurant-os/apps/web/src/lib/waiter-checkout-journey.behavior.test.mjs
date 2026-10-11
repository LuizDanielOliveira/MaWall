import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O PAGAMENTO NAO TEM BECO — montado (auditoria de testes, item 12, fase 2,
 * continuacao).
 *
 * `waiter-journey-dead-end-contract.test.mjs` procurava no texto do
 * `WaiterCheckout` a condicao `!bill && !releaseComplete && !receipt`, o
 * `status !== 404`, o `onBack`/`onRetry` da tela substituta, o
 * `setWalletPrompt(true)`, o piso de 3 letras do motivo e a conta do
 * `wholeBillLocked`. Aqui o `WaiterCheckout` real roda com react-query real e
 * o classificador real de erro de pagamento: conta ausente (404) e servidor
 * fora sao telas diferentes, e as duas tem voltar e tentar de novo; erro com
 * conta em cache nao apaga a tela; caixa fechado vira pergunta com motivo; e
 * divisoes todas pagas com saldo fora delas nao travam o recebimento.
 */
const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  useQuery,
} = require("@tanstack/react-query");
const clone = (value) => structuredClone(value);
const balance = (bill) =>
  bill ? Math.max(0, bill.totalCents - bill.paidCents) : 0;

class ApiError extends Error {
  constructor(message, status, payload = null) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

let server;
const { WaiterCheckout } = loadComponent("waiter/routes/WaiterCheckout.tsx", {
  "react-i18next": {
    useTranslation: () => ({
      t: (key, args) => key + (args ? JSON.stringify(args) : ""),
    }),
  },
  "react-router-dom": {
    useParams: () => ({ tableId: "table-1" }),
    useNavigate: () => (path) => server.paths.push(path),
  },
  "../../auth/use-auth": {
    useAuth: () => ({
      token: "fixture",
      user: {
        id: "waiter",
        permissions: [
          "table.view",
          "bill.view",
          "bill.payment.register",
          "bill.close",
          "table.session.close",
        ],
      },
    }),
  },
  "../../lib/api": {
    ApiError,
    api: {
      billBySession: async () => server.readBill(),
      bill: async () => server.readBill(),
      tableSession: async () => server.session(),
      registerBillPayment: async (_token, _id, payment) => {
        server.registered.push(clone(payment));
        const refusal = server.refusals.shift();
        if (refusal) throw refusal;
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
          billSplitId: payment.billSplitId ?? null,
        });
        return {
          bill: clone(server.bill),
          idempotencyKey: `intent-${server.registered.length}`,
        };
      },
      confirmBillPaymentIntent: async () => {},
    },
  },
  "../../lib/haptics": { haptic() {} },
  "../../app/use-effective-feature-flags": {
    useEffectiveFeatureFlags: () => ({}),
  },
  "../../lib/use-operational-flags": {
    useOperationalFlags: () => ({
      allowOverpayment: server?.allowOverpayment ?? false,
    }),
  },
  "../../lib/pix-online-capability.js": { canOfferPixOnline: () => false },
  "../../lib/point-terminal.js": {
    canOfferTerminalCharge: () => false,
    terminalChargeIsDead: () => false,
    terminalChargeIsLive: () => false,
    terminalChargeNeedsPoll: () => false,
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
  "../waiter-demo-data": { useWaiterDemo: () => ({ demoMode: false }) },
  "../waiter-data": {
    billRemainingCents: balance,
    money: (cents) => `money:${cents}`,
    openSessionOf: (table) =>
      table.sessions?.find((row) => row.status === "OPEN") ?? null,
    useWaiterTables: () =>
      useQuery({ queryKey: ["tables"], queryFn: () => server.tables() }),
    useSessionDetail: (id) =>
      useQuery({
        queryKey: ["table-session-detail", id],
        enabled: Boolean(id),
        queryFn: () => server.session(),
      }),
    useBillBySession: (id) =>
      useQuery({
        queryKey: ["bill", "session", id],
        enabled: Boolean(id),
        queryFn: () => server.readBill(),
      }),
  },
});

async function open({
  bill = {},
  billFailure = null,
  allowOverpayment = false,
} = {}) {
  server = {
    paths: [],
    registered: [],
    refusals: [],
    billFailure,
    allowOverpayment,
    bill: {
      id: "bill-1",
      tableSessionId: "session-1",
      status: "PAYMENT_REQUESTED",
      totalCents: 2000,
      paidCents: 0,
      subtotalCents: 2000,
      serviceFeeCents: 0,
      discountCents: 0,
      payments: [],
      splits: [],
      items: [],
      ...bill,
    },
    async readBill() {
      if (server.billFailure) throw server.billFailure;
      return clone(server.bill);
    },
    // A sessao e a mesa NAO carregam a conta: a unica fonte e a leitura da conta.
    session: () => ({
      id: "session-1",
      tableId: "table-1",
      status: "OPEN",
      partySize: 2,
      orders: [],
    }),
    tables: () => [
      {
        id: "table-1",
        code: "01",
        status: "WAITING_PAYMENT",
        currentSessionId: "session-1",
        sessions: [server.session()],
      },
    ],
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(WaiterCheckout, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  const buttons = () => [...view.element.querySelectorAll("button")];
  return {
    view,
    client,
    q: (selector) => view.element.querySelector(selector),
    button: (prefix) =>
      buttons().find((node) => node.textContent.startsWith(prefix)) ?? null,
    back: () =>
      view.element.querySelector(
        '.wt-backbar [aria-label="waiter.detail.backAria"]',
      ),
    async close() {
      await view.unmount();
      client.clear();
    },
  };
}

test("sessao sem conta (404) e dita como tal, com voltar e tentar de novo", async () => {
  const env = await open({ billFailure: new ApiError("Not found", 404) });
  try {
    await waitFor(
      () =>
        env.q(".wt-empty span")?.textContent ===
        "waiter.checkout.errors.sessionWithoutBill",
    );
    const state = env.q(".wt-empty");
    assert.equal(state.getAttribute("role"), "status");
    assert.equal(
      state.querySelector("small").textContent,
      "waiter.checkout.errors.sessionWithoutBillHint",
    );

    await click(env.back());
    assert.deepEqual(server.paths, ["/tables/table-1"]);

    server.billFailure = null;
    await click(env.button("waiter.shell.retry"));
    await waitFor(
      () => env.button("waiter.checkout.register"),
      "a conta chegou: a tela normal volta",
    );
  } finally {
    await env.close();
  }
});

test("servidor fora NAO vira 'sessao sem conta': e alerta com a causa, voltar e tentar de novo", async () => {
  const env = await open({
    billFailure: new ApiError("Servidor de contas fora do ar", 500),
  });
  try {
    await waitFor(
      () => env.q(".wt-empty-error[role=alert]"),
      "falha de servidor e alerta",
    );
    assert.equal(
      env.q(".wt-empty span").textContent,
      "waiter.checkout.errors.billUnavailable",
    );
    assert.equal(
      env.q(".wt-empty small").textContent,
      "Servidor de contas fora do ar",
    );
    assert.ok(env.back(), "o voltar existe tambem na falha");

    server.billFailure = null;
    await click(env.button("waiter.shell.retry"));
    await waitFor(() => env.button("waiter.checkout.register"));
  } finally {
    await env.close();
  }
});

test("releitura que falha com conta em cache avisa que pode estar velha, sem apagar a tela", async () => {
  const env = await open();
  try {
    await waitFor(() => env.button("waiter.checkout.register"));
    server.billFailure = new ApiError("Servidor de contas fora do ar", 500);
    await act(async () => {
      await env.client.refetchQueries({
        queryKey: ["bill", "session", "session-1"],
      });
    });
    await waitFor(
      () => env.q(".wt-toast-error[role=alert]"),
      "faixa de conta possivelmente velha",
    );
    assert.match(
      env.q(".wt-toast-error").textContent,
      /waiter\.checkout\.errors\.staleBill/,
    );
    assert.ok(
      env.button("waiter.checkout.register"),
      "a tela de pagamento continua",
    );
    assert.ok(env.q(".wt-empty") == null, "nenhuma tela substituta");
  } finally {
    await env.close();
  }
});

test("caixa fechado vira pergunta com motivo de pelo menos 3 letras, e o motivo vai no corpo", async () => {
  const env = await open();
  try {
    server.refusals.push(
      new ApiError("Abra o caixa", 409, { code: "CASH_REGISTER_REQUIRED" }),
    );
    await waitFor(() => env.button("waiter.checkout.register"));
    await click(env.button("waiter.checkout.register"));
    await waitFor(() => env.q(".wt-wallet-prompt"), "a recusa vira pergunta");
    const confirm = () => env.button("waiter.checkout.wallet.confirm");
    const reason = () => env.q(".wt-wallet-prompt textarea");

    await input(reason(), "  ab  ");
    assert.equal(confirm().disabled, true, "duas letras nao sao motivo");
    await input(reason(), "abc");
    assert.equal(confirm().disabled, false);
    await click(confirm());
    await waitFor(() => server.registered.length === 2);
    assert.equal(server.registered[0].walletReason, undefined);
    assert.equal(server.registered[1].walletReason, "abc");
    assert.equal(server.registered[1].amountCents, 2000);
  } finally {
    await env.close();
  }
});

test("divisoes todas pagas com saldo fora delas: recebe o excedente sem parte, e diz por que", async () => {
  const env = await open({
    bill: {
      status: "PARTIALLY_PAID",
      totalCents: 3000,
      paidCents: 2000,
      payments: [
        {
          id: "payment-1",
          method: "CASH",
          amountCents: 2000,
          billSplitId: "split-1",
        },
      ],
      splits: [
        {
          id: "split-1",
          name: "Ana",
          totalCents: 2000,
          isPaid: true,
          payments: [{ id: "payment-1", amountCents: 2000 }],
        },
      ],
    },
  });
  try {
    await waitFor(() => env.button("waiter.checkout.register"));
    assert.equal(
      env.q(".wt-blocked-reason").textContent,
      "waiter.checkout.blocked.splitSurplus",
    );
    const register = env.button("waiter.checkout.register");
    assert.equal(register.disabled, false, "o excedente e recebivel");
    await click(register);
    await waitFor(() => server.registered.length === 1);
    assert.equal(server.registered[0].amountCents, 1000);
    assert.equal(
      "billSplitId" in server.registered[0],
      false,
      "sem parte: o alvo e o excedente",
    );
  } finally {
    await env.close();
  }
});

test("pagamento feito fica na tela, e o numero grande do recibo e o que o cliente ENTREGOU", async () => {
  const env = await open({ allowOverpayment: true });
  try {
    await waitFor(() => env.button("waiter.checkout.register"));
    await input(env.q('[aria-label="waiter.checkout.amountTitle"]'), "50");
    await click(env.button("waiter.checkout.register"));
    await waitFor(() => env.q(".wt-payment-receipt"), "o recibo aparece");
    assert.equal(
      env.q(".wt-payment-receipt strong").textContent,
      "money:5000",
      "nem o aplicado (2000) nem o saldo (0)",
    );
    assert.deepEqual(server.paths, [], "o garcom le o recibo antes de sair");
  } finally {
    await env.close();
  }
});
