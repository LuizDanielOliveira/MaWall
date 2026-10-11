import assert from "node:assert/strict";
import test from "node:test";
import {
  click,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * OS FILTROS DO SALAO E AS CATEGORIAS DO "AGORA" — montados (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `waiter-mobile-operational-contract.test.mjs` lia os ids de `FILTERS` e de
 * `CATEGORY_FILTERS` no texto, procurava `user?.tenantId ... user?.id` na
 * chave do filtro e `sessionStorage.setItem(storageKey, filter)`. Aqui o
 * `WaiterTables` e o `WaiterOrders` reais: os quatro filtros na ordem, a
 * escolha lembrada por operador e filial (outro garcom no mesmo aparelho nao
 * herda), uma unica acao por linha, e as sete categorias do "Agora".
 */
let model;
const translate = (key) => key;
const data = {
  isWaiterOnly: () => false,
  prioritiesFromTables: () => [],
  useWaiterClock: () => 1_800_000_000_000,
  useWaiterTables: () => ({
    data: model.tables,
    isLoading: false,
    isError: false,
  }),
  openSessionOf: (table) => table.sessions?.[0] ?? null,
  tableBelongsToWaiter: () => false,
  billRemainingCents: () => 0,
  money: (amount) => `money:${amount}`,
  elapsedLabel: () => "20min",
  tableStatusInfo: () => ({ tone: "free", label: "Free" }),
  tableHasPendingProduction: () => false,
  resolveWaiterTable: () => ({
    label: "Free",
    tone: "free",
    severity: 0,
    evidence: [],
    primaryAction: { kind: "open", label: "Open", allowed: true },
  }),
  resolveWaiterNeeds: () => [],
  waiterActionDenialReason: () => null,
  waiterWaitLabel: () => "",
  waiterOperationalTable: ({ table }) => table,
};
const stubs = {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "react-router-dom": { useNavigate: () => () => {} },
  "../../auth/use-auth": {
    useAuth: () => ({ token: "test", user: model.user }),
  },
  "../../ui/formatters": { getActiveFormatting: () => ({ locale: "en-US" }) },
  "../waiter-data": data,
};
const { WaiterTables } = loadComponent("waiter/routes/WaiterTables.tsx", stubs);
const { WaiterOrders } = loadComponent("waiter/routes/WaiterOrders.tsx", stubs);

const waiterUser = (id) => ({
  id,
  tenantId: "tenant-1",
  branchId: "branch-1",
  permissions: ["table.view"],
});
const tables = [1, 2, 3].map((index) => ({
  id: `table-${index}`,
  code: `0${index}`,
  status: "AVAILABLE",
  capacity: 4,
  sessions: [],
}));
const chips = (view) =>
  [...view.element.querySelectorAll("button.wt-chip")].filter((node) =>
    node.textContent.startsWith("waiter.tables.filters."),
  );
const active = (view) =>
  chips(view).find((node) => node.getAttribute("aria-pressed") === "true")
    ?.textContent;

test("quatro filtros, na ordem do turno, e a escolha lembrada so para quem escolheu", async () => {
  window.sessionStorage.clear();
  model = { tables, user: waiterUser("waiter-a") };
  const first = await mount(WaiterTables);
  try {
    assert.deepEqual(
      chips(first).map((node) => node.textContent),
      [
        "waiter.tables.filters.mine",
        "waiter.tables.filters.attention",
        "waiter.tables.filters.all",
        "waiter.tables.filters.free",
      ],
    );
    await click(
      chips(first).find(
        (node) => node.textContent === "waiter.tables.filters.free",
      ),
    );
    assert.equal(active(first), "waiter.tables.filters.free");
  } finally {
    await first.unmount();
  }

  const again = await mount(WaiterTables);
  try {
    assert.equal(
      active(again),
      "waiter.tables.filters.free",
      "voltar a tela devolve a escolha",
    );
  } finally {
    await again.unmount();
  }

  model = { tables, user: waiterUser("waiter-b") };
  const colleague = await mount(WaiterTables);
  try {
    assert.notEqual(
      active(colleague),
      "waiter.tables.filters.free",
      "o colega no mesmo aparelho nao herda",
    );
  } finally {
    await colleague.unmount();
    window.sessionStorage.clear();
  }
});

test("cada linha do salao tem uma acao so, a que o resolvedor deu", async () => {
  model = { tables, user: waiterUser("waiter-a") };
  const view = await mount(WaiterTables);
  try {
    const rows = [...view.element.querySelectorAll(".wt-table-row")];
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.equal(row.querySelectorAll(".wt-table-row-action").length, 1);
    }
  } finally {
    await view.unmount();
  }
});

test("o 'Agora' tem sete categorias, na ordem", async () => {
  model = { tables, user: waiterUser("waiter-a") };
  const view = await mount(WaiterOrders);
  try {
    const categories = [...view.element.querySelectorAll("button.wt-chip")]
      .map(
        (node) =>
          node.textContent.match(/waiter\.orders\.categories\.\w+/)?.[0],
      )
      .filter(Boolean);
    assert.deepEqual(categories, [
      "waiter.orders.categories.all",
      "waiter.orders.categories.ready",
      "waiter.orders.categories.calls",
      "waiter.orders.categories.bills",
      "waiter.orders.categories.cleaning",
      "waiter.orders.categories.production",
      "waiter.orders.categories.incidents",
    ]);
  } finally {
    await view.unmount();
  }
});
