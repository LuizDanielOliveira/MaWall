import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * "FALTA ENTRAR" E SALDO DO SERVIDOR, NAO SOMA DA LISTA — montado (auditoria
 * de testes, item 12, fase 2, continuacao).
 *
 * O defeito de origem: o topo somava o restante das contas vivas DA LISTA do
 * periodo (`createdAt >= hoje`, `limit: 200`). A comanda aberta anteontem
 * ficava fora e o numero afirmava menos do que se devia.
 *
 * `billing-outstanding-contract.test.mjs` proibia por texto que o topo
 * derivasse da lista (`doesNotMatch(hero, /getRemainingCents/)`). Aqui a
 * Central de Contas real e montada com uma lista cuja soma NAO fecha com o
 * saldo do servidor, e o que se afirma e o numero que o operador le: o do
 * servidor, com as contagens da MESMA resposta. O cliente HTTP real prova a
 * rota; a ordem `outstanding` antes de `:id` e provada no servidor
 * (`bills.controller.outstanding-route.spec.ts`).
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const translate = (key, options) =>
  options && typeof options === "object"
    ? `${key} ${Object.values(options)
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
const money = (cents) => formatting.formatCurrency(cents);

const i18nStub = {
  useTranslation: () => ({ t: translate }),
  Trans: ({ i18nKey, count }) => `${i18nKey} ${count}`,
};

/** Uma conta viva da lista do periodo: o restante dela NAO e o saldo. */
const listBill = (id, totalCents) => ({
  id,
  status: "OPEN",
  totalCents,
  paidCents: 0,
  subtotalCents: totalCents,
  serviceFeeCents: 0,
  discountCents: 0,
  tableSessionId: null,
  orderId: null,
  channel: "COUNTER",
  createdAt: "2026-10-11T10:00:00Z",
  updatedAt: "2026-10-11T10:00:00Z",
  items: [],
  payments: [],
  splits: [],
});

async function center({ outstanding, props = {} }) {
  const calls = { outstanding: 0, list: 0, detail: [] };
  const state = { outstanding };
  const api = {
    bills: async () => {
      calls.list += 1;
      // Duas contas vivas na pagina: somariam R$ 999,99 — o saldo e outro.
      return {
        data: [listBill("b-1", 50000), listBill("b-2", 49999)],
        total: 2,
        page: 1,
        limit: 30,
      };
    },
    billsOutstanding: async () => {
      calls.outstanding += 1;
      if (state.outstanding instanceof Error) throw state.outstanding;
      return structuredClone(state.outstanding);
    },
    bill: async (_token, id) => { calls.detail.push(id); return null; },
    cashRegisterCurrent: async () => null,
  };
  const { BillingCenter } = loadComponent(
    "components/billing/BillingCenter.tsx",
    {
      "react-i18next": i18nStub,
      "../../lib/api": { api },
      "../../lib/use-operational-flags": { useOperationalFlags: () => ({}) },
      "../../ui/components": {
        useToast: () => ({ success() {}, danger() {}, info() {} }),
      },
      "../../ui/formatters": formatting,
      "./BillDetailPanel": { BillDetailPanel: () => null },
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
      permissions: ["bill.view"],
      realtimeActive: true,
      onOpenTable() {},
      onRefreshOperation: async () => {},
      ...props,
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    calls,
    state,
    due: () => view.element.querySelector(".bil-due")?.textContent ?? null,
    unknown: () =>
      view.element.querySelector(".bil-due-unknown")?.textContent ?? null,
    liveCount: () =>
      view.element.querySelector(".bil-count")?.textContent ?? null,
    chipCount: (key) =>
      [...view.element.querySelectorAll(".bil-chip")]
        .find((node) => node.textContent.startsWith(key))
        ?.querySelector("b")?.textContent ?? null,
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

const OUTSTANDING = {
  owedCents: 424242,
  overpaidCents: 0,
  counts: { open: 4, paymentRequested: 2, partiallyPaid: 1 },
  measuredAt: "2026-10-11T10:00:00Z",
};

test("handoff source opens the exact bill with a fresh detail query, without registering payment", async () => {
  const view = await center({ outstanding: OUTSTANDING, props: { focusBillId: "bill-outside-first-page" } });
  try { await waitFor(() => view.calls.detail.includes("bill-outside-first-page")); assert.equal(view.calls.detail.at(-1), "bill-outside-first-page"); }
  finally { await view.cleanup(); }
});

test("o numero grande e o saldo do servidor, nao a soma das contas da lista", async () => {
  const view = await center({ outstanding: OUTSTANDING });
  try {
    await waitFor(() => view.due() !== null, "o saldo nao chegou ao topo");
    assert.equal(view.calls.list > 0, true, "a lista tambem foi lida");
    assert.match(
      view.due(),
      new RegExp(money(424242).replace(/[$.]/g, "\\$&")),
    );
    assert.doesNotMatch(
      view.due(),
      new RegExp(money(99999).replace(/[$.]/g, "\\$&")),
    );
    // As contagens saem da MESMA resposta: 4 + 2 + 1, nao as 2 da pagina.
    assert.equal(view.liveCount(), "billing.book.liveBills 7");
    assert.equal(view.chipCount("billing.hero.open"), "4");
    assert.equal(view.chipCount("billing.hero.requested"), "2");
    assert.equal(view.chipCount("billing.hero.partial"), "1");
  } finally {
    await view.cleanup();
  }
});

test("saldo que nao veio DIZ que nao veio, sem trocar pela soma da pagina", async () => {
  const view = await center({ outstanding: new Error("503") });
  try {
    await waitFor(() => view.unknown() !== null, "a ausencia nao foi dita");
    assert.equal(view.unknown(), "billing.hero.unavailable");
    assert.equal(view.due(), null);
    assert.equal(view.liveCount(), null, "sem saldo, sem contagem inventada");
    assert.doesNotMatch(
      view.element.textContent,
      new RegExp(money(99999).replace(/[$.]/g, "\\$&")),
    );
  } finally {
    await view.cleanup();
  }
});

test("atualizar rele o saldo do servidor", async () => {
  const view = await center({ outstanding: OUTSTANDING });
  try {
    await waitFor(() => view.due() !== null);
    const before = view.calls.outstanding;
    view.state.outstanding = { ...OUTSTANDING, owedCents: 1000 };
    await click(view.element.querySelector(".bil-tools-btn"));
    await click(view.element.querySelector(".bil-icon-btn"));
    await waitFor(
      () => view.calls.outstanding > before,
      "o saldo nao foi relido",
    );
    await waitFor(
      () => view.due()?.includes(money(1000)),
      "o topo nao mostrou o saldo novo",
    );
  } finally {
    await view.cleanup();
  }
});

test("o cliente pede o saldo em GET /bills/outstanding", async (t) => {
  const http = loadComponent("lib/http-contract.ts");
  const errors = loadComponent("lib/api-error.ts", {
    "./http-contract.ts": http,
  });
  const { api } = loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({
      path: new URL(String(url)).pathname,
      method: init.method ?? "GET",
    });
    return new Response(JSON.stringify(OUTSTANDING), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  assert.deepEqual(await api.billsOutstanding("token"), OUTSTANDING);
  assert.deepEqual(sent, [{ path: "/bills/outstanding", method: "GET" }]);
});
