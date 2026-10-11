import assert from "node:assert/strict";
import test from "node:test";
import {
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * FILIAL SEM MESA NAO E "TUDO EM ORDEM" — montada (auditoria de testes, item
 * 12, fase 2, continuacao).
 *
 * `waiter-journey-dead-end-contract.test.mjs` procurava no texto do
 * `WaiterTables` a conta `(tables ?? []).length === 0` e a ordem do titulo.
 * Aqui a tela real decide: sem mesa nenhuma o titulo diz que falta cadastrar e
 * a dica fala com quem pode cadastrar; uma busca sem resultado NAO vira
 * "filial sem mesa" (e o chip de limpar aparece); e a leitura que falha nunca
 * tem a cara de vazio.
 */
let model;
const translate = (key) => key;
const data = {
  isWaiterOnly: () => model.waiterOnly ?? false,
  prioritiesFromTables: () => [],
  useWaiterClock: () => 1_800_000_000_000,
  useWaiterTables: () => ({
    data: model.tables,
    isLoading: false,
    isError: Boolean(model.error),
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
const { WaiterTables } = loadComponent("waiter/routes/WaiterTables.tsx", {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "react-router-dom": { useNavigate: () => () => {} },
  "../../auth/use-auth": {
    useAuth: () => ({
      token: "test",
      user: { id: "waiter", permissions: ["table.view"] },
    }),
  },
  "../../ui/formatters": { getActiveFormatting: () => ({ locale: "en-US" }) },
  "../waiter-data": data,
});

const title = (view) => view.element.querySelector("#wt-now-title").textContent;
const clearChip = (view) =>
  [...view.element.querySelectorAll("button")].find((node) =>
    node.textContent.includes("waiter.tables.clearFilters"),
  ) ?? null;

test("sem mesa nenhuma: o titulo diz que falta cadastrar, nao 'tudo em ordem'", async () => {
  model = { tables: [] };
  const view = await mount(WaiterTables);
  try {
    assert.equal(title(view), "waiter.tables.emptySetup");
    assert.match(
      view.element.querySelector(".wt-now-calm").textContent,
      /emptySetupHintManager/,
    );
    assert.ok(clearChip(view) == null, "nao ha filtro a culpar");
  } finally {
    await view.unmount();
  }
  model = { tables: [], waiterOnly: true };
  const waiterView = await mount(WaiterTables);
  try {
    assert.match(
      waiterView.element.querySelector(".wt-now-calm").textContent,
      /emptySetupHintWaiter/,
    );
  } finally {
    await waiterView.unmount();
  }
});

test("busca sem resultado nao vira filial sem mesa, e oferece limpar", async () => {
  model = {
    tables: [
      {
        id: "table-1",
        code: "01",
        status: "AVAILABLE",
        capacity: 4,
        sessions: [],
      },
    ],
  };
  const view = await mount(WaiterTables);
  try {
    assert.equal(title(view), "waiter.tables.nowCalm");
    const searchButton = [...view.element.querySelectorAll("button")].find(
      (node) =>
        node.getAttribute("aria-label") === "waiter.tables.searchAria" ||
        node.textContent.includes("waiter.tables.search"),
    );
    if (searchButton) await click(searchButton);
    const field = view.element.querySelector(
      'input[type="search"], input[inputmode="search"], .wt-search input',
    );
    assert.ok(field, "campo de busca");
    await input(field, "zzz-nada");
    assert.equal(
      title(view),
      "waiter.tables.nowCalm",
      "a busca nao muda o titulo para filial vazia",
    );
    assert.ok(clearChip(view), "o chip de limpar aparece");
  } finally {
    await view.unmount();
  }
});

test("leitura que falha nunca tem a cara de filial vazia", async () => {
  model = { tables: undefined, error: true };
  const view = await mount(WaiterTables);
  try {
    assert.notEqual(title(view), "waiter.tables.emptySetup");
    assert.ok(view.element.querySelector(".wt-empty-error[role=alert]"));
  } finally {
    await view.unmount();
  }
});
