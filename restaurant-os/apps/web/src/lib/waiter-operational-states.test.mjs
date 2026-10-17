import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";
import { loadCjs } from "./testing/load-cjs.mjs";

/*
 * OS DOZE ESTADOS DO SALAO, A DEMONSTRACAO E A CONTA QUE O PAGAMENTO
 * ATUALIZA — executados (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `waiter-mobile-operational-contract.test.mjs` contava no texto de
 * `waiter-data.ts` as aspas de cada estado declarado ("aparece duas vezes,
 * entao e produzido"), contava `code: "0N"` e `status:` nas linhas do demo e
 * procurava `"bill"` na lista de chaves do roteador. Aqui o resolvedor real
 * roda sobre as mesas do demo real e sobre quatro derivadas delas: cada
 * estado declarado sai de alguma mesa, o demo cobre as oito situacoes do
 * salao na ordem das mesas, e um evento de pagamento invalida a conta
 * `["bill", "session", id]` que o checkout le.
 */
const translate = (key, values) =>
  values ? `${key}${JSON.stringify(values)}` : key;
const demo = loadComponent("waiter/waiter-demo-data.ts");
const waiter = loadComponent("waiter/waiter-data.ts", {
  "../auth/use-auth": { useAuth: () => ({ token: null, user: null }) },
  "../lib/api": { api: {} },
  "../ui/formatters": {
    formatCurrency: (cents) => `money:${cents}`,
    getActiveFormatting: () => ({ locale: "en-US" }),
  },
  "../i18n": { __esModule: true, default: { t: translate } },
  "./waiter-demo-data": demo,
});
const ALL = [
  "table.view",
  "table.manage",
  "table.session.open",
  "table.session.close",
  "bill.view",
  "bill.close",
  "bill.payment.register",
  "order.create",
  "order.item.add",
  "order.send_to_kitchen",
];
const now = Date.now();
const top = (table) => waiter.resolveWaiterTable(table, ALL, now);
const needs = (table) =>
  waiter.resolveWaiterNeeds(table, ALL, now).map((need) => need.state);

function derived() {
  const byCode = (code) =>
    structuredClone(
      demo.buildWaiterDemoTables().find((table) => table.code === code),
    );
  const blocked = byCode("02");
  blocked.status = "BLOCKED";
  const consumption = byCode("04");
  for (const order of consumption.sessions[0].orders) {
    order.status = "DELIVERED";
    for (const ticket of order.kitchenTickets ?? [])
      ticket.status = "DELIVERED";
    for (const item of order.items ?? []) item.status = "DELIVERED";
  }
  const paid = byCode("06");
  paid.sessions[0].bill.status = "CLOSED";
  paid.sessions[0].bill.paidCents = paid.sessions[0].bill.totalCents;
  const draft = byCode("03");
  draft.sessions[0].orders = [
    {
      id: "order-draft",
      status: "DRAFT",
      items: [{ id: "item-1", status: "DRAFT", quantity: 1, totalCents: 800 }],
      kitchenTickets: [],
      createdAt: new Date(now).toISOString(),
    },
  ];
  return { blocked, consumption, paid, draft };
}

test("o demo tem oito mesas, 01 a 08, uma para cada situacao critica do salao", () => {
  const tables = demo.buildWaiterDemoTables();
  assert.deepEqual(
    tables.map((table) => table.code),
    ["01", "02", "03", "04", "05", "06", "07", "08"],
  );
  assert.deepEqual(
    tables.map((table) => top(table).state),
    [
      "dirty",
      "free",
      "no-order",
      "production",
      "ready",
      "payment",
      "partial",
      "call",
    ],
  );
  // A mesa 05 tem um ticket PRONTO: a acao e entregar, nao acompanhar.
  assert.deepEqual(
    tables.map((table) => top(table).primaryAction.kind),
    [
      "clean",
      "open",
      "new-order",
      "follow",
      "deliver",
      "bill-summary",
      "bill-summary",
      "resolve",
    ],
  );
});

test("todo estado declarado e produzido pelo resolvedor, e cada um pela mesa certa", () => {
  const { blocked, consumption, paid, draft } = derived();
  assert.equal(top(blocked).state, "blocked");
  assert.equal(top(blocked).primaryAction.kind, "unblock");
  assert.equal(top(consumption).state, "consumption");
  assert.equal(top(paid).state, "paid");
  assert.equal(top(paid).primaryAction.kind, "finish");
  assert.ok(needs(draft).includes("draft"));
  const produced = new Set(
    [
      ...demo.buildWaiterDemoTables(),
      blocked,
      consumption,
      paid,
      draft,
    ].flatMap(needs),
  );
  assert.deepEqual(
    [...produced].sort(),
    [...waiter.WAITER_TABLE_STATES].sort(),
  );
  assert.equal(
    new Set(waiter.WAITER_TABLE_STATES).size,
    waiter.WAITER_TABLE_STATES.length,
  );
});

test("pagamento registrado em outro aparelho invalida a conta que o checkout le", () => {
  const { QueryClient } = createRequire(import.meta.url)(
    "@tanstack/react-query",
  );
  const router = loadCjs("realtime/realtime-query-router.ts", {
    stubs: {
      "./delivery-query-invalidation": {
        invalidateDeliveryQueries: () => Promise.resolve(),
        invalidateCourierPositionQueries: () => Promise.resolve(),
      },
    },
  });
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  });
  try {
    client.setQueryData(["bill", "session", "session-1"], { id: "bill-1" });
    client.setQueryData(["bills"], []);
    router.invalidateOperationalQueries(["payment.registered"], client);
    assert.equal(
      client.getQueryState(["bill", "session", "session-1"]).isInvalidated,
      true,
    );
    assert.equal(client.getQueryState(["bills"]).isInvalidated, true);
  } finally {
    client.clear();
  }
});
