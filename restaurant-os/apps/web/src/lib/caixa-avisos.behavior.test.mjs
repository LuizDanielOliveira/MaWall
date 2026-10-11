import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * O CAIXA PRIMEIRO, E O DINHEIRO PRESO SEM NUMERO INVENTADO — montado
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `caixa-e-sacola.contract.test.mjs` fixava por posicao no texto que o painel
 * do caixa vem antes dos avisos e que a ficha "Tudo" nao carrega numero. Aqui
 * a `CashCenter` e a fila de cobrancas presas (`StuckChargesSection`) reais
 * sao montadas com o react-query real: o que se afirma e a ordem no DOM, o
 * que aparece em cada aba e o que o operador le em cada ficha. As regras de
 * FOLHA (grupo visivel sem `:has()`, colunas da sacola em subgrid) seguem no
 * contrato: o jsdom nao calcula layout.
 */
registerTsxHooks();
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const translate = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({
  locale: "en-US",
  currency: "USD",
  timeZone: "UTC",
});

const newClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });

/* ----------------------- a fila de cobrancas presas ----------------------- */

const KINDS = ["REFUND_DEAD_LETTER", "CAPTURED_UNRECORDED"];
const BY_KIND = { REFUND_DEAD_LETTER: 2, CAPTURED_UNRECORDED: 1 };

function charge(id) {
  return {
    id,
    billId: "bill-1",
    publicOrderTicketId: null,
    provider: "mercadopago",
    rail: "PIX",
    amountCents: 1000,
    feeCents: null,
    netCents: null,
    settlementDate: null,
    status: "PAID",
    attention: "REFUND_DEAD_LETTER",
    paidAt: null,
    settledAt: null,
    updatedAt: "2026-10-10T10:00:00Z",
    refundIntent: null,
    settleError: null,
  };
}

async function stuckPanel({ initialKind = null, respond }) {
  const { StuckChargesSection } = loadComponent(
    "components/reports/GatewayPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../auth/permissions": {
        usePermissions: () => ({
          user: { id: "u", tenantId: "t", branchId: "b" },
          can: (permission) => permission === "bill.payment.register",
        }),
      },
      "../remote-data/use-online-status": { useOnlineStatus: () => true },
      "./StuckRefundReview": { StuckRefundReview: () => null },
      "../../lib/stuck-charge-link": {
        stuckKindFromSearch: () => initialKind,
        stuckChargeIdFromSearch: () => null,
        stuckChargeHref: () => "/app/reports/gateway",
      },
      "../../ui/formatters": formatting,
      "../../lib/api": {
        CHARGE_ATTENTION_KINDS: KINDS,
        api: {
          payments: {
            chargesNeedingAttention: (_token, { kind }) =>
              respond(kind ?? null),
          },
        },
      },
    },
  );
  const client = newClient();
  const view = await mount(StuckChargesSection, { token: "fixture" }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    card: (key) =>
      [...view.element.querySelectorAll(".rep-stuck-card")].find((node) =>
        node.textContent.includes(key),
      ),
    lead: () =>
      view.element.querySelector(".rep-stuck-lead")?.textContent ?? null,
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

const page = (rows, total = rows.length) => ({
  data: rows,
  total,
  summary: { byKind: BY_KIND },
});

test('a ficha "Tudo" nao carrega numero; as classes carregam o resumo do servidor', async () => {
  const view = await stuckPanel({
    respond: async () => page([charge("c-1")], 2),
  });
  try {
    await waitFor(() => view.card("reports.stuck.all"));
    await waitFor(() => view.lead() !== null);
    const all = view.card("reports.stuck.all");
    assert.equal(all.querySelector(".rep-stuck-count") == null, true);
    assert.doesNotMatch(all.textContent, /\d/, "nenhuma soma das fichas");
    assert.equal(
      view
        .card("reports.stuck.kind.REFUND_DEAD_LETTER")
        .querySelector(".rep-stuck-count").textContent,
      "2",
    );
    // O total por extenso e o do conjunto pedido, nao 2 + 1.
    assert.equal(view.lead(), "reports.stuck.summaryCount 2");
  } finally {
    await view.cleanup();
  }
});

test("o total por extenso so sai em Tudo e da resposta DELE, nunca da anterior", async () => {
  const pendingAll = deferred();
  const view = await stuckPanel({
    initialKind: "CAPTURED_UNRECORDED",
    respond: (kind) =>
      kind === null
        ? pendingAll.promise
        : Promise.resolve(page([charge("c-x")], 1)),
  });
  try {
    await waitFor(() => view.element.querySelector(".rep-stuck-why p"));
    assert.equal(
      view.lead(),
      null,
      "com uma classe escolhida nao ha total de conjunto",
    );
    await click(view.card("reports.stuck.all"));
    // A resposta da classe ainda esta na tela (placeholder): sem total.
    assert.equal(
      view.lead(),
      null,
      "o total da classe nao pode virar o de tudo",
    );
    await act(async () => {
      pendingAll.resolve(
        page([charge("c-1"), charge("c-2"), charge("c-3")], 3),
      );
    });
    await waitFor(() => view.lead() !== null, "a resposta de tudo nao chegou");
    assert.equal(view.lead(), "reports.stuck.summaryCount 3");
  } finally {
    await view.cleanup();
  }
});

test('lista vazia de uma CLASSE nao diz "nada preso"; a do conjunto diz', async () => {
  const view = await stuckPanel({ respond: async () => page([], 0) });
  try {
    await waitFor(() =>
      view.element.textContent.includes("reports.stuck.empty"),
    );
    assert.doesNotMatch(view.element.textContent, /reports\.stuck\.emptyKind/);
    await click(view.card("reports.stuck.kind.REFUND_DEAD_LETTER"));
    await waitFor(() =>
      view.element.textContent.includes("reports.stuck.emptyKind"),
    );
  } finally {
    await view.cleanup();
  }
});

test("as duas frases de lista vazia existem nos dois idiomas", async () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = await loadCatalogWithParts(locale, ["reports"]);
    for (const key of ["reports.stuck.empty", "reports.stuck.emptyKind"]) {
      const text = catalogValue(catalog, key);
      assert.equal(typeof text, "string", `${locale} ${key}`);
      assert.ok(text.trim().length > 0, `${locale} ${key}`);
    }
    assert.notEqual(
      catalogValue(catalog, "reports.stuck.empty"),
      catalogValue(catalog, "reports.stuck.emptyKind"),
    );
  }
});

/* ------------------------------ o caixa primeiro --------------------------- */

async function cashCenter() {
  const api = {
    cashRegisterCurrent: async () => null,
    cashRegisters: async () => ({ data: [], total: 0 }),
    cashRegisterUnlinkedPayments: async () => ({
      count: 1,
      amountCents: 500,
      records: [],
    }),
    cashWallet: async () => ({
      entries: [
        {
          id: "w-1",
          status: "HELD",
          method: "CASH",
          amountCents: 500,
          reason: "caixa fechado",
          createdAt: "2026-10-10T10:00:00Z",
        },
      ],
      balanceCents: 500,
      heldCount: 1,
      byMethod: [{ method: "CASH", amountCents: 500 }],
    }),
    cashRegisterPendingBills: async () => ({
      bills: [
        {
          id: "bill-A",
          status: "PAYMENT_REQUESTED",
          totalCents: 1000,
          paidCents: 0,
          remainingCents: 1000,
          createdAt: "2026-10-10T10:00:00Z",
          tableSessionId: null,
          tableId: null,
          tableCode: null,
          orderCode: "A1",
          channel: "COUNTER",
          payments: [],
          splits: [],
        },
      ],
      count: 1,
      remainingCents: 1000,
    }),
  };
  const { CashCenter } = loadComponent("components/cash/CashCenter.tsx", {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../i18n": { __esModule: true, default: { t: translate } },
    "../../ui/formatters": formatting,
    "./CashDialogs": {
      CashMovementDialog: () => null,
      CloseCashDialog: () => null,
      OpenCashDialog: () => null,
    },
    "../documents/PrintButton": { PrintButton: () => null },
    "./UnlinkedPaymentsDialog": { UnlinkedPaymentsDialog: () => null },
    "../reports/GatewayPanel": {
      StuckChargesSection: () =>
        React.createElement("section", { className: "rep-stuck" }, "stuck"),
    },
    "../remote-data/RemoteDataBoundary": {
      RemoteDataBoundary: ({ children }) =>
        React.createElement("div", { className: "fixture-boundary" }, children),
    },
    "../../lib/api": { api },
    "../../auth/use-auth": {
      useAuth: () => ({
        user: { permissions: ["bill.view", "bill.payment.register"] },
      }),
    },
  });
  const client = newClient();
  const view = await mount(
    CashCenter,
    {
      token: "fixture",
      canView: true,
      canManage: true,
      canWithdraw: false,
      canAdjust: false,
      canViewShifts: false,
      canManageShifts: false,
      realtimeActive: true,
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

const FOLLOWS = 4; // Node.DOCUMENT_POSITION_FOLLOWING

test("quem abre o Caixa ve o caixa antes de atravessar os avisos, e os avisos sao do caixa de agora", async () => {
  const view = await cashCenter();
  try {
    await waitFor(() =>
      view.element.querySelector(".cash-exceptions .cash-pending"),
    );
    const main = view.element.querySelector(".fixture-boundary");
    const exceptions = view.element.querySelector(".cash-exceptions");
    assert.ok(main, "o painel principal do caixa esta na tela");
    assert.equal(
      Boolean(main.compareDocumentPosition(exceptions) & FOLLOWS),
      true,
      "o painel do caixa vem ANTES do grupo de avisos",
    );
    for (const selector of [
      ".cash-unlinked-warning",
      ".cash-pending",
      ".rep-stuck",
      ".cash-wallet",
    ]) {
      const node = view.element.querySelector(selector);
      assert.ok(node, `${selector} esta na tela`);
      assert.equal(
        exceptions.contains(node),
        true,
        `${selector} mora no grupo de avisos`,
      );
    }
    const history = [
      ...view.element.querySelectorAll(".cash-tabs button"),
    ].find((node) => node.textContent.includes("cash.center.tabHistory"));
    await click(history);
    assert.equal(
      view.element.querySelector(".cash-exceptions") == null,
      true,
      'em "Historico" os avisos sao ruido',
    );
  } finally {
    await view.cleanup();
  }
});
