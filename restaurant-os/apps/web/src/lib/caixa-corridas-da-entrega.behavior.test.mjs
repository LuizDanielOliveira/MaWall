import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { staffReceipt } from "./testing/run-receipt-fixtures.mjs";

/*
 * AS CORRIDAS NO CAIXA (Entregas V3 6.4) — o `CashCenter` REAL, montado.
 *
 * O que so a tela do caixa decide: o painel das corridas pendentes so monta
 * com a Central de Entregas ligada na release; le a rota do CAIXA
 * (`/delivery/finance/runs`, `cash_register.view`) numa chave sob
 * `"cash-registers"` — e por isso o aviso `cash_register.delivery_run.updated`
 * o refaz pelo roteador do tempo real que ja existe, sem uma linha nova nele;
 * some quando nao ha pendente; e o caminho ate "Acertar agora" (aba Recolher)
 * so aparece para quem tem as permissoes da Central. O recibo que a gaveta
 * abre e o texto do painel sao cobertos, com o catalogo real, em
 * `delivery-run-dock.behavior.test.mjs` (6.4).
 */
const require = createRequire(import.meta.url);
// A gaveta usa a trava de rolagem dos dialogos (`dialog-lifecycle.ts`), que
// le o estilo calculado do documento.
globalThis.getComputedStyle ??= window.getComputedStyle.bind(window);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const translate = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
const authModule = loadComponent("auth/use-auth.ts");
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const { invalidateOperationalQueries } = loadComponent(
  "realtime/realtime-query-router.ts",
);

const DELIVERY_ON = {
  status: "ready",
  releaseCapabilitiesKnown: true,
  releaseCapabilities: { DELIVERY_ENABLED: true },
  flags: {},
  isEnabled: () => false,
};
const DELIVERY_OFF = {
  ...DELIVERY_ON,
  releaseCapabilities: { DELIVERY_ENABLED: false },
};
const CASH_ONLY = ["cash_register.view", "bill.view"];
const WITH_DELIVERY = [...CASH_ONLY, "delivery.view", "delivery.deliver", "delivery.return"];

const pending = (over = {}) => ({
  runId: "run_01HCAIXAAAAAAA",
  code: "AAAAAA",
  courier: { id: "courier-a", name: "Ana" },
  dispatchedAt: "2026-09-28T12:00:00.000Z",
  returnedAt: "2026-09-28T12:40:00.000Z",
  collectedAt: "2026-09-28T12:41:00.000Z",
  closedAt: null,
  stopCount: 2,
  financialState: "PENDING_REGISTER_CLOSED",
  pendingReason: "CASH_REGISTER_CLOSED",
  expectedCashCents: 10000,
  countedCashCents: 9000,
  differenceCents: -1000,
  revisionCount: 1,
  latestReceiptId: "rcpt_0000000CAIXA",
  legacy: false,
  ...over,
});

async function setup(t, { flags = DELIVERY_ON, permissions = CASH_ONLY, items = [pending()] } = {}) {
  const fetches = [];
  const state = { items };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const api = {
    cashRegisterCurrent: async () => null,
    cashRegisters: async () => ({ data: [], total: 0 }),
    cashRegisterUnlinkedPayments: async () => ({ count: 0, amountCents: 0, records: [] }),
    cashWallet: async () => ({ entries: [], balanceCents: 0, heldCount: 0, byMethod: [] }),
    cashRegisterPendingBills: async () => ({ bills: [], count: 0, remainingCents: 0 }),
  };
  const FlagsContext = React.createContext(null);
  const { CashCenter } = loadComponent("components/cash/CashCenter.tsx", {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../i18n": {
      __esModule: true,
      default: { t: translate },
      // No app a parte chega junto; aqui o texto e a propria chave.
      withLocalePart: (_part, load) => load,
    },
    "../../ui/formatters": formatting,
    "../../../ui/formatters": formatting,
    "./CashDialogs": { CashMovementDialog: () => null, CloseCashDialog: () => null, OpenCashDialog: () => null },
    "../documents/PrintButton": { PrintButton: () => null },
    "./UnlinkedPaymentsDialog": { UnlinkedPaymentsDialog: () => null },
    "../reports/GatewayPanel": { StuckChargesSection: () => null },
    "../../lib/api": { api },
    // A leitura das corridas (run-receipt-api.ts) passa por `apiFetch`.
    "../../../lib/api": {
      apiFetch: async (path, options) => {
        fetches.push({ path, query: options.query, token: options.token });
        const receipt = /^\/delivery\/finance\/runs\/([^/]+)\/receipt$/.exec(path);
        if (receipt) {
          return staffReceipt({ runId: receipt[1], receiptId: "rcpt_0000000CAIXA" });
        }
        return {
          items: state.items,
          nextCursor: null,
          hasMore: false,
          asOf: "2026-09-28T13:00:00.000Z",
          pendingCount: state.items.length,
        };
      },
    },
    "../../auth/use-auth": authModule,
    "../../app/use-effective-feature-flags": {
      EffectiveFeatureFlagsContext: FlagsContext,
    },
  });
  const props = {
    token: "fixture",
    canView: true,
    canManage: false,
    canWithdraw: false,
    canAdjust: false,
    canViewShifts: false,
    canManageShifts: false,
    realtimeActive: true,
  };
  const ui = await mount(CashCenter, props, (child) =>
    React.createElement(
      QueryClientProvider,
      { client },
      React.createElement(
        authModule.AuthContext.Provider,
        { value: { user: { permissions } } },
        flags === null
          ? child
          : React.createElement(FlagsContext.Provider, { value: flags }, child),
      ),
    ),
  );
  t.after(async () => {
    await ui.unmount();
    client.clear();
  });
  await flush();
  return { ...ui, fetches, state, client };
}

const panel = (ui) => ui.element.querySelector(".rr-cash-panel");

test("6.4: com entregas ligadas, 'O que precisa de voce' lista as corridas pendentes pela rota do CAIXA", async (t) => {
  const ui = await setup(t);
  await waitFor(() => panel(ui), "o painel das corridas pendentes");
  assert.deepEqual(ui.fetches, [
    { path: "/delivery/finance/runs", query: { state: "PENDING", limit: 20 }, token: "fixture" },
  ]);
  // Mora dentro de "O que precisa de voce".
  assert.ok(panel(ui).closest(".cash-exceptions"));
  const row = ui.element.querySelector('.rr-cash-row[data-history-run="run_01HCAIXAAAAAAA"]');
  assert.ok(row);
  assert.match(row.textContent, /Ana/);
  assert.match(row.textContent, /runReceipt\.state\.PENDING_REGISTER_CLOSED/);
  assert.match(row.textContent, /runReceipt\.cashPanel\.view/);
  // Sem as permissoes da Central: nenhum caminho ate o acerto.
  assert.equal(ui.element.querySelector(".rr-cash-link"), null);
  // A chave mora sob "cash-registers".
  assert.ok(
    ui.client.getQueryCache().find({ queryKey: ["cash-registers", "delivery-runs", "pending"] }),
  );
});

test("6.4: o aviso cash_register.delivery_run.updated refaz o painel pelo roteador que ja existia", async (t) => {
  const ui = await setup(t);
  await waitFor(() => panel(ui), "o painel");
  assert.equal(ui.fetches.length, 1);
  // A corrida foi acertada noutro lugar: o servidor avisa o caixa.
  ui.state.items = [];
  await act(async () => {
    invalidateOperationalQueries("cash_register.delivery_run.updated", ui.client);
  });
  await waitFor(() => ui.fetches.length === 2, "a lista foi relida");
  await waitFor(() => panel(ui) === null, "sem pendente, o painel some");
});

test("6.4: quem tem as permissoes da Central ve o caminho ate a aba Recolher", async (t) => {
  const ui = await setup(t, { permissions: WITH_DELIVERY });
  await waitFor(() => ui.element.querySelector(".rr-cash-link"), "o link");
  const link = ui.element.querySelector(".rr-cash-link");
  assert.equal(link.getAttribute("href"), "/app/delivery");
  assert.equal(link.textContent, "runReceipt.cashPanel.settleLink");
});

test("6.4: sem corrida pendente o painel nao ocupa espaco", async (t) => {
  const ui = await setup(t, { items: [] });
  await waitFor(() => ui.fetches.length === 1, "a leitura saiu");
  await flush();
  assert.equal(panel(ui), null);
});

test("6.4: com entregas desligadas na release (ou sem o mapa de flags) nada monta e nada e lido", async (t) => {
  for (const flags of [DELIVERY_OFF, null]) {
    const ui = await setup(t, { flags });
    await flush();
    await flush();
    assert.deepEqual(ui.fetches, [], `flags: ${flags ? "entregas desligadas" : "sem provedor"}`);
    assert.equal(panel(ui), null);
  }
});

test("6.4: 'Ver recibo' abre a gaveta do recibo pela rota do caixa", async (t) => {
  const ui = await setup(t);
  await waitFor(() => panel(ui), "o painel");
  const button = [...ui.element.querySelectorAll(".rr-cash-row button")].find(
    (candidate) => candidate.textContent.includes("runReceipt.cashPanel.view"),
  );
  await click(button);
  await waitFor(() => document.querySelector(".rr-drawer"), "a gaveta");
  const drawer = document.querySelector(".rr-drawer");
  assert.equal(drawer.getAttribute("role"), "dialog");
  assert.equal(drawer.getAttribute("aria-modal"), "true");
  await waitFor(
    () => ui.fetches.some((entry) => entry.path === "/delivery/finance/runs/run_01HCAIXAAAAAAA/receipt"),
    "o recibo e lido pela rota do caixa",
  );
  await waitFor(() => drawer.querySelector(".rr-receipt[data-state]"), "o recibo na gaveta");
  assert.ok(
    ui.client.getQueryCache().find({
      queryKey: ["cash-registers", "delivery-run-receipt", "run_01HCAIXAAAAAAA"],
    }),
    "o recibo do caixa mora sob o prefixo que o tempo real do caixa refaz",
  );
  await click(drawer.querySelector(".rr-icon-btn"));
  await waitFor(() => document.querySelector(".rr-drawer") === null, "a gaveta fecha");
});
