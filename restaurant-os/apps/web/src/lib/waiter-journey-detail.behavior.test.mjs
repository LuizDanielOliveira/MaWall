import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * A MESA DO GARCOM NAO TEM BECO — montada (auditoria de testes, item 12, fase
 * 2, continuacao).
 *
 * `waiter-journey-dead-end-contract.test.mjs` recortava o `WaiterTableDetail`
 * e procurava `status: "OCCUPIED"`, `if (delivered === 0)`,
 * `currentSession.status === "CLOSED"` e `setTransferError(`. Aqui a tela real
 * roda com o react-query real e o `waiter-data` real (resolvedor, ganchos de
 * leitura); so a rede e trocada:
 *
 *   - abrir a mesa semeia a lista com a mesa OCUPADA e a sessao corrente antes
 *     de ir para o pedido (o resolvedor nao a ve como incidente);
 *   - entregar com um ticket recusado entrega os outros, um por vez, e diz os
 *     numeros no canal assertivo;
 *   - finalizar le a sessao e a conta do servidor: sessao ja fechada termina
 *     em sucesso, conta com saldo no servidor recusa mesmo com o cache pago;
 *   - o erro da transferencia nasce dentro da folha, que continua aberta, e
 *     some ao trocar de destino.
 */
const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  onlineManager,
} = require("@tanstack/react-query");

class ApiError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const translate = (key, values) =>
  values ? `${key}${JSON.stringify(values)}` : key;
const copy = (value) => structuredClone(value);
const OPENED_AT = "2026-10-11T12:00:00.000Z";

function occupiedTable(session, overrides = {}) {
  return {
    id: "table-1",
    code: "01",
    status: "OCCUPIED",
    capacity: 4,
    currentSessionId: session.id,
    sessions: [
      {
        id: session.id,
        status: "OPEN",
        partySize: 2,
        waiterId: "waiter",
        openedAt: OPENED_AT,
        bill: session.bill ?? null,
        orders: session.orders,
      },
    ],
    ...overrides,
  };
}

async function detail({
  tables,
  session = null,
  bill = null,
  permissions = [],
  api: overrides = {},
  offline,
  pending = [],
}) {
  const navigations = [];
  const calls = [];
  const queue = { pending: copy(pending) };
  const server = {
    tables: copy(tables),
    session: copy(session),
    bill: copy(bill),
    tablesGate: null,
  };
  const record =
    (name, answer) =>
    async (...args) => {
      calls.push([name, ...args.slice(1)]);
      return answer(...args.slice(1));
    };
  const api = {
    tables: record("tables", async () => {
      if (server.tablesGate) await server.tablesGate.promise;
      return copy(server.tables);
    }),
    tableSession: record("tableSession", () => copy(server.session)),
    billBySession: record("billBySession", () => copy(server.bill)),
    customers: async () => ({ data: [] }),
    openTableSession: record("openTableSession", () => {
      throw new Error("not configured");
    }),
    deliverWaiterTicket: record("deliverWaiterTicket", () => ({})),
    requestBill: record("requestBill", () => copy(server.bill)),
    closeBill: record("closeBill", () => ({
      ...copy(server.bill),
      status: "CLOSED",
    })),
    bill: record("bill", () => copy(server.bill)),
    closeTableSession: record("closeTableSession", () => ({
      ...copy(server.session),
      status: "CLOSED",
    })),
    ...overrides,
  };
  const user = {
    id: "waiter",
    permissions: ["table.view", "bill.view", "order.create", ...permissions],
  };
  const auth = { useAuth: () => ({ token: "fixture", user }) };
  const demo = {
    useWaiterDemo: () => ({ demoMode: false, active: false, tables: [] }),
    demoSessionById: () => null,
  };
  const formatters = {
    getActiveFormatting: () => ({ locale: "en-US" }),
    formatCurrency: (cents) => `money:${cents}`,
    formatDateTime: (iso) => iso,
    formatTime: (iso) => iso,
  };
  const { WaiterTableDetail } = loadComponent(
    "waiter/routes/WaiterTableDetail.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "react-router-dom": {
        useNavigate: () => (path) => navigations.push(path),
        useParams: () => ({ tableId: "table-1" }),
        useSearchParams: () => [new URLSearchParams()],
      },
      "../../auth/use-auth": auth,
      "../auth/use-auth": auth,
      "../../lib/api": { api, ApiError },
      "../lib/api": { api, ApiError },
      "../../ui/formatters": formatters,
      "../ui/formatters": formatters,
      "../i18n": { __esModule: true, default: { t: translate } },
      "../../lib/haptics": { haptic() {} },
      "../../lib/use-operational-flags": {
        useOperationalFlags: () => ({
          blockBillRequestWithPendingProduction: true,
        }),
      },
      "../../ui/dialog-lifecycle": { useDialogLifecycle() {} },
      "../waiter-demo-data": demo,
      "./waiter-demo-data": demo,
      "../offline-queue": {
        OFFLINE_QUEUE_NETWORK_MODE: "always",
        offlineQueueScopeFor: () => "fixture",
        useOfflineQueue: () => queue,
        executeOfflineMutation: async (_token, _scope, labelKey, spec) => {
          const result = offline
            ? await offline(spec)
            : { queued: false, value: {} };
          if (result.queued) queue.pending.push({ labelKey, spec: copy(spec) });
          return result;
        },
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(WaiterTableDetail, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  const buttons = () => [
    ...view.element.querySelectorAll("button"),
    ...document.body.querySelectorAll(".wt-transfer-sheet button"),
  ];
  const button = (text) =>
    buttons().find((node) => node.textContent.trim().startsWith(text)) ?? null;
  return {
    ...view,
    calls,
    server,
    client,
    queue,
    navigations,
    button,
    names: () => calls.map(([name]) => name),
    toast: () =>
      view.element.querySelector(".wt-toast-error")?.textContent ?? null,
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

/* --------------------------- abrir a mesa --------------------------- */

test("abrir a mesa semeia a lista com a mesa OCUPADA e a sessao corrente antes de ir ao pedido", async () => {
  const reread = deferred();
  const created = {
    id: "session-9",
    tableId: "table-1",
    status: "OPEN",
    partySize: 2,
    waiterId: "waiter",
    openedAt: OPENED_AT,
    customer: null,
  };
  const view = await detail({
    tables: [
      {
        id: "table-1",
        code: "01",
        status: "AVAILABLE",
        capacity: 4,
        currentSessionId: null,
        sessions: [],
      },
    ],
    permissions: ["table.session.open"],
    api: {
      openTableSession: async () => created,
    },
  });
  try {
    await waitFor(() => view.button("waiter.detail.openTable"));
    // A releitura da lista fica presa: o que a tela mostra e a SEMENTE.
    view.server.tablesGate = reread;
    await click(view.button("waiter.detail.openTable"));
    await waitFor(() => view.navigations.includes("/tables/table-1/order"));
    const seeded = view.client
      .getQueryData(["tables"])
      ?.find((table) => table.id === "table-1");
    assert.equal(seeded.status, "OCCUPIED");
    assert.equal(seeded.currentSessionId, "session-9");
    assert.deepEqual(
      seeded.sessions
        .filter((item) => item.status === "OPEN")
        .map((item) => item.id),
      ["session-9"],
    );
  } finally {
    view.server.tablesGate = null;
    reread.resolve();
    await view.cleanup();
  }
});

/* --------------------------- entrega parcial --------------------------- */

function readySession(ticketIds) {
  return {
    id: "session-1",
    tableId: "table-1",
    status: "OPEN",
    partySize: 2,
    openedAt: OPENED_AT,
    waiterId: "waiter",
    events: [],
    bill: null,
    orders: [
      {
        id: "order-1",
        status: "READY",
        createdAt: OPENED_AT,
        items: [],
        kitchenTickets: ticketIds.map((id) => ({
          id,
          status: "READY",
          items: [],
        })),
      },
    ],
  };
}

test("entrega com um ticket recusado entrega os outros, um por vez, e diz os numeros", async () => {
  const session = readySession(["t-1", "t-2", "t-3"]);
  let inFlight = 0;
  let overlap = false;
  const view = await detail({
    tables: [occupiedTable(session)],
    session,
    permissions: ["table.manage"],
    api: {
      deliverWaiterTicket: async (_token, _session, ticketId) => {
        inFlight += 1;
        if (inFlight > 1) overlap = true;
        await new Promise((done) => setTimeout(done, 1));
        inFlight -= 1;
        view.calls.push(["deliverWaiterTicket", ticketId]);
        if (ticketId === "t-2") throw new ApiError("Ticket mudou");
        return {};
      },
    },
  });
  try {
    await waitFor(() => view.element.querySelector(".wt-now-action button"));
    await click(view.element.querySelector(".wt-now-action button"));
    await waitFor(() => view.toast());
    assert.deepEqual(
      view.calls
        .filter(([name]) => name === "deliverWaiterTicket")
        .map(([, id]) => id),
      ["t-1", "t-2", "t-3"],
      "o ticket recusado nao abandona os seguintes",
    );
    assert.equal(
      overlap,
      false,
      "as entregas saem uma por vez (ordem de trava do servidor)",
    );
    assert.match(view.toast(), /waiter\.detail\.deliverPartial/);
    assert.match(view.toast(), /"delivered":2/);
    assert.match(view.toast(), /"total":3/);
    assert.match(view.toast(), /"failed":1/);
  } finally {
    await view.cleanup();
  }
});

test("entrega em que nada saiu e falha de verdade", async () => {
  const session = readySession(["t-1"]);
  const view = await detail({
    tables: [occupiedTable(session)],
    session,
    permissions: ["table.manage"],
    api: {
      deliverWaiterTicket: async () => {
        throw new ApiError("Ticket mudou");
      },
    },
  });
  try {
    await waitFor(() => view.element.querySelector(".wt-now-action button"));
    await click(view.element.querySelector(".wt-now-action button"));
    await waitFor(() => view.toast());
    assert.equal(view.toast(), "Ticket mudou");
  } finally {
    await view.cleanup();
  }
});

/* --------------------------- finalizar --------------------------- */

function paidSession() {
  const bill = {
    id: "bill-1",
    status: "CLOSED",
    totalCents: 2000,
    paidCents: 2000,
    subtotalCents: 2000,
    payments: [],
    splits: [],
    updatedAt: OPENED_AT,
  };
  return {
    bill,
    session: {
      id: "session-1",
      tableId: "table-1",
      status: "OPEN",
      partySize: 2,
      openedAt: OPENED_AT,
      waiterId: "waiter",
      events: [],
      bill,
      orders: [
        {
          id: "order-1",
          status: "DELIVERED",
          createdAt: OPENED_AT,
          items: [],
          kitchenTickets: [],
        },
      ],
    },
  };
}

test("finalizar com a sessao ja fechada no servidor termina em sucesso, sem repetir escrita", async () => {
  const { bill, session } = paidSession();
  const view = await detail({
    tables: [occupiedTable(session)],
    session,
    bill,
    permissions: ["table.session.close"],
  });
  try {
    await waitFor(() => view.element.querySelector(".wt-now-action button"));
    view.server.session = { ...view.server.session, status: "CLOSED" };
    await click(view.element.querySelector(".wt-now-action button"));
    await waitFor(() => view.navigations.includes("/tables"));
    assert.deepEqual(
      view.names().filter((name) => /^close|^requestBill/.test(name)),
      [],
      "nada a fechar de novo",
    );
    assert.ok(view.toast() == null);
  } finally {
    await view.cleanup();
  }
});

test("finalizar le a conta do servidor: saldo que o cache nao viu recusa antes de fechar", async () => {
  const { bill, session } = paidSession();
  const view = await detail({
    tables: [occupiedTable(session)],
    session,
    bill,
    permissions: ["table.session.close"],
  });
  try {
    await waitFor(() => view.element.querySelector(".wt-now-action button"));
    view.server.bill = {
      ...view.server.bill,
      status: "PARTIALLY_PAID",
      paidCents: 1500,
    };
    await click(view.element.querySelector(".wt-now-action button"));
    await waitFor(() => view.toast());
    // A recusa e da propria tela e diz O QUE falta; antes ela sumia atras da
    // frase generica de "nao foi possivel finalizar".
    assert.equal(view.toast(), "waiter.detail.errors.openAmount");
    assert.ok(view.names().includes("billBySession"), "a conta foi relida");
    assert.deepEqual(
      view.names().filter((name) => /^close/.test(name)),
      [],
    );
    assert.equal(view.navigations.includes("/tables"), false);
  } finally {
    await view.cleanup();
  }
});

/* --------------------------- transferencia --------------------------- */

test("o erro da transferencia nasce dentro da folha aberta e some ao trocar de destino", async () => {
  const session = {
    ...readySession([]),
    orders: [],
  };
  const tables = [
    occupiedTable(session),
    {
      id: "table-2",
      code: "02",
      status: "AVAILABLE",
      capacity: 2,
      currentSessionId: null,
      sessions: [],
    },
    {
      id: "table-3",
      code: "03",
      status: "AVAILABLE",
      capacity: 2,
      currentSessionId: null,
      sessions: [],
    },
  ];
  const view = await detail({
    tables,
    session,
    permissions: ["table.session.transfer"],
    offline: async () => {
      throw new ApiError("Mesa destino ja possui sessao aberta");
    },
  });
  try {
    await waitFor(() => view.button("waiter.detail.transferTable"));
    await click(view.button("waiter.detail.transferTable"));
    const sheet = () => document.body.querySelector(".wt-transfer-sheet");
    assert.ok(sheet());
    const targets = () => [
      ...sheet().querySelectorAll(".wt-transfer-grid button"),
    ];
    await click(targets()[0]);
    await click(view.button("waiter.detail.transferConfirm"));
    await waitFor(() => sheet()?.querySelector(".wt-sheet-error"));
    assert.equal(
      sheet().querySelector("footer .wt-sheet-error").textContent,
      "Mesa destino ja possui sessao aberta",
    );
    assert.equal(
      sheet().querySelector("footer .wt-sheet-error").getAttribute("role"),
      "alert",
    );
    assert.ok(view.toast() == null, "o erro nao cai na pagina, atras da folha");
    assert.equal(
      targets()[0].getAttribute("aria-pressed"),
      "true",
      "a escolha continua",
    );
    await click(targets()[1]);
    assert.ok(
      sheet().querySelector(".wt-sheet-error") == null,
      "trocar de destino limpa o erro",
    );
  } finally {
    await view.cleanup();
  }
});

/* --------------------------- mesa ocupada sem sessao --------------------------- */

test("mesa ocupada sem sessao recebe a transicao legal: DIRTY, nunca AVAILABLE", async () => {
  const specs = [];
  const view = await detail({
    tables: [
      {
        id: "table-1",
        code: "01",
        status: "ORDER_IN_PROGRESS",
        capacity: 4,
        currentSessionId: null,
        sessions: [],
      },
    ],
    permissions: ["table.manage"],
    offline: async (spec) => {
      specs.push(spec);
      return { queued: false, value: {} };
    },
  });
  try {
    await waitFor(() => view.button("waiter.detail.recoverAction"));
    await click(view.button("waiter.detail.recoverAction"));
    await waitFor(() => specs.length === 1);
    assert.equal(specs[0].path, "/tables/table-1/status");
    assert.equal(specs[0].body.status, "DIRTY");
  } finally {
    await view.cleanup();
  }
});

/* --------------------------- fila offline --------------------------- */

test("transferencia que entrou na fila fica na mesa de origem e diz que esta na fila", async () => {
  const session = { ...readySession([]), orders: [] };
  const view = await detail({
    tables: [
      occupiedTable(session),
      {
        id: "table-2",
        code: "02",
        status: "AVAILABLE",
        capacity: 2,
        currentSessionId: null,
        sessions: [],
      },
    ],
    session,
    permissions: ["table.session.transfer"],
    offline: async (spec) => ({
      queued: true,
      entry: { id: "queued-1", spec },
    }),
  });
  try {
    await waitFor(() => view.button("waiter.detail.transferTable"));
    onlineManager.setOnline(false);
    await click(view.button("waiter.detail.transferTable"));
    const sheet = () => document.body.querySelector(".wt-transfer-sheet");
    await click(sheet().querySelector(".wt-transfer-grid button"));
    await click(view.button("waiter.detail.transferConfirm"));
    await waitFor(() => view.element.querySelector(".wt-toast-info"));
    assert.equal(
      view.element.querySelector(".wt-toast-info").textContent,
      "waiter.detail.transferQueued",
    );
    assert.deepEqual(
      view.navigations,
      [],
      "a origem continua sendo a verdade ate o replay confirmar",
    );
  } finally {
    await view.cleanup();
    onlineManager.setOnline(true);
  }
});

test("mudanca de status que entrou na fila e dita como tal", async () => {
  const view = await detail({
    tables: [
      {
        id: "table-1",
        code: "01",
        status: "ORDER_IN_PROGRESS",
        capacity: 4,
        currentSessionId: null,
        sessions: [],
      },
    ],
    permissions: ["table.manage"],
    offline: async (spec) => ({
      queued: true,
      entry: { id: "queued-1", spec },
    }),
  });
  try {
    await waitFor(() => view.button("waiter.detail.recoverAction"));
    onlineManager.setOnline(false);
    await click(view.button("waiter.detail.recoverAction"));
    await waitFor(() => view.element.querySelector(".wt-toast-info"));
    assert.equal(
      view.element.querySelector(".wt-toast-info").textContent,
      "waiter.detail.statusQueued",
    );
  } finally {
    await view.cleanup();
    onlineManager.setOnline(true);
  }
});

test("cancelar rascunho no detalhe offline usa a fila e bloqueia repeticao inclusive ao remontar", async () => {
  const session = {
    ...readySession([]),
    orders: [
      {
        id: "draft-1",
        status: "DRAFT",
        createdAt: OPENED_AT,
        items: [],
        kitchenTickets: [],
      },
    ],
  };
  let directCalls = 0;
  let queueCalls = 0;
  const options = {
    tables: [occupiedTable(session)],
    session,
    permissions: ["order.item.cancel"],
    api: {
      cancelOrder: async () => {
        directCalls += 1;
        return {};
      },
    },
    offline: async () => {
      queueCalls += 1;
      return { queued: true, value: null };
    },
  };
  const view = await detail(options);
  let pending;
  try {
    await waitFor(() => view.button("waiter.detail.cancel"));
    onlineManager.setOnline(false);
    await click(view.button("waiter.detail.cancel"));
    await waitFor(() => view.element.querySelector(".wt-toast-info"));
    assert.equal(
      view.element.querySelector(".wt-toast-info").textContent,
      "waiter.order.cancelQueued",
    );
    assert.equal(queueCalls, 1);
    assert.equal(directCalls, 0);
    assert.deepEqual(view.queue.pending, [
      {
        labelKey: "waiter.offline.cancelOrder",
        spec: {
          path: "/orders/draft-1/cancel",
          method: "PATCH",
          body: { reason: "waiter.reasons.draftCancelled" },
        },
      },
    ]);
    assert.equal(view.button("waiter.order.itemQueued").disabled, true);
    assert.equal(
      view.button("waiter.order.itemQueued").querySelector("small").textContent,
      "waiter.order.cancelQueued",
    );
    pending = copy(view.queue.pending);
  } finally {
    await view.cleanup();
    onlineManager.setOnline(true);
  }
  const reloaded = await detail({ ...options, pending });
  try {
    await waitFor(() => reloaded.button("waiter.order.itemQueued"));
    assert.equal(reloaded.button("waiter.order.itemQueued").disabled, true);
    assert.equal(queueCalls, 1);
    assert.equal(directCalls, 0);
  } finally {
    await reloaded.cleanup();
  }
});

/* --------------------------- uma acao Agora --------------------------- */

test("a acao Agora e uma so, fica desabilitada sem permissao, e as de excecao moram num disclosure fechado", async () => {
  const { bill, session } = paidSession();
  const view = await detail({
    tables: [occupiedTable(session)],
    session,
    bill,
    permissions: [],
  });
  try {
    await waitFor(() =>
      view.element.querySelector(".wt-now-action .wt-primary-cta"),
    );
    assert.equal(
      view.element.querySelectorAll(".wt-now-action .wt-primary-cta").length,
      1,
    );
    assert.equal(
      view.element.querySelector(".wt-now-action .wt-primary-cta").disabled,
      true,
    );
    const secondary = view.element.querySelector(
      "details.wt-secondary-actions",
    );
    assert.ok(secondary, "as acoes de excecao existem");
    assert.equal(secondary.open, false, "e nascem recolhidas");
  } finally {
    await view.cleanup();
  }
});

test("finalizar entrega o status final ao servidor: fecha a sessao e nao forca DIRTY", async () => {
  const { bill, session } = paidSession();
  const view = await detail({
    tables: [occupiedTable(session)],
    session,
    bill,
    permissions: ["table.session.close"],
  });
  try {
    await waitFor(() =>
      view.element.querySelector(".wt-now-action .wt-primary-cta"),
    );
    await click(view.element.querySelector(".wt-now-action .wt-primary-cta"));
    await waitFor(() => view.navigations.includes("/tables"));
    assert.ok(view.names().includes("closeTableSession"));
    assert.equal(view.names().includes("updateTableStatus"), false);
    assert.ok(view.toast() == null);
  } finally {
    await view.cleanup();
  }
});

test("conta zerada com rascunho aberto nao oferece finalizar; sem rascunho, oferece", async () => {
  const zeroBill = {
    id: "bill-0",
    items: [],
    status: "OPEN",
    totalCents: 0,
    paidCents: 0,
    subtotalCents: 0,
    payments: [],
    splits: [],
    updatedAt: OPENED_AT,
  };
  const withOrders = (orders) => ({
    id: "session-1",
    tableId: "table-1",
    status: "OPEN",
    partySize: 2,
    openedAt: OPENED_AT,
    waiterId: "waiter",
    events: [],
    bill: zeroBill,
    orders,
  });
  const finishButton = (view) => view.button("waiter.detail.finishTable");
  const draft = withOrders([
    {
      id: "order-draft",
      status: "DRAFT",
      createdAt: OPENED_AT,
      items: [{ id: "i-1", status: "DRAFT", quantity: 1 }],
      kitchenTickets: [],
    },
  ]);
  const withDraft = await detail({
    tables: [occupiedTable(draft)],
    session: draft,
    bill: zeroBill,
    permissions: ["table.session.close"],
  });
  try {
    await waitFor(() =>
      withDraft.element.querySelector("details.wt-secondary-actions"),
    );
    assert.ok(
      finishButton(withDraft) == null,
      "o rascunho precisa ser resolvido antes",
    );
  } finally {
    await withDraft.cleanup();
  }
  const clean = withOrders([]);
  const withoutDraft = await detail({
    tables: [occupiedTable(clean)],
    session: clean,
    bill: zeroBill,
    permissions: ["table.session.close"],
  });
  try {
    await waitFor(() =>
      withoutDraft.element.querySelector("details.wt-secondary-actions"),
    );
    assert.ok(
      finishButton(withoutDraft),
      "sem rascunho e sem valor, finalizar existe",
    );
  } finally {
    await withoutDraft.cleanup();
  }
});

test("conta PAID permite acompanhar o caixa, sem fechar conta nem sessão pelo modo garçom", async () => {
  const { bill, session } = paidSession();
  bill.status = "PAID";
  session.bill = bill;
  const view = await detail({
    tables: [occupiedTable(session)],
    session,
    bill,
    permissions: ["table.session.close", "bill.close", "bill.payment.register"],
  });
  try {
    await waitFor(() =>
      view.element.querySelector(".wt-now-action .wt-primary-cta"),
    );
    const primary = view.element.querySelector(
      ".wt-now-action .wt-primary-cta",
    );
    assert.equal(
      primary.textContent.trim(),
      "waiter.checkout.handoff.viewBill",
    );
    await click(primary);
    assert.deepEqual(view.navigations, ["/tables/table-1/checkout"]);
    assert.equal(
      view.names().some((name) => /close|register.*Payment/.test(name)),
      false,
    );
  } finally {
    await view.cleanup();
  }
});

for (const projection of ["bill", "order"]) {
  test(`consumo gratuito projetado em ${projection} exige conferência do caixa antes de liberar mesa`, async () => {
    const { bill, session } = paidSession();
    Object.assign(bill, {
      status: "OPEN",
      totalCents: 0,
      paidCents: 0,
      items: projection === "bill" ? [{ id: "free", totalCents: 0 }] : [],
    });
    session.orders =
      projection === "order"
        ? [
            {
              id: "free-order",
              status: "DELIVERED",
              items: [
                {
                  id: "free",
                  status: "DELIVERED",
                  quantity: 1,
                  nameSnapshot: "Cortesia",
                },
              ],
            },
          ]
        : [];
    session.bill = bill;
    const view = await detail({
      tables: [occupiedTable(session)],
      session,
      bill,
      permissions: ["table.session.close", "bill.request_payment"],
    });
    try {
      await waitFor(() =>
        view.element.querySelector("details.wt-secondary-actions"),
      );
      assert.equal(view.button("waiter.detail.finishTable"), null);
      assert.equal(view.button("waiter.detail.cancelService"), null);
      const review = view.button("waiter.checkout.handoff.reviewBill");
      assert.ok(review);
      await click(review);
      assert.deepEqual(view.navigations, ["/tables/table-1/checkout"]);
      assert.equal(
        view.names().some((name) => /close|register.*Payment/.test(name)),
        false,
      );
    } finally {
      await view.cleanup();
    }
  });
}

test("liberação de mesa vazia relê o consumo gratuito recém-adicionado e preserva a sessão", async () => {
  const { bill, session } = paidSession();
  Object.assign(bill, {
    status: "OPEN",
    totalCents: 0,
    paidCents: 0,
    items: [],
  });
  session.orders = [];
  session.bill = bill;
  const view = await detail({
    tables: [occupiedTable(session)],
    session,
    bill,
    permissions: ["table.session.close"],
  });
  try {
    await waitFor(() => view.button("waiter.detail.finishTable"));
    view.server.bill.items = [{ id: "free", totalCents: 0 }];
    await click(view.button("waiter.detail.finishTable"));
    await waitFor(() => view.toast());
    assert.match(view.toast(), /waiter.checkout.handoff.cashierCompletion/);
    assert.equal(view.names().includes("closeTableSession"), false);
    assert.equal(view.names().includes("closeBill"), false);
    assert.deepEqual(view.navigations, []);
  } finally {
    await view.cleanup();
  }
});
