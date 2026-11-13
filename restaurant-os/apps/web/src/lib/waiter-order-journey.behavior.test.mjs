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

/*
 * A TELA DE PEDIDO NAO TEM BECO — montada (auditoria de testes, item 12, fase
 * 2, continuacao).
 *
 * `waiter-journey-dead-end-contract.test.mjs` procurava no texto do
 * `WaiterOrder` a condicao da barra de envio, a ordem dos guards de
 * carregamento, a precedencia do motivo do cardapio cinza e o `error=` da
 * folha de complementos. Aqui o `WaiterOrder` real roda com react-query real e
 * o `ModifierSheet` real: a rodada seguinte reabre o envio; o recibo em fila
 * nao some antes da reconciliacao; carregando, falha de leitura e mesa sem
 * sessao sao tres telas diferentes; a falha do "Adicionar" aparece DENTRO da
 * folha e e do produto daquela folha; grupo obrigatorio sem opcao nunca abre
 * folha morta; e o cardapio cinza diz o motivo certo.
 */
const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  useQuery,
} = require("@tanstack/react-query");
const h = React.createElement;
const copy = (value) => structuredClone(value);
const translate = (key, values) =>
  values && Object.keys(values).length > 0
    ? `${key}${JSON.stringify(values)}`
    : key;

class ApiError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const products = [
  // `modifierGroups` ausente: o toque consulta os grupos do produto.
  {
    id: "a",
    name: "Product a",
    priceCents: 800,
    sortOrder: 0,
    isAvailable: true,
    isActive: true,
  },
  {
    id: "b",
    name: "Product b",
    priceCents: 800,
    sortOrder: 1,
    isAvailable: true,
    isActive: true,
    modifierGroups: [],
  },
];

const item = (order, productId) => ({
  id: `item-${order.id}-${productId}-${order.items.length}`,
  product: products.find((product) => product.id === productId),
  quantity: 1,
  unitPriceCents: 800,
  totalCents: 800,
  status: "DRAFT",
  modifiers: [],
});

function group(id, name, { required = false, options = [] } = {}) {
  return {
    id: `link-${id}`,
    sortOrder: 0,
    modifierGroup: {
      id,
      name,
      isActive: true,
      isRequired: required,
      minSelected: required ? 1 : 0,
      maxSelected: 1,
      modifiers: options.map((option) => ({
        id: `${id}-${option.name}`,
        name: option.name,
        isActive: option.active ?? true,
        priceCents: 0,
      })),
    },
  };
}

let server;
function freshServer(overrides = {}) {
  const order = {
    id: "order-1",
    status: "DRAFT",
    items: [],
    kitchenTickets: [],
    tableSessionId: "session-1",
  };
  const session = {
    id: "session-1",
    status: "OPEN",
    tableId: "table-1",
    orders: [order],
  };
  const table = {
    id: "table-1",
    code: "01",
    name: "Mesa 01",
    status: "OCCUPIED",
    currentSessionId: session.id,
    sessions: [session],
  };
  const state = {
    table,
    session,
    permissions: [
      "order.create",
      "order.item.add",
      "order.item.cancel",
      "order.send_to_kitchen",
    ],
    groups: {},
    failAdd: {},
    queueSend: false,
    detailGate: null,
    offline: { pending: [], flushing: false },
    requests: [],
    created: [],
    readTables: async () => [copy(state.table)],
    ...overrides,
  };
  return state;
}

const modalStub = {
  Modal: ({ title, footer, children, className }) =>
    h(
      "div",
      { role: "dialog", "aria-label": title, className },
      h("div", { className: "wt-sheet-body" }, children),
      h("footer", null, footer),
    ),
};

const { WaiterOrder } = loadComponent("waiter/routes/WaiterOrder.tsx", {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "react-router-dom": {
    useNavigate: () => () => {},
    useParams: () => ({ tableId: "table-1" }),
  },
  "../../auth/use-auth": {
    useAuth: () => ({
      token: "fixture",
      user: { id: "waiter", permissions: server.permissions },
    }),
  },
  "../../ui/formatters": { getActiveFormatting: () => ({ locale: "pt-BR" }) },
  "../../lib/haptics": { haptic() {} },
  "../../ui/components": modalStub,
  "../../ui/components/Modal": modalStub,
  "../waiter-demo-data": { useWaiterDemo: () => ({ demoMode: false }) },
  "../waiter-data": {
    money: (value) => `R$ ${(value / 100).toFixed(2)}`,
    openSessionOf: (table) => table.sessions?.[0] ?? null,
    useWaiterTables: () =>
      useQuery({ queryKey: ["tables"], queryFn: () => server.readTables() }),
    useSessionDetail: (id) =>
      useQuery({
        queryKey: ["table-session-detail", id],
        enabled: Boolean(id),
        queryFn: async () => {
          if (server.detailGate) await server.detailGate.promise;
          return copy(server.session);
        },
      }),
  },
  "../../lib/api": {
    ApiError,
    api: {
      categories: async () => [],
      products: async () => copy(products),
      productModifierGroups: async (_token, productId) =>
        copy(server.groups[productId] ?? []),
      createOrder: async () => {
        const next = {
          id: `order-${server.session.orders.length + 1}`,
          status: "DRAFT",
          items: [],
          kitchenTickets: [],
          tableSessionId: server.session.id,
        };
        server.session.orders.push(next);
        server.created.push(next.id);
        return copy(next);
      },
    },
  },
  "../offline-queue": {
    offlineQueueScopeFor: () => "fixture",
    useOfflineQueue: () => server.offline,
    offlineQueueSnapshot: () => server.offline,
    isNetworkError: () => false,
    executeOfflineMutation: async (_token, _scope, _label, spec) => {
      server.requests.push(copy(spec));
      const orderId = spec.path.split("/")[2];
      const order = server.session.orders.find(
        (candidate) => candidate.id === orderId,
      );
      if (spec.method === "POST") {
        const message = server.failAdd[spec.body.productId];
        if (message) throw new ApiError(message, 409);
        order.items.push(item(order, spec.body.productId));
      } else if (spec.path.endsWith("/send")) {
        if (server.queueSend) {
          const entry = {
            id: "queued-send-1",
            labelKey: "waiter.offline.sendOrder",
            idempotencyKey: "send-key-1",
            createdAt: "2026-10-11T12:00:00.000Z",
            attempts: 0,
            spec: copy(spec),
          };
          server.offline.pending = [...server.offline.pending, entry];
          return { queued: true, entry };
        }
        order.status = "IN_PREPARATION";
        order.items.forEach((line) => {
          line.status = "IN_PREPARATION";
        });
      }
      return { queued: false, value: copy(order) };
    },
  },
});

const { ModifierSheet } = loadComponent("waiter/components/ModifierSheet.tsx", {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "../../ui/components": modalStub,
  "../../ui/components/Modal": modalStub,
  "../waiter-data": { money: (value) => `R$ ${(value / 100).toFixed(2)}` },
});

async function open(overrides) {
  server = freshServer(overrides);
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(WaiterOrder, {}, (child) =>
    h(QueryClientProvider, { client }, child),
  );
  let publishedAt = Date.now();
  return {
    view,
    q: (selector) => view.element.querySelector(selector),
    product: (id) =>
      [...view.element.querySelectorAll(".wt-product")].find((node) =>
        node.textContent.includes(`Product ${id}`),
      ) ?? null,
    async publish() {
      publishedAt += 1;
      client.setQueryData(["tables"], [copy(server.table)], {
        updatedAt: publishedAt,
      });
      client.setQueryData(
        ["table-session-detail", server.session.id],
        copy(server.session),
        {
          updatedAt: publishedAt,
        },
      );
      await view.render({});
    },
    async close() {
      await view.unmount();
      client.clear();
    },
  };
}

const sendButton = (env) => env.q(".wt-cartbar .wt-btn");
const sendable = (env) => sendButton(env) && !sendButton(env).disabled;

test("rodada enviada: o recibo sai de cena quando o rascunho seguinte nasce, e a barra de envio volta", async () => {
  const env = await open();
  try {
    await waitFor(() => env.product("b") && !env.product("b").disabled);
    await click(env.product("b"));
    await waitFor(() => sendable(env));
    await click(sendButton(env));
    await waitFor(
      () => env.q(".wt-order-receipt.is-sent"),
      "recibo da primeira rodada",
    );
    assert.ok(env.q(".wt-cartbar") == null, "enviado: nada a enviar");

    await click(env.product("b"));
    await waitFor(
      () => server.created.length === 1 && sendable(env),
      "a segunda rodada tem envio",
    );
    assert.ok(
      env.q(".wt-order-receipt") == null,
      "o recibo da rodada anterior deixou de ser verdade",
    );
    await click(sendButton(env));
    await waitFor(() => server.session.orders[1].status === "IN_PREPARATION");
    assert.deepEqual(
      server.requests.map((request) => request.path),
      [
        "/orders/order-1/items",
        "/orders/order-1/send",
        "/orders/order-2/items",
        "/orders/order-2/send",
      ],
    );
  } finally {
    await env.close();
  }
});

test("recibo em fila convive com a rodada aberta em outro aparelho: so a reconciliacao o apaga", async () => {
  const env = await open({ queueSend: true });
  try {
    await waitFor(() => env.product("b") && !env.product("b").disabled);
    await click(env.product("b"));
    await waitFor(() => sendable(env));
    await click(sendButton(env));
    await waitFor(() => env.q(".wt-order-receipt.is-queued"), "recibo em fila");
    assert.equal(
      env.q(".wt-toast-info")?.textContent,
      "waiter.order.sendQueued",
    );
    assert.ok(env.q(".wt-toast-error") == null, "fila nao e falha");
    assert.ok(env.q(".wt-order-receipt.is-sent") == null, "nem 'enviado'");

    // O replay ja chegou ao servidor, a fila ainda nao baixou a entrada, e um
    // colega abriu a rodada seguinte com um item.
    const [first] = server.session.orders;
    first.status = "IN_PREPARATION";
    first.items.forEach((line) => {
      line.status = "IN_PREPARATION";
    });
    const next = {
      id: "order-2",
      status: "DRAFT",
      items: [],
      kitchenTickets: [],
      tableSessionId: server.session.id,
    };
    next.items.push(item(next, "a"));
    server.session.orders.push(next);
    await env.publish();

    await waitFor(
      () => env.q(".wt-cartbar"),
      "o rascunho novo ganha a sua barra",
    );
    assert.ok(
      env.q(".wt-order-receipt.is-queued"),
      "o recibo em fila so morre na reconciliacao",
    );
  } finally {
    await env.close();
  }
});

test("pedido: carregando diz carregando, falha de leitura tem nova tentativa, e so o servidor autoriza 'abra a mesa'", async () => {
  const gate = deferred();
  const env = await open({ readTables: () => gate.promise });
  try {
    const empty = () => env.q(".wt-empty");
    assert.equal(empty()?.textContent, "waiter.tables.loading");
    assert.equal(empty().getAttribute("role"), "status");

    await act(async () => gate.reject(new Error("offline")));
    await waitFor(
      () => env.q(".wt-empty-error[role=alert]"),
      "falha de leitura e alerta",
    );
    assert.match(empty().textContent, /waiter\.order\.tablesUnavailable/);
    assert.doesNotMatch(env.view.element.textContent, /openFirst/);

    server.readTables = async () => [
      {
        ...copy(server.table),
        status: "AVAILABLE",
        currentSessionId: null,
        sessions: [],
      },
    ];
    const retry = [...empty().querySelectorAll("button")].find(
      (node) => node.textContent === "waiter.shell.retry",
    );
    await click(retry);
    await waitFor(
      () => empty()?.textContent === "waiter.order.openFirst",
      "o servidor respondeu: sem atendimento",
    );
  } finally {
    await env.close();
  }
});

test("a falha do 'Adicionar' nasce dentro da folha e e do produto DESTA folha", async () => {
  const env = await open({
    groups: {
      a: [
        group("ponto", "Ponto", {
          options: [{ name: "mal" }, { name: "bem" }],
        }),
      ],
    },
    failAdd: { b: "Product b esgotou agora" },
  });
  try {
    await waitFor(() => env.product("b") && !env.product("b").disabled);
    await click(env.product("b"));
    await waitFor(
      () => env.q(".wt-product-error"),
      "o erro de b fica no card de b",
    );

    server.failAdd = { a: "Ponto indisponivel agora" };
    await click(env.product("a"));
    await waitFor(() => env.q("[role=dialog]"), "a folha abre");
    const sheet = () => env.q("[role=dialog]");
    assert.ok(
      sheet().querySelector("[role=alert]") == null,
      "a folha nao herda o erro de outro produto",
    );

    const add = [...sheet().querySelectorAll("footer button")].at(-1);
    await click(add);
    await waitFor(
      () => sheet()?.querySelector(".wt-sheet-error[role=alert]"),
      "o erro aparece na folha",
    );
    assert.equal(
      sheet().querySelector(".wt-sheet-error").textContent,
      "Ponto indisponivel agora",
    );
  } finally {
    await env.close();
  }
});

test("produto com grupo obrigatorio sem opcao ativa nao abre folha morta: o aviso nomeia o grupo", async () => {
  const env = await open({
    groups: {
      a: [
        group("molho", "Molho", {
          required: true,
          options: [{ name: "pesto", active: false }],
        }),
      ],
    },
  });
  try {
    await waitFor(() => env.product("a") && !env.product("a").disabled);
    await click(env.product("a"));
    await waitFor(() => env.q(".wt-toast-info"), "o aviso aparece");
    assert.equal(
      env.q(".wt-toast-info").textContent,
      'waiter.order.modifierGroupEmpty{"name":"Molho"}',
    );
    assert.ok(env.q("[role=dialog]") == null, "nenhuma folha sem saida");
    assert.deepEqual(server.requests, []);
    assert.equal(env.product("a").disabled, false, "o card volta a responder");
  } finally {
    await env.close();
  }
});

test("folha ja aberta cujo grupo obrigatorio esvaziou diz qual grupo e nao deixa adicionar", async () => {
  const view = await mount(ModifierSheet, {
    product: products[0],
    groups: [
      group("molho", "Molho", {
        required: true,
        options: [{ name: "pesto", active: false }],
      }),
      {
        ...group("ponto", "Ponto", { options: [{ name: "bem" }] }),
        sortOrder: 1,
      },
    ],
    onClose() {},
    onConfirm() {},
  });
  try {
    const alerts = [
      ...view.element.querySelectorAll(".wt-sheet-error[role=alert]"),
    ];
    assert.deepEqual(
      alerts.map((node) => node.textContent),
      ['waiter.modifierSheet.groupEmpty{"name":"Molho"}'],
    );
    assert.equal(view.element.querySelector("footer button").disabled, true);
  } finally {
    await view.unmount();
  }
});

test("cardapio cinza: carregamento nao ganha faixa, e a fila de cancelamento vence a falta de permissao", async () => {
  const gate = deferred();
  const env = await open({ permissions: ["order.create"], detailGate: gate });
  try {
    await waitFor(() => env.product("a"));
    assert.ok(
      env.q(".wt-blocked-reason") == null,
      "carregando nao e motivo: nada de faixa",
    );
    assert.equal(env.product("a").disabled, true);

    await act(async () => gate.resolve());
    await waitFor(
      () => env.q(".wt-blocked-reason"),
      "carregado, o motivo aparece",
    );
    assert.equal(
      env.q(".wt-blocked-reason").textContent,
      "waiter.order.blocked.noPermission",
    );

    server.offline.pending = [
      {
        id: "queued-cancel-1",
        labelKey: "waiter.offline.cancelOrder",
        idempotencyKey: "cancel-key-1",
        createdAt: "2026-10-11T12:00:00.000Z",
        attempts: 0,
        spec: { path: "/orders/order-1/cancel", method: "PATCH", body: {} },
      },
    ];
    await env.view.render({});
    assert.equal(
      env.q(".wt-blocked-reason").textContent,
      "waiter.order.blocked.cancelQueued",
    );
  } finally {
    await env.close();
  }
});

test("replay que o servidor recusou (o pedido segue rascunho) vira erro, nunca 'enviado'", async () => {
  const env = await open({ queueSend: true });
  try {
    await waitFor(() => env.product("b") && !env.product("b").disabled);
    await click(env.product("b"));
    await waitFor(() => sendable(env));
    await click(sendButton(env));
    await waitFor(() => env.q(".wt-order-receipt.is-queued"), "recibo em fila");

    // A fila drenou (a entrada saiu), mas o servidor nao aplicou o envio.
    server.offline.pending = [];
    await env.publish();
    await waitFor(() => env.q(".wt-toast-error"), "a recusa do replay e dita");
    assert.equal(
      env.q(".wt-toast-error").textContent,
      "waiter.order.errors.sendReplayRejected",
    );
    assert.ok(
      env.q(".wt-order-receipt") == null,
      "o recibo de fila nao vira 'enviado'",
    );
  } finally {
    await env.close();
  }
});
