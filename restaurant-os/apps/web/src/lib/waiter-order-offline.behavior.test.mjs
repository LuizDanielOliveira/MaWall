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
 * O PEDIDO SEM REDE NA TELA DO GARCOM — montado (auditoria de testes, item
 * 12, fase 2, continuacao).
 *
 * `waiter-offline-contract.test.mjs` procurava no texto do `WaiterOrder` o
 * `isNetworkError(err) ... startDraftOnline`, o `projected[itemId] =
 * body.quantity`, o `setNotice(result.queued ? ... addQueued ...)`, o filtro
 * das linhas otimistas e a ausencia de `<button` na linha enfileirada. Aqui o
 * `WaiterOrder` real roda sobre uma fila dublada (o kernel tem prova propria):
 * rascunho novo sem rede explica por que nao ha alvo e nao finge enfileirar;
 * item lancado sem rede aparece no carrinho como enfileirado, sem botao sobre
 * um id que o servidor nao tem, e o toque diz que entrou na fila; e, depois
 * de um reload, a quantidade que estava na fila e a que aparece.
 */
const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  onlineManager,
  useQuery,
} = require("@tanstack/react-query");
const h = React.createElement;
const copy = (value) => structuredClone(value);
const translate = (key, values) =>
  values && Object.keys(values).length > 0
    ? `${key}${JSON.stringify(values)}`
    : key;

class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

const products = [
  {
    id: "a",
    name: "Product a",
    priceCents: 800,
    sortOrder: 0,
    isAvailable: true,
    isActive: true,
    modifierGroups: [],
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

let server;
function freshServer({
  orders,
  pending = [],
  queueAdds = false,
  queueWrites = false,
  createOrderFails = false,
  modifierLookupFails = false,
  staleReads = false,
}) {
  const session = {
    id: "session-1",
    status: "OPEN",
    tableId: "table-1",
    orders,
  };
  return {
    session,
    table: {
      id: "table-1",
      code: "01",
      name: "Mesa 01",
      status: "OCCUPIED",
      currentSessionId: session.id,
      sessions: [session],
    },
    offline: { pending: copy(pending), flushing: false },
    queueAdds,
    queueWrites,
    createOrderFails,
    modifierLookupFails,
    modifierLookups: 0,
    // A rede cai logo depois de criar o rascunho: as releituras seguintes
    // ainda nao trazem o pedido novo.
    staleReads,
    requests: [],
  };
}

const { WaiterOrder } = loadComponent("waiter/routes/WaiterOrder.tsx", {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "react-router-dom": {
    useNavigate: () => () => {},
    useParams: () => ({ tableId: "table-1" }),
  },
  "../../auth/use-auth": {
    useAuth: () => ({
      token: "fixture",
      user: {
        id: "waiter",
        permissions: [
          "order.create",
          "order.item.add",
          "order.item.cancel",
          "order.send_to_kitchen",
        ],
      },
    }),
  },
  "../../ui/formatters": { getActiveFormatting: () => ({ locale: "pt-BR" }) },
  "../../lib/haptics": { haptic() {} },
  "../waiter-demo-data": { useWaiterDemo: () => ({ demoMode: false }) },
  "../components/ModifierSheet": { ModifierSheet: () => null },
  "../waiter-data": {
    money: (value) => `R$ ${(value / 100).toFixed(2)}`,
    openSessionOf: (table) => table.sessions?.[0] ?? null,
    useWaiterTables: () =>
      useQuery({
        queryKey: ["tables"],
        queryFn: async () => [copy(server.table)],
      }),
    useSessionDetail: (id) =>
      useQuery({
        queryKey: ["table-session-detail", id],
        enabled: Boolean(id),
        queryFn: async () => copy(server.session),
      }),
  },
  "../../lib/api": {
    ApiError,
    api: {
      categories: async () => [],
      products: async () => copy(products),
      productModifierGroups: async () => {
        server.modifierLookups += 1;
        if (server.modifierLookupFails) throw new TypeError("Failed to fetch");
        return [];
      },
      createOrder: async () => {
        if (server.createOrderFails) throw new TypeError("Failed to fetch");
        const order = {
          id: "order-9",
          status: "DRAFT",
          items: [],
          kitchenTickets: [],
          tableSessionId: "session-1",
        };
        if (!server.staleReads) server.session.orders.push(order);
        return copy(order);
      },
    },
  },
  "../offline-queue": {
    OFFLINE_QUEUE_NETWORK_MODE: "always",
    offlineQueueScopeFor: () => "fixture",
    useOfflineQueue: () => server.offline,
    offlineQueueSnapshot: () => server.offline,
    isNetworkError: (error) => error instanceof TypeError,
    executeOfflineMutation: async (_token, _scope, labelKey, spec, options) => {
      server.requests.push(copy(spec));
      if (
        server.queueWrites ||
        (spec.method === "POST" && server.queueAdds)
      ) {
        const entry = {
          id: `queued-${server.offline.pending.length + 1}`,
          labelKey,
          idempotencyKey: `key-${server.offline.pending.length + 1}`,
          createdAt: "2026-10-11T12:00:00.000Z",
          attempts: 0,
          summary: options?.summary,
          spec: copy(spec),
        };
        server.offline.pending = [...server.offline.pending, entry];
        return { queued: true, entry };
      }
      throw new Error("unexpected online write in this fixture");
    },
  },
});

async function open(state) {
  server = freshServer(state);
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(WaiterOrder, {}, (child) =>
    h(QueryClientProvider, { client }, child),
  );
  return {
    view,
    q: (selector) => view.element.querySelector(selector),
    product: (id) =>
      [...view.element.querySelectorAll(".wt-product")].find((node) =>
        node.textContent.includes(`Product ${id}`),
      ) ?? null,
    async close() {
      await view.unmount();
      client.clear();
    },
  };
}

const draft = (items = []) => ({
  id: "order-1",
  status: "DRAFT",
  items,
  kitchenTickets: [],
  tableSessionId: "session-1",
});

test("rascunho novo sem rede: diz que precisa de conexao e nao finge enfileirar", async () => {
  const env = await open({ orders: [], createOrderFails: true });
  try {
    await waitFor(
      () => env.product("b") && !env.product("b").disabled,
      "o cardapio liberou",
    );
    await click(env.product("b"));
    await waitFor(() => env.q(".wt-toast-error"), "a falha e dita");
    assert.equal(
      env.q(".wt-toast-error").textContent,
      "waiter.order.errors.startDraftOnline",
    );
    assert.deepEqual(
      server.requests,
      [],
      "nenhuma escrita sem alvo reconciliavel",
    );
    assert.deepEqual(server.offline.pending, []);
  } finally {
    await env.close();
  }
});

test("item lancado sem rede aparece no carrinho como enfileirado, sem botao, e o toque diz isso", async () => {
  const env = await open({ orders: [draft()], queueAdds: true });
  try {
    await waitFor(
      () => env.product("b") && !env.product("b").disabled,
      "o cardapio liberou",
    );
    await click(env.product("b"));
    await waitFor(
      () => env.q(".wt-toast-info"),
      "o toque nomeia o enfileiramento",
    );
    assert.equal(env.q(".wt-toast-info").textContent, "waiter.order.addQueued");
    await waitFor(
      () => env.q(".wt-cart-item.is-queued"),
      "a linha otimista vem da fila",
    );
    const row = env.q(".wt-cart-item.is-queued");
    assert.match(row.textContent, /1x Product b/);
    assert.match(row.textContent, /waiter\.order\.itemQueued/);
    assert.equal(
      row.querySelectorAll("button").length,
      0,
      "nada de PATCH sobre id que o servidor nao tem",
    );
    assert.equal(
      server.offline.pending[0].summary,
      'waiter.offline.summary.addItem{"product":"Product b","table":"Mesa 01"}',
    );
  } finally {
    await env.close();
  }
});

test("reload: a quantidade que estava na fila e a que o carrinho mostra", async () => {
  const item = {
    id: "item-1",
    product: products[0],
    quantity: 1,
    unitPriceCents: 800,
    totalCents: 800,
    status: "DRAFT",
    modifiers: [],
  };
  const env = await open({
    orders: [draft([item])],
    pending: [
      {
        id: "queued-qty",
        labelKey: "waiter.offline.updateItem",
        idempotencyKey: "key-qty",
        createdAt: "2026-10-11T12:00:00.000Z",
        attempts: 0,
        spec: {
          path: "/orders/order-1/items/item-1",
          method: "PATCH",
          body: { quantity: 3 },
        },
      },
    ],
  });
  try {
    await waitFor(() => env.q(".wt-cart-item strong"));
    assert.equal(
      env.q(".wt-cart-item:not(.is-queued) strong").textContent,
      "3x Product a",
    );
  } finally {
    await env.close();
  }
});

test("rascunho criado aqui e logo sem rede: o item enfileirado ainda tem painel e sinal", async () => {
  const env = await open({ orders: [], queueAdds: true, staleReads: true });
  try {
    await waitFor(
      () => env.product("b") && !env.product("b").disabled,
      "o cardapio liberou",
    );
    await click(env.product("b"));
    await waitFor(
      () => env.q(".wt-cart-item.is-queued"),
      "o rascunho recem-criado continua sendo alvo",
    );
    assert.equal(server.offline.pending[0].spec.path, "/orders/order-9/items");
    assert.match(env.q(".wt-cart-item.is-queued").textContent, /1x Product b/);
  } finally {
    await env.close();
  }
});

/*
 * APARELHO QUE SE DECLARA SEM REDE (`navigator.onLine === false`).
 *
 * O React Query pausa toda mutacao com `networkMode: "online"` (o padrao)
 * quando o aparelho diz estar offline: a `mutationFn` nem roda, o kernel nunca
 * ve a falha e nada vai para o localStorage. Na tela, "Enviando..." parado; ao
 * fechar o app, o envio sumia e a comanda nunca chegava a cozinha. A fila
 * precisa receber a escrita NA HORA.
 */
test("aparelho offline: o envio entra na fila na hora, em vez de ficar pausado em memoria", async () => {
  const item = {
    id: "item-1",
    product: products[0],
    quantity: 1,
    unitPriceCents: 800,
    totalCents: 800,
    status: "DRAFT",
    modifiers: [],
  };
  const env = await open({ orders: [draft([item])], queueWrites: true });
  onlineManager.setOnline(false);
  try {
    const sendButton = () =>
      [...env.view.element.querySelectorAll("button.wt-btn-primary")].find(
        (node) => node.textContent === "waiter.order.send",
      ) ?? null;
    await waitFor(
      () => sendButton() && !sendButton().disabled,
      "o envio liberou",
    );
    await click(sendButton());
    await waitFor(
      () => server.requests.length > 0,
      "a escrita chegou ao kernel da fila",
    );
    assert.equal(server.requests[0].path, "/orders/order-1/send");
    assert.equal(server.offline.pending.length, 1);
  } finally {
    onlineManager.setOnline(true);
    await env.close();
  }
});

test("aparelho offline: o item lancado entra na fila na hora", async () => {
  const env = await open({ orders: [draft()], queueAdds: true });
  onlineManager.setOnline(false);
  try {
    await waitFor(
      () => env.product("b") && !env.product("b").disabled,
      "o cardapio liberou",
    );
    await click(env.product("b"));
    await waitFor(
      () => env.q(".wt-cart-item.is-queued"),
      "o item aparece como enfileirado",
    );
    assert.equal(server.requests[0].path, "/orders/order-1/items");
  } finally {
    onlineManager.setOnline(true);
    await env.close();
  }
});

test("opcoes sem cache e sem rede: recusa o produto e libera o restante do rascunho", async () => {
  const originalGroups = products[1].modifierGroups;
  products[1].modifierGroups = [
    { modifierGroup: { id: "required-group", isRequired: true } },
  ];
  const item = {
    id: "item-1",
    product: products[0],
    quantity: 1,
    unitPriceCents: 800,
    totalCents: 800,
    status: "DRAFT",
    modifiers: [],
  };
  const env = await open({
    orders: [draft([item])],
    queueWrites: true,
    modifierLookupFails: true,
  });
  try {
    await waitFor(() => env.product("b") && !env.product("b").disabled);
    onlineManager.setOnline(false);
    await click(env.product("b"));
    await waitFor(
      () => env.q(".wt-toast-error"),
      "a leitura sem rede falha em vez de pausar a tela",
    );
    assert.equal(
      env.q(".wt-toast-error").textContent,
      "waiter.order.errors.modifiers",
    );
    assert.equal(server.modifierLookups, 1);
    assert.deepEqual(server.requests, [], "nao adiciona sem validar as opcoes");
    assert.deepEqual(server.offline.pending, []);
    assert.equal(env.product("a").disabled, false);

    const sendButton = [...env.view.element.querySelectorAll("button")].find(
      (node) => node.textContent === "waiter.order.send",
    );
    assert.ok(sendButton);
    assert.equal(sendButton.disabled, false);
    await click(sendButton);
    await waitFor(() => server.offline.pending.length === 1);
    assert.equal(server.requests[0].path, "/orders/order-1/send");
  } finally {
    products[1].modifierGroups = originalGroups;
    await env.close();
    onlineManager.setOnline(true);
  }
});
