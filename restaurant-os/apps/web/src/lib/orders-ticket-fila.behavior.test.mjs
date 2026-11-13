import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { assertViewAccepted, inQueueView } from "./test-support/orders-queue-view-fake.mjs";

/*
 * O PEDIDO DO LINK QUE ESPERA ACEITE ENTRA NA FILA (Onda 2, passo 11).
 *
 * Ate aqui o ticket do link (`PublicOrderTicket`) morava numa caixa acima da
 * fila, fora de grupo, numero de aba, ponto de atencao, faixa de origem e
 * busca. Duas camadas de prova:
 *
 *  - a conta pura (`orders-queue-tickets.ts`): onde o ticket entra no grupo,
 *    o que o recorte mostra e quando o numero existe;
 *  - a Central de verdade, com um servidor de mentira para os pedidos e para
 *    a caixa (`api.storefront.inbox`), e a lista, a barra e os atalhos como
 *    sondas que guardam as props.
 *
 * Nenhum `assert.equal` com no do DOM ou elemento React: so ids, numeros e
 * booleanos.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const noop = () => null;

const NOW = Date.now();
const iso = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();
const STATUS_ORDER = ["DRAFT", "SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY", "DELIVERED", "CANCELLED"];

function order(id, status, minutesAgo, extra = {}) {
  return {
    id,
    code: id,
    status,
    origin: "INTERNAL",
    channel: "COUNTER",
    customerName: `Cliente ${id}`,
    createdAt: iso(minutesAgo),
    sentAt: status === "DRAFT" ? null : iso(minutesAgo),
    items: [],
    kitchenTickets: [],
    payments: [],
    totalCents: 1000,
    channelLink: null,
    fulfillmentNote: null,
    delivery: null,
    brand: null,
    ...extra,
  };
}

function ticket(id, minutesAgo, extra = {}) {
  return {
    id,
    status: "PENDING",
    customerName: `Ticket ${id}`,
    customerPhone: "11999990000",
    customerNote: null,
    itemsSnapshot: [{ productId: "p1", name: "Pizza Calabresa", quantity: 2, note: null }],
    subtotalCents: 6000,
    totalCents: 6750,
    createdAt: iso(minutesAgo),
    expiresAt: iso(-60),
    channel: "DELIVERY",
    brandId: null,
    brandName: "Caserita",
    ...extra,
  };
}

const tickets = () => loadComponent("components/orders/orders-queue-tickets.ts");

// ── A conta pura ──────────────────────────────────────────────────────────

test("o ticket de agora entra em 'Precisa de voce' depois do prazo de dinheiro, pela chegada", () => {
  const { withTicketRows, queueTicketsOf } = tickets();
  const ifood = order("ifood", "DRAFT", 2, { origin: "IFOOD" });
  const casa = order("casa", "DRAFT", 10);
  const entries = queueTicketsOf({
    now: [ticket("t5", 5), ticket("t20", 20)],
    scheduled: [ticket("tag", 1, { scheduledFor: new Date(NOW + 3 * 3_600_000).toISOString() })],
    scope: { origin: "ALL", search: "", chip: null },
  });
  const agendado = order("ag", "SENT", 3);
  const groups = withTicketRows(
    [
      { key: "decidir", orders: [ifood, casa], total: 2 },
      { key: "agendados", orders: [agendado], total: 1 },
    ],
    entries,
    {
      hasDeadline: (row) => row.id === "ifood",
      arrivalOf: (row) => Date.parse(row.sentAt ?? row.createdAt),
      scheduledAtOf: (row) => (row.id === "ag" ? NOW + 3_600_000 : null),
    },
  );
  const decidir = groups.find((group) => group.key === "decidir");
  assert.deepEqual(
    decidir.rows.map((row) => row.id),
    ["ifood", "ticket:t20", "casa", "ticket:t5"],
  );
  assert.equal(decidir.total, 4, "o total do grupo nao somou os tickets");
  assert.equal(decidir.orders.length, 2, "o ticket virou pedido no grupo");
  const agendados = groups.find((group) => group.key === "agendados");
  assert.deepEqual(agendados.rows.map((row) => row.id), ["ag", "ticket:tag"]);
  assert.equal(agendados.total, 2);
});

test("o agendado ja promovido para a fila de agora entra pela hora marcada, nao pela criacao", () => {
  const { withTicketRows, queueTicketsOf } = tickets();
  const entries = queueTicketsOf({
    now: [
      ticket("velho", 2 * 24 * 60, { scheduledFor: new Date(NOW + 30 * 60_000).toISOString() }),
      ticket("novo", 5),
    ],
    scheduled: [],
    scope: { origin: "ALL", search: "", chip: null },
  });
  const [decidir] = withTicketRows([], entries, {
    hasDeadline: () => false,
    arrivalOf: () => 0,
    scheduledAtOf: () => null,
  });
  assert.deepEqual(
    decidir.rows.map((row) => row.id),
    ["ticket:novo", "ticket:velho"],
    "o agendado criado ha dois dias foi para o topo pela criacao",
  );
});

test("sem grupo de decisao, o ticket abre um", () => {
  const { withTicketRows, queueTicketsOf } = tickets();
  const groups = withTicketRows(
    [{ key: "producao", orders: [order("p", "SENT", 3)], total: 1 }],
    queueTicketsOf({ now: [ticket("t1", 1)], scheduled: [], scope: { origin: "ALL", search: "", chip: null } }),
    { hasDeadline: () => false, arrivalOf: () => 0, scheduledAtOf: () => null },
  );
  const decidir = groups.find((group) => group.key === "decidir");
  assert.ok(decidir, "o ticket ficou sem grupo");
  assert.deepEqual(decidir.rows.map((row) => row.id), ["ticket:t1"]);
  assert.equal(decidir.total, 1);
});

test("o recorte: origem, atalho, busca e marca", () => {
  const { queueTicketsOf } = tickets();
  const now = [
    ticket("a", 1, { customerName: "Otavio Mendes", brandId: "b1" }),
    ticket("b", 2, { customerPhone: "15988887777", itemsSnapshot: [{ productId: "x", name: "Coca lata", quantity: 1, note: null }] }),
  ];
  const ids = (scope) =>
    queueTicketsOf({ now, scheduled: [], scope: { origin: "ALL", search: "", chip: null, ...scope } }).map((row) => row.id);
  assert.deepEqual(ids({}), ["ticket:a", "ticket:b"]);
  assert.deepEqual(ids({ origin: "PUBLIC_LINK" }), ["ticket:a", "ticket:b"]);
  assert.deepEqual(ids({ origin: "IFOOD" }), [], "a faixa do iFood mostrou ticket");
  assert.deepEqual(ids({ origin: "INTERNAL" }), [], "a faixa da casa mostrou ticket");
  assert.deepEqual(ids({ chip: "accept" }), [], "o atalho (recorte de pedido) mostrou ticket");
  assert.deepEqual(ids({ search: "otavio" }), ["ticket:a"]);
  assert.deepEqual(ids({ search: "98888" }), ["ticket:b"], "a busca nao achou pelo telefone");
  assert.deepEqual(ids({ search: "coca" }), ["ticket:b"], "a busca nao achou pelo item");
  assert.deepEqual(ids({ brandMatches: (brandId) => brandId === "b1" }), ["ticket:a"]);
});

test("o numero dos tickets e exato ou nao existe", () => {
  const { ticketCountOf, withTicketCounts } = tickets();
  const base = { canReview: true, shown: true, authorityKnown: true, received: 3, inScope: 2 };
  assert.equal(ticketCountOf(base), 2);
  assert.equal(ticketCountOf({ ...base, canReview: false }), 0, "sem permissao a fila nao e desta pessoa");
  assert.equal(ticketCountOf({ ...base, shown: false }), 0);
  assert.equal(ticketCountOf({ ...base, authorityKnown: false }), null, "falha virou numero");
  assert.equal(ticketCountOf({ ...base, received: 100 }), null, "fila cheia virou numero");
  assert.deepEqual(
    withTicketCounts({ agora: 4, agendados: 1, concluidos: 9 }, { now: 2, scheduled: 1 }),
    { agora: 6, agendados: 2, concluidos: 9 },
  );
  assert.deepEqual(
    withTicketCounts({ agora: 4, agendados: 1, concluidos: 9 }, { now: null, scheduled: 0 }),
    { agora: null, agendados: 1, concluidos: 9 },
  );
});

// ── A Central de verdade ──────────────────────────────────────────────────

function server(all, { now = [], scheduled = [], inboxFails = false } = {}) {
  const calls = [];
  const summaryCalls = [];
  const inboxCalls = [];
  const matches = (query) => (row) =>
    (!query.status || row.status === query.status) &&
    (!query.origin || row.origin === query.origin) &&
    (!query.search || row.id.includes(query.search)) &&
    inQueueView(query.view)(row);
  const transport = {
    async orders(_token, query) {
      calls.push(query);
      assertViewAccepted(query);
      const rows = all.filter(matches(query));
      rows.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
      const limit = query.limit ?? 30;
      const page = query.page ?? 1;
      return { data: rows.slice((page - 1) * limit, page * limit), total: rows.length, page, limit };
    },
    async ordersSummary(_token, query) {
      summaryCalls.push(query);
      assertViewAccepted(query);
      const byStatus = {};
      const scoped = all.filter(matches(query));
      for (const row of scoped) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
      // Com `view`, o total e o do recorte (o numero da aba).
      return { total: query.view ? scoped.length : all.length, totalCents: 0, lateCount: 0, byStatus, byOrigin: {} };
    },
    async channelDisputes() {
      return [];
    },
    async channelOrdersAwaitingCursor() {
      return { items: [], summary: { total: 0, oldestCreatedAt: null } };
    },
    async order(_token, id) {
      return all.find((row) => row.id === id) ?? null;
    },
    storefront: {
      async inbox(_token, _status, queue) {
        inboxCalls.push(queue ?? "now");
        if (inboxFails) throw Object.assign(new Error("indisponivel"), { status: 503 });
        return queue === "scheduled" ? scheduled : now;
      },
    },
  };
  const api = new Proxy(transport, {
    get(target, key) {
      return key in target ? target[key] : async () => [];
    },
  });
  return { api, calls, summaryCalls, inboxCalls };
}

async function mountOrders(all, options = {}) {
  const seen = { toolbar: null, list: null, sheet: null, detail: null };
  const { api, calls, inboxCalls } = server(all, options);
  const t = (key, values) => (values ? `${key}:${JSON.stringify(values)}` : key);
  const stubs = {
    "../../lib/api": { api },
    "../../auth/permissions": { usePermissions: () => ({ can: () => true }) },
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../app/use-effective-feature-flags": { useEffectiveFeatureFlags: () => ({}) },
    "../../lib/effective-feature-flags": { channelOrdersQueryPolicy: () => "mount" },
    "../../lib/alert-sound": { playAlertSound() {}, primeAlertSound() {} },
    "../../features/commerce/StoreStatusPill": { StoreStatusPill: noop },
    "../documents/PrintButton": { PrintButton: noop },
    "../documents/PrintFeedWatchBadge": { PrintFeedWatchBadge: noop },
    "../../features/novo-pedido/novo-pedido-door": {
      NovoPedidoModal: noop,
      HeldDraftsPopover: noop,
      prefetchNovoPedido() {},
      useDraftOwner: () => ({ tenantId: "t1", branchId: "b1", userId: "u1" }),
      useHeldDrafts: () => ({ count: 0, discarded: null, undo() {} }),
    },
    "../../auth/use-auth": { useAuth: () => ({ user: { id: "u1", tenantId: "t1", branchId: "b1" }, token: "tok" }) },
    "./OrderDetailPanel": {
      OrderDetailPanel: (props) => {
        seen.detail = props;
        seen.sheet = null;
        return null;
      },
    },
    "./StorefrontTicketSheet": {
      StorefrontTicketSheet: (props) => {
        seen.sheet = props;
        return null;
      },
    },
    "./OrdersDisclosure": { OrdersDisclosure: noop },
    "./OrdersMetrics": { OrdersMetrics: noop },
    "./OrdersList": {
      OrdersList: (props) => {
        seen.list = props;
        return null;
      },
    },
    "./OrdersToolbar": {
      OrdersToolbar: (props) => {
        seen.toolbar = props;
        return null;
      },
    },
    "./use-origin-summaries": {
      useOriginSummaries: (_token, _range, summary) => ({ ifoodSummary: summary, linkSummary: summary, houseSummary: summary }),
    },
    "../remote-data/RemoteDataBoundary": { RemoteDataBoundary: ({ children }) => children },
    "../remote-data/use-online-status": { useOnlineStatus: () => true },
  };
  for (const [id, path] of Object.entries({
    "./orders-origin-counts": "components/orders/orders-origin-counts.ts",
    "./orders-summary-scope": "components/orders/orders-summary-scope.ts",
    "./use-orders-row-flip": "components/orders/use-orders-row-flip.ts",
    "../../lib/channel-auto-print": "lib/channel-auto-print.js",
    "../../lib/remote-data-state": "lib/remote-data-state.ts",
  })) stubs[id] = loadComponent(path);
  stubs["./orders.utils"] = loadComponent("components/orders/orders.utils.ts", {
    "../../ui/formatters": { getActiveFormatting: () => ({ timeZone: "America/Sao_Paulo" }) },
  });
  const { OrdersCenter } = loadComponent("components/orders/OrdersCenter.tsx", stubs);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: Infinity } } });
  const properties = {
    token: "tok",
    tables: [],
    canView: true,
    canCreate: false,
    canCancel: false,
    canReview: true,
    canSignalReady: false,
    canConfirmDelivery: false,
    canDispatch: false,
    realtimeActive: true,
    storefrontInbox: options.noPermission ? null : { canReview: true, storeSlug: null },
    onOpenTable() {},
    onGoToKitchen() {},
    onGoToBar() {},
    onGoToBilling() {},
    onRefreshOperation: async () => {},
  };
  const view = await mount(OrdersCenter, properties, (child) => React.createElement(QueryClientProvider, { client }, child));
  const settle = async () => {
    for (let index = 0; index < 6; index += 1) await flush();
  };
  await waitFor(() => seen.list && seen.list.loading === false && seen.toolbar, "a Central nao carregou");
  await settle();
  const rowsOf = (key) => {
    const group = (seen.list?.groups ?? []).find((item) => item.key === key);
    return group ? (group.rows ?? group.orders.map((row) => ({ kind: "order", id: row.id }))) : [];
  };
  const ticketIds = () =>
    (seen.list?.groups ?? []).flatMap((group) =>
      (group.rows ?? []).filter((row) => row.kind === "ticket").map((row) => row.id),
    );
  const counts = () => Object.fromEntries(seen.toolbar.tabs.items.map((item) => [item.key, item.count]));
  return {
    view,
    seen,
    calls,
    inboxCalls,
    settle,
    rowsOf,
    ticketIds,
    counts,
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

test("Central: os tickets de agora em 'Precisa de voce', o agendado em Agendados, e os numeros somam", async () => {
  const h = await mountOrders([order("cozinha", "IN_PREPARATION", 4)], {
    now: [ticket("t1", 3), ticket("t2", 8)],
    scheduled: [ticket("t3", 1, { scheduledFor: new Date(NOW + 7_200_000).toISOString() })],
  });
  try {
    await waitFor(() => h.ticketIds().length === 2, "os tickets de agora nao entraram na fila");
    assert.deepEqual(
      h.rowsOf("decidir").map((row) => row.id),
      ["ticket:t2", "ticket:t1"],
      "o ticket mais antigo nao abre o grupo",
    );
    assert.deepEqual(h.rowsOf("producao").map((row) => row.id), ["cozinha"]);
    assert.equal(h.counts().agora, 3, "a aba Agora nao somou os tickets");
    assert.equal(h.counts().agendados, 1, "a aba Agendados nao somou o agendado");
    assert.ok(h.seen.toolbar.tabs.attention.count > 0, "o ticket nao acendeu o ponto de Agora");
    await act(async () => h.seen.toolbar.tabs.onSelect("agendados"));
    await h.settle();
    assert.deepEqual(h.rowsOf("agendados").map((row) => row.id), ["ticket:t3"]);
  } finally {
    await h.cleanup();
  }
});

test("Central: a faixa do iFood esconde o ticket; a busca pelo nome o acha", async () => {
  const h = await mountOrders([order("cozinha", "IN_PREPARATION", 4)], {
    now: [ticket("t1", 3, { customerName: "Otavio Mendes" }), ticket("t2", 8)],
  });
  try {
    await waitFor(() => h.ticketIds().length === 2, "os tickets nao entraram");
    await act(async () => h.seen.toolbar.onChange({ origin: "IFOOD" }));
    await h.settle();
    assert.deepEqual(h.ticketIds(), [], "a faixa do iFood mostrou ticket");
    assert.notEqual(h.counts().agora, 3, "o numero de Agora contou ticket escondido");
    await act(async () => h.seen.toolbar.onChange({ origin: "ALL", search: "otavio" }));
    await waitFor(() => h.ticketIds().length === 1, "a busca nao achou o ticket pelo nome");
    assert.deepEqual(h.ticketIds(), ["ticket:t1"]);
  } finally {
    await h.cleanup();
  }
});

test("Central: sem permissao de revisar, nenhum ticket e nenhuma consulta", async () => {
  const h = await mountOrders([order("cozinha", "IN_PREPARATION", 4)], {
    now: [ticket("t1", 3)],
    noPermission: true,
  });
  try {
    await h.settle();
    assert.deepEqual(h.inboxCalls, [], "a caixa foi consultada sem permissao");
    assert.ok(!h.view.element.querySelector(".orders-brand-strip"), "faixa de falha sem permissao");
    assert.deepEqual(h.ticketIds(), []);
    assert.equal(h.counts().agora, 1, "sem permissao o numero deixou de ser exato");
    assert.equal(h.seen.toolbar.tabs.attention.count, 0);
  } finally {
    await h.cleanup();
  }
});

test("Central: a caixa caida nao vira 'nenhum pedido' -- a aba Agora fica sem numero", async () => {
  const h = await mountOrders([order("cozinha", "IN_PREPARATION", 4)], { inboxFails: true });
  try {
    await waitFor(() => h.inboxCalls.length > 0, "a caixa nao foi consultada");
    await h.settle();
    assert.deepEqual(h.ticketIds(), []);
    assert.equal(h.counts().agora, null, "a falha da caixa virou numero exato");
    // A falha e DITA na fila (a caixa saiu da tela): faixa de alerta com o
    // caminho de volta, que pede as duas filas de novo.
    const faixa = h.view.element.querySelector('.orders-brand-strip.is-urgent[role="alert"]');
    assert.ok(faixa, "a falha dos pedidos do link ficou muda");
    assert.ok(faixa.textContent.startsWith("orders.storefrontInbox.loadFailed"), faixa.textContent);
    const antes = h.inboxCalls.length;
    await act(async () => faixa.querySelector("button").click());
    await h.settle();
    assert.ok(h.inboxCalls.length >= antes + 2, "o retry nao pediu as duas filas de novo");
  } finally {
    await h.cleanup();
  }
});

// ── A linha do ticket, montada ────────────────────────────────────────────

test("a linha do ticket: sem codigo, o nome abre, 'ha N min' na marca, e o toque abre o TICKET", async () => {
  const echo = (key, values) => (values ? `${key}:${JSON.stringify(values)}` : key);
  const formatters = {
    getActiveFormatting: () => ({ timeZone: "America/Sao_Paulo" }),
    formatElapsed: (minutes) => `${minutes}min`,
    formatCurrency: (cents) => `R$ ${(cents / 100).toFixed(2)}`,
    formatDate: (value) => String(value),
    formatTime: (value) => String(value),
  };
  const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", {
    "react-i18next": { useTranslation: () => ({ t: echo }) },
    "../../ui/formatters": formatters,
    "./OrderCard": { OrderCard: noop },
    "./use-orders-row-flip": loadComponent("components/orders/use-orders-row-flip.ts"),
  });
  const { queueTicketsOf, withTicketRows } = tickets();
  const entries = queueTicketsOf({
    now: [ticket("t1", 3)],
    scheduled: [ticket("t2", 1, { scheduledFor: new Date(NOW + 7_200_000).toISOString() })],
    scope: { origin: "ALL", search: "", chip: null },
  });
  const groups = withTicketRows([], entries, {
    hasDeadline: () => false,
    arrivalOf: () => 0,
    scheduledAtOf: () => null,
  });
  const opened = [];
  const ordersOpened = [];
  const props = {
    groups,
    selectedOrderId: null,
    selectedTicketId: null,
    now: NOW,
    loading: false,
    doneExpanded: false,
    onSelect: (id) => ordersOpened.push(id),
    onSelectTicket: (id) => opened.push(id),
  };
  const view = await mount(OrdersList, props);
  try {
    const row = view.element.querySelector('.order-row[data-flip-id="ticket:t1"]');
    assert.ok(row, "a linha do ticket nao foi desenhada");
    assert.ok(row.tagName === "BUTTON", "a linha do ticket nao e um botao");
    assert.ok(!row.querySelector(".order-row-code"), "o ticket ganhou um codigo inventado");
    assert.equal(row.querySelector(".order-row-name")?.textContent, "Ticket t1");
    const clock = row.querySelector('.order-row-right > .order-row-clock[data-tone="brand"]');
    assert.ok(clock, "a espera do cliente nao saiu na cor da marca");
    assert.equal(clock.textContent, 'orders.row.since:{"count":3}');
    assert.equal(row.querySelector(".order-row-meta")?.textContent, 'orders.common.items:{"count":2}');
    assert.equal(row.querySelector(".order-row-total")?.textContent, "R$ 67.50");
    assert.equal(row.getAttribute("data-state"), "new");
    const scheduled = view.element.querySelector('.order-row[data-flip-id="ticket:t2"]');
    assert.ok(scheduled, "o agendado nao foi desenhado");
    assert.ok(
      (scheduled.querySelector(".order-next-chip")?.textContent ?? "").startsWith("orders.channelSchedule.queueChip"),
      "o agendado nao diz a hora combinada",
    );
    // Com `promotesAt` do servidor (D5), o agendado diz quando entra na fila
    // de agora ("abre as 20:55"), no lugar da hora combinada; sem ele, a hora
    // combinada (acima).
    // O "hoje" desta prova e o meio-dia do relogio da linha (`now`), nao a
    // hora em que o teste roda: com o relogio de verdade, das 22:40 a
    // meia-noite "daqui a 80 min" ja e amanha, a linha (certa) dizia o dia e
    // a prova caia. Tres dias ATRAS, para a prova cair se a linha voltar a
    // olhar o relogio de verdade em vez do `now` que recebe.
    const meioDia = new Date(NOW - 3 * 86_400_000).setHours(12, 0, 0, 0);
    const promotesAt = new Date(meioDia + 80 * 60_000).toISOString();
    const comPromocao = withTicketRows([], queueTicketsOf({
      now: [],
      scheduled: [ticket("t5", 1, { scheduledFor: new Date(meioDia + 7_200_000).toISOString(), promotesAt })],
      scope: { origin: "ALL", search: "", chip: null },
    }), { hasDeadline: () => false, arrivalOf: () => 0, scheduledAtOf: () => null });
    await view.render({ ...props, now: meioDia, groups: comPromocao });
    const abre = view.element.querySelector('.order-row[data-flip-id="ticket:t5"] .order-row-right > .order-row-clock');
    assert.ok(abre, "o agendado com promotesAt nao disse quando abre");
    assert.equal(abre.textContent, `orders.queueRow.opensAt:${JSON.stringify({ time: promotesAt })}`);
    assert.ok(
      !view.element.querySelector('.order-row[data-flip-id="ticket:t5"] .order-next-chip'),
      "o agendado com promotesAt repetiu a hora combinada",
    );
    // Em OUTRO dia a linha diz o dia ("abre amanha as 19:50").
    const abreAmanha = new Date(meioDia + 14 * 3_600_000).toISOString();
    const emOutroDia = withTicketRows([], queueTicketsOf({
      now: [],
      scheduled: [
        ticket("t6", 1, { scheduledFor: new Date(meioDia + 15 * 3_600_000).toISOString(), promotesAt: abreAmanha }),
      ],
      scope: { origin: "ALL", search: "", chip: null },
    }), { hasDeadline: () => false, arrivalOf: () => 0, scheduledAtOf: () => null });
    await view.render({ ...props, now: meioDia, groups: emOutroDia });
    const abreNoOutroDia = view.element.querySelector(
      '.order-row[data-flip-id="ticket:t6"] .order-row-right > .order-row-clock',
    );
    assert.ok(abreNoOutroDia, "o agendado de amanha nao disse quando abre");
    assert.equal(
      abreNoOutroDia.textContent,
      `orders.queueRow.opensAtWhen:${JSON.stringify({
        when: `orders.channelSchedule.whenTomorrow:${JSON.stringify({ time: abreAmanha })}`,
      })}`,
    );
    await view.render(props);
    // O agendado ja promovido para a fila de agora: a hora marcada, nunca o
    // "ha N min" contado da criacao.
    // A falha da decisao fica na linha do ticket.
    await view.render({ ...props, ticketFailures: new Map([["t1", "Este pedido ja foi aceito."]]) });
    const comFalha = view.element.querySelector('.order-row[data-flip-id="ticket:t1"] .order-row-landed[data-tone="warn"]');
    assert.ok(comFalha, "a falha do ticket nao apareceu na linha");
    assert.equal(comFalha.textContent, "Este pedido ja foi aceito.");
    await view.render(props);
    const promovidoGroups = withTicketRows([], queueTicketsOf({
      now: [ticket("t9", 2 * 24 * 60, { scheduledFor: new Date(NOW + 30 * 60_000).toISOString() })],
      scheduled: [],
      scope: { origin: "ALL", search: "", chip: null },
    }), { hasDeadline: () => false, arrivalOf: () => 0, scheduledAtOf: () => null });
    await view.render({ ...props, groups: promovidoGroups });
    const promovido = view.element.querySelector('.order-row[data-flip-id="ticket:t9"]');
    assert.ok(promovido, "o agendado promovido nao foi desenhado");
    assert.ok(!promovido.querySelector(".order-row-clock"), "o agendado promovido ganhou o relogio da criacao");
    assert.ok(
      (promovido.querySelector(".order-next-chip")?.textContent ?? "").startsWith("orders.channelSchedule.queueChip"),
      "o agendado promovido perdeu a hora marcada",
    );
    await view.render(props);
    await act(async () => view.element.querySelector('.order-row[data-flip-id="ticket:t1"]').click());
    await flush();
    assert.deepEqual(opened, ["t1"], "o toque nao abriu o ticket");
    assert.deepEqual(ordersOpened, [], "o toque no ticket abriu um PEDIDO");
    await view.render({ ...props, selectedTicketId: "t1" });
    const selected = view.element.querySelector('.order-row[data-flip-id="ticket:t1"]');
    assert.equal(selected?.getAttribute("data-selected"), "true");
  } finally {
    await view.unmount();
  }
});

test("Central: o ticket aberto ganha a coluna propria; aceito, a coluna abre o pedido novo com o aviso da praca", async () => {
  const h = await mountOrders([order("cozinha", "IN_PREPARATION", 4)], { now: [ticket("t1", 3)] });
  try {
    await waitFor(() => h.ticketIds().length === 1, "o ticket nao entrou");
    assert.equal(h.seen.sheet, null, "a coluna do ticket abriu sem toque");
    await act(async () => h.seen.list.onSelectTicket("t1"));
    await waitFor(() => h.seen.sheet !== null, "o toque no ticket nao abriu a coluna dele");
    assert.equal(h.seen.sheet.ticket.id, "t1");
    assert.equal(h.seen.sheet.scheduled, false);
    assert.equal(h.seen.sheet.canReview, true);
    assert.equal(h.seen.list.selectedTicketId, "t1");
    assert.equal(h.seen.list.selectedOrderId, null, "o ticket entrou como pedido na selecao");
    await act(async () =>
      h.seen.sheet.onAccepted({
        result: { ticketId: "t1", orderId: "cozinha", stationNotice: "Comanda saiu no Bar" },
        ticket: h.seen.sheet.ticket,
      }),
    );
    await waitFor(() => h.seen.list.selectedOrderId === "cozinha", "o aceite nao abriu o pedido novo");
    assert.equal(h.seen.list.selectedTicketId, null);
    assert.equal(h.seen.list.landing?.orderId, "cozinha");
    assert.equal(h.seen.list.landing?.text, "Comanda saiu no Bar", "o aviso da praca nao ficou no pedido");
    await waitFor(() => h.seen.sheet === null, "a coluna do ticket ficou depois do aceite");
  } finally {
    await h.cleanup();
  }
});

test("Central: a resposta do aceite que chega depois de trocar de ticket nao rouba a selecao; a falha fica na linha", async () => {
  const h = await mountOrders([order("cozinha", "IN_PREPARATION", 4)], {
    now: [ticket("t1", 3), ticket("t2", 8)],
  });
  try {
    await waitFor(() => h.ticketIds().length === 2, "os tickets nao entraram");
    await act(async () => h.seen.list.onSelectTicket("t1"));
    await waitFor(() => h.seen.sheet?.ticket.id === "t1", "a coluna do t1 nao abriu");
    const doT1 = h.seen.sheet;
    // O operador toca outro ticket antes de a resposta do t1 chegar.
    await act(async () => h.seen.list.onSelectTicket("t2"));
    await waitFor(() => h.seen.sheet?.ticket.id === "t2", "a coluna do t2 nao abriu");
    await act(async () =>
      doT1.onAccepted({ result: { ticketId: "t1", orderId: "cozinha" }, ticket: doT1.ticket }),
    );
    await h.settle();
    assert.equal(h.seen.list.selectedTicketId, "t2", "a resposta atrasada roubou a selecao");
    assert.equal(h.seen.list.selectedOrderId, null);
    // A falha de uma decisao que chega com o ticket ja fechado nao some: fica
    // guardada por ticket, aparece na linha e volta quando ele e reaberto.
    await act(async () => doT1.onFailure("Este pedido ja foi aceito."));
    await h.settle();
    assert.equal(h.seen.list.ticketFailures?.get("t1"), "Este pedido ja foi aceito.", "a falha do t1 sumiu");
    assert.equal(h.seen.sheet.failure, null, "a falha do t1 apareceu na coluna do t2");
    await act(async () => h.seen.list.onSelectTicket("t1"));
    await waitFor(() => h.seen.sheet?.ticket.id === "t1", "o t1 nao reabriu");
    assert.equal(h.seen.sheet.failure, "Este pedido ja foi aceito.", "a falha nao voltou com o ticket");
    // Dispensada, ela sai da linha.
    await act(async () => h.seen.sheet.onFailure(null));
    await h.settle();
    assert.equal(h.seen.list.ticketFailures?.has("t1"), false);
  } finally {
    await h.cleanup();
  }
});

test("Central: com mais de 30 pedidos, os tickets ficam so na primeira pagina do servidor", async () => {
  const muitos = Array.from({ length: 70 }, (_, index) => order(`p${index}`, "IN_PREPARATION", index + 1));
  const h = await mountOrders(muitos, { now: [ticket("t1", 3), ticket("t2", 8)] });
  try {
    await waitFor(() => h.ticketIds().length === 2, "os tickets nao entraram na pagina 1");
    const agoraNaPagina1 = h.counts().agora;
    // Com 70 ativos e 30 por pagina o numero de Agora nao e exato (null): o
    // que importa aqui e que a pagina nao o muda. A soma unica esta provada no
    // teste dos numeros acima.
    await click(h.view.element.querySelector('[aria-label="orders.center.next"]'));
    await h.settle();
    assert.equal(h.calls.filter((query) => query.page !== undefined).at(-1)?.page, 2, "a seta nao levou a pagina 2");
    assert.deepEqual(h.ticketIds(), [], "os mesmos tickets voltaram no topo da pagina 2");
    assert.equal(h.counts().agora, agoraNaPagina1, "o numero da aba mudou com a pagina");
  } finally {
    await h.cleanup();
  }
});
