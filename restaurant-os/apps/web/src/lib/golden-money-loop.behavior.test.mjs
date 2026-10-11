import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O CICLO DO DINHEIRO NA TELA — executado (auditoria de testes, item 12,
 * fase 2, continuacao).
 *
 * `golden-money-loop-contract.test.mjs` lia nove arquivos de servidor e de
 * tela como texto. O lado do SERVIDOR ja era executado e passa a ser a prova:
 * `route-authority-inventory.spec` (a rota de estorno exige
 * `bill.payment.reverse`), `role-negative-authority.spec` (garcom e caixa sao
 * recusados no estorno; gerente e dono podem), `bills.service.spec` (a divisao
 * nasce do snapshot TRAVADO), `payment-charges.service.spec` (a intencao Pix
 * ativa e reusada), `pagseguro-pix.contract.spec` (o provedor recebe a chave
 * de idempotencia da cobranca) e `cash-registers.service.spec` (reabrir trava,
 * rele o estado, soma 1 e nao apaga nada). Aqui fica o lado da TELA:
 *
 *   - a divisao igual, por lugar e por item sai do painel com o pedido
 *     canonico que o servidor espera (um grupo por pessoa, `billItemId` e
 *     quantidade), e a divisao por item incompleta nao sai;
 *   - a Central de Contas so oferece o estorno a quem tem a chave propria;
 *   - o Pix integrado repete a MESMA chave de idempotencia enquanto a
 *     intencao nao foi confirmada, e so a troca quando ela fechou.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const translate = (key, values) =>
  values && typeof values === "object"
    ? `${key} ${Object.values(values)
        .filter((value) => typeof value !== "object")
        .join(" ")}`
    : key;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({
  locale: "en-US",
  currency: "USD",
  timeZone: "UTC",
});

/* ------------------------------- a divisao ------------------------------- */

const { BillSplitPanel } = loadComponent(
  "components/billing/BillSplitPanel.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "./billing.utils": { formatMoney: (cents) => `$${cents}` },
  },
);

const ITEMS = [
  { id: "item-1", nameSnapshot: "Burger", quantity: 3, totalCents: 3000 },
  { id: "item-2", nameSnapshot: "Soda", quantity: 1, totalCents: 500 },
];

async function splitPanel({ items = ITEMS, splits = [] } = {}) {
  const requests = [];
  const view = await mount(BillSplitPanel, {
    items,
    splits,
    disabled: false,
    busy: false,
    selectedId: null,
    onSelect() {},
    onCreate: async (request) => {
      requests.push(request);
      return true;
    },
  });
  const q = (selector) => view.element.querySelector(selector);
  return {
    ...view,
    requests,
    mode: () => q('select[aria-label="billing.split.mode"]'),
    count: () => q('input[aria-label="billing.split.count"]'),
    names: () => q('input[aria-label="billing.split.names"]'),
    apply: () => q(".bill-split-builder-controls button"),
    allocation: (item, group) =>
      q(
        `input[aria-label="billing.split.itemAllocationAria ${item} ${group}"]`,
      ),
  };
}

test("os tres modos de divisao existem e mandam o pedido canonico", async () => {
  const view = await splitPanel();
  try {
    const modes = [...view.mode().querySelectorAll("option")].map(
      (node) => node.value,
    );
    assert.deepEqual(modes, ["EQUAL", "BY_SEAT", "BY_ITEM"]);

    await input(view.count(), "3");
    await input(view.names(), "Ana, Bia, Cid");
    await click(view.apply());
    await input(view.mode(), "BY_SEAT");
    await input(view.count(), "2");
    await click(view.apply());
    assert.deepEqual(view.requests, [
      { mode: "EQUAL", count: 3, names: ["Ana", "Bia", "Cid"] },
      { mode: "BY_SEAT", count: 2 },
    ]);
  } finally {
    await view.unmount();
  }
});

test("divisao por item manda um grupo por pessoa com billItemId e quantidade", async () => {
  const view = await splitPanel();
  try {
    await input(view.mode(), "BY_ITEM");
    await input(view.names(), "Ana, Bia");
    // Ana fica com 2 burgers e o refrigerante; Bia com 1 burger.
    await input(view.allocation("Burger", 1), "2");
    await input(view.allocation("Burger", 2), "1");
    await input(view.allocation("Soda", 1), "1");
    await input(view.allocation("Soda", 2), "0");
    assert.equal(view.apply().disabled, false);
    await click(view.apply());
    assert.deepEqual(view.requests, [
      {
        mode: "BY_ITEM",
        groups: [
          {
            name: "Ana",
            items: [
              { billItemId: "item-1", quantity: 2 },
              { billItemId: "item-2", quantity: 1 },
            ],
          },
          { name: "Bia", items: [{ billItemId: "item-1", quantity: 1 }] },
        ],
      },
    ]);
  } finally {
    await view.unmount();
  }
});

test("divisao por item com unidade sobrando ou pessoa vazia nao sai da tela", async () => {
  const view = await splitPanel();
  try {
    await input(view.mode(), "BY_ITEM");
    // Sobra um burger sem dono.
    await input(view.allocation("Burger", 1), "1");
    await input(view.allocation("Burger", 2), "1");
    assert.equal(view.apply().disabled, true);
    assert.ok(view.element.querySelector(".bill-split-allocation-error"));
    await click(view.apply());
    // Tudo para Ana, nada para Bia.
    await input(view.allocation("Burger", 1), "3");
    await input(view.allocation("Burger", 2), "0");
    await input(view.allocation("Soda", 1), "1");
    await input(view.allocation("Soda", 2), "0");
    assert.equal(view.apply().disabled, true, "pessoa sem nada nao e quinhao");
    assert.deepEqual(view.requests, []);
  } finally {
    await view.unmount();
  }
});

test("qualquer pagamento num quinhao trava a redivisao", async () => {
  const view = await splitPanel({
    splits: [
      {
        id: "s-1",
        name: "Ana",
        totalCents: 1750,
        isPaid: false,
        payments: [{ id: "p-1", method: "PENDING", amountCents: 0 }],
      },
      { id: "s-2", name: "Bia", totalCents: 1750, isPaid: false, payments: [] },
    ],
  });
  try {
    assert.equal(
      view.element.querySelector(".bill-split-builder") == null,
      true,
    );
  } finally {
    await view.unmount();
  }
});

/* --------------------------- o estorno na Conta --------------------------- */

async function billingCenter(permissions) {
  const panels = [];
  const api = {
    bills: async () => ({ data: [], total: 0, page: 1, limit: 30 }),
    billsOutstanding: async () => ({
      owedCents: 0,
      overpaidCents: 0,
      counts: { open: 0, paymentRequested: 0, partiallyPaid: 0 },
      measuredAt: "2026-10-11T10:00:00Z",
    }),
    bill: async () => null,
    cashRegisterCurrent: async () => null,
  };
  const { BillingCenter } = loadComponent(
    "components/billing/BillingCenter.tsx",
    {
      "react-i18next": {
        useTranslation: () => ({ t: translate }),
        Trans: ({ i18nKey }) => i18nKey,
      },
      "../../lib/api": { api },
      "../../lib/use-operational-flags": { useOperationalFlags: () => ({}) },
      "../../ui/components": {
        useToast: () => ({ success() {}, danger() {}, info() {} }),
      },
      "../../ui/formatters": formatting,
      "./BillDetailPanel": {
        BillDetailPanel: (props) => {
          panels.push(props.permissions);
          return null;
        },
      },
      "./BillsList": { BillsList: () => null },
      "./BillingToolbar": { BillingToolbar: () => null },
      "../remote-data/RemoteDataBoundary": {
        RemoteDataBoundary: ({ children }) => children,
      },
      "../remote-data/use-online-status": { useOnlineStatus: () => true },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    BillingCenter,
    {
      token: "fixture",
      tables: [],
      permissions,
      realtimeActive: true,
      onOpenTable() {},
      onRefreshOperation: async () => {},
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  // Espera a autoridade da Conta ficar conhecida (lista lida).
  await waitFor(
    () => panels.at(-1)?.canRegisterPayment === true,
    "a Conta nao ficou pronta",
  );
  const last = panels.at(-1);
  await view.unmount();
  client.clear();
  return last;
}

test("a Conta so oferece o estorno a quem tem bill.payment.reverse", async () => {
  const cashier = await billingCenter([
    "bill.view",
    "bill.payment.register",
    "bill.close",
  ]);
  assert.equal(
    cashier.canReversePayment,
    false,
    "registrar pagamento nao e estornar",
  );
  const manager = await billingCenter([
    "bill.view",
    "bill.payment.register",
    "bill.close",
    "bill.payment.reverse",
  ]);
  assert.equal(manager.canReversePayment, true);
});

/* ------------------------- a chave do Pix integrado ------------------------ */

test("o Pix integrado repete a chave enquanto a intencao nao fecha, e troca depois", async (t) => {
  window.localStorage.clear();
  const http = loadComponent("lib/http-contract.ts");
  const errors = loadComponent("lib/api-error.ts", {
    "./http-contract.ts": http,
  });
  const { api } = loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    window.localStorage.clear();
  });
  const sent = [];
  let loseNext = false;
  globalThis.fetch = async (url, init) => {
    sent.push({
      path: new URL(String(url)).pathname,
      key: init.headers?.["Idempotency-Key"],
      body: JSON.parse(init.body),
    });
    if (loseNext) {
      loseNext = false;
      throw new TypeError("resposta perdida no caminho");
    }
    return new Response(JSON.stringify({ id: "charge-1", status: "PENDING" }), {
      status: 201,
      headers: { "content-type": "application/json" },
    });
  };

  // R$ 15 perde a resposta; no meio, uma cobranca de R$ 9 (outra intencao);
  // depois a retentativa dos R$ 15 e, ja confirmada, uma cobranca nova.
  loseNext = true;
  await assert.rejects(api.payments.createPixCharge("token", "bill-1", 1500));
  await api.payments.createPixCharge("token", "bill-1", 900);
  await api.payments.createPixCharge("token", "bill-1", 1500);
  await api.payments.createPixCharge("token", "bill-1", 1500);

  assert.deepEqual(
    sent.map((call) => call.path),
    Array(4).fill("/payments/bills/bill-1/pix-charges"),
  );
  assert.deepEqual(sent[0].body, { amountCents: 1500 });
  for (const call of sent)
    assert.match(call.key, /\S{16,}/, "toda cobranca leva chave");
  assert.notEqual(sent[1].key, sent[0].key, "outro valor e outra intencao");
  assert.equal(
    sent[2].key,
    sent[0].key,
    "a retentativa da MESMA intencao reusa a chave",
  );
  assert.notEqual(
    sent[3].key,
    sent[2].key,
    "intencao confirmada libera a chave",
  );
});
