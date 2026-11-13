import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import {
  assertViewAccepted,
  inQueueView,
  legacyViewRejection,
  otherViewRejection,
} from "./test-support/orders-queue-view-fake.mjs";

/*
 * A FILA DIZ A VERDADE (Onda 1, passe de acabamento).
 *
 * A Central de Pedidos de verdade, com um servidor de mentira que ORDENA e
 * PAGINA como o de producao (`sort=status` poe os cinco status ativos antes
 * dos dois encerrados; 30 por pagina) e um resumo que conta por status. A
 * barra, a lista e os atalhos sao sondas que guardam as props que receberam;
 * o paginador e o da propria Central. Seis invariantes:
 *
 *  I1. Com os filtros padrao, Agora mostra o pedido ativo antigo mesmo com 30
 *      concluidos mais recentes na frente.
 *  I2. O numero da aba e do paginador e exato ou nao aparece.
 *  I3. Trocar de aba, de filtro ou acionar atalho cai na primeira pagina.
 *  I4. O vazio so diz "nenhum pedido" com a contagem exata em zero.
 *  I5. Atalho leva para Agora; busca mostra todos os grupos que casam.
 *  I6. Aceite, disputa e atraso acendem a aba Agora de qualquer aba.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const noop = () => null;
const utils = () =>
  loadComponent("components/orders/orders.utils.ts", {
    "../../ui/formatters": { getActiveFormatting: () => ({ timeZone: "America/Sao_Paulo" }) },
  });

const STATUS_ORDER = ["DRAFT", "SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY", "DELIVERED", "CANCELLED"];
const ACTIVE = new Set(STATUS_ORDER.slice(0, 5));
const NOW = Date.now();
const iso = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();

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

const delivered = (count, from = 1) =>
  Array.from({ length: count }, (_, index) => order(`c${index + 1}`, "DELIVERED", from + index));

/** O servidor de mentira: filtra, ordena e pagina como `GET /orders`. */
function server(all, { lateCount = 0, awaiting = 0, disputes = 0, viewRejection = null } = {}) {
  const gate = { held: false, waiters: [] };
  // As disputas com pedido sao as que o proprio pedido declara (o mesmo dado
  // que o recorte `open` do servidor de mentira le).
  const disputedOrders = all.filter((row) => (row.channelDisputes ?? []).some((dispute) => dispute.status === "OPEN"));
  const calls = [];
  const summaryCalls = [];
  const matches = (query) => (row) =>
    (!query.status || row.status === query.status) &&
    (!query.origin || row.origin === query.origin) &&
    (!query.search || row.id.includes(query.search)) &&
    inQueueView(query.view)(row);
  const transport = {
    async orders(_token, query) {
      calls.push(query);
      // Segura a resposta da lista (para ver a tela enquanto ela nao chega).
      if (gate.held && query.page !== undefined) await new Promise((resolve) => gate.waiters.push(resolve));
      if (query.view && viewRejection) throw viewRejection();
      assertViewAccepted(query);
      const rows = all.filter(matches(query));
      const recent = (a, b) => b.createdAt.localeCompare(a.createdAt);
      rows.sort(
        query.sort === "status"
          ? (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || recent(a, b)
          : query.sort === "oldest"
            ? (a, b) => -recent(a, b)
            : recent,
      );
      const limit = query.limit ?? 30;
      const page = query.page ?? 1;
      return { data: rows.slice((page - 1) * limit, page * limit), total: rows.length, page, limit };
    },
    async ordersSummary(_token, query) {
      summaryCalls.push(query);
      if (query.view && viewRejection) throw viewRejection();
      assertViewAccepted(query);
      const byStatus = {};
      const scoped = all.filter(matches(query));
      for (const row of scoped) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
      // Com `view`, o total e o do recorte (o numero da aba).
      return { total: query.view ? scoped.length : all.length, totalCents: 0, lateCount, byStatus, byOrigin: {} };
    },
    async channelDisputes() {
      return [
        ...Array.from({ length: disputes }, (_, index) => ({
          disputeId: `d${index}`,
          orderId: null,
          expiresAt: null,
        })),
        ...disputedOrders.map((row) => ({
          disputeId: `d-${row.id}`,
          orderId: row.id,
          expiresAt: row.channelDisputes[0].expiresAt ?? null,
        })),
      ];
    },
    async channelOrdersAwaitingCursor() {
      const items = Array.from({ length: awaiting }, (_, index) => ({ id: `a${index}`, createdAt: iso(1) }));
      return { items, summary: { total: awaiting, oldestCreatedAt: items[0]?.createdAt ?? null } };
    },
    async order(_token, id) {
      return all.find((row) => row.id === id) ?? null;
    },
  };
  const api = new Proxy(transport, {
    get(target, key) {
      return key in target ? target[key] : async () => [];
    },
  });
  return { api, calls, summaryCalls, gate };
}

async function mountOrders(all, options = {}) {
  const seen = { toolbar: null, list: null, metrics: null };
  const { api, calls, summaryCalls, gate } = server(all, options);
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
    "./OrderDetailPanel": { OrderDetailPanel: noop },
    "./OrdersDisclosure": { OrdersDisclosure: noop },
    "./OrdersMetrics": {
      OrdersMetrics: (props) => {
        seen.metrics = props;
        return null;
      },
    },
    "./OrdersList": {
      OrdersList: (props) => {
        seen.list = props;
        return null;
      },
    },
    "./OrdersToolbar": {
      // A barra so desenha os atalhos (que moram dentro de Filtros).
      OrdersToolbar: (props) => {
        seen.toolbar = props;
        return React.createElement(React.Fragment, null, props.shortcuts);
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
    "../../ui/formatters": { getActiveFormatting: () => ({ timeZone: "America/Sao_Paulo" }), formatTime: (value) => String(value) },
  });
  const { OrdersCenter } = loadComponent("components/orders/OrdersCenter.tsx", stubs);
  // `staleTime: 0`: voltar a uma chave ja vista pede de novo, e a chamada fica registrada.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: Infinity } } });
  const properties = {
    token: "tok",
    tables: [],
    canView: true,
    canCreate: false,
    canCreateDelivery: false,
    canCancel: false,
    canReview: true,
    canSignalReady: false,
    canConfirmDelivery: false,
    canDispatch: false,
    realtimeActive: true,
    onOpenTable() {},
    onGoToKitchen() {},
    onGoToBar() {},
    onGoToBilling() {},
    onRefreshOperation: async () => {},
  };
  const view = await mount(OrdersCenter, properties, (child) => React.createElement(QueryClientProvider, { client }, child));
  // A lista principal e a unica consulta PAGINADA: a de PRONTO nao ordena, e a
  // do rascunho (Onda 2) ordena pelo mais antigo mas nao pagina.
  const listCalls = () => calls.filter((query) => query.page !== undefined);
  const lastList = () => listCalls().at(-1);
  const ids = () => (seen.list?.groups ?? []).flatMap((group) => group.orders.map((row) => row.id));
  const counts = () => Object.fromEntries(seen.toolbar.tabs.items.map((item) => [item.key, item.count]));
  const pagerLabel = () => view.element.querySelector(".orders-pagination-label")?.textContent ?? null;
  const settle = async () => {
    for (let index = 0; index < 4; index += 1) await flush();
  };
  await waitFor(() => seen.list && seen.list.loading === false && seen.toolbar, "a Central nao carregou");
  await settle();
  return {
    view,
    seen,
    calls,
    summaryCalls,
    client,
    properties,
    hold() {
      gate.held = true;
    },
    async release() {
      gate.held = false;
      for (const resolve of gate.waiters.splice(0)) resolve();
      await act(async () => {});
    },
    lastList,
    ids,
    counts,
    pagerLabel,
    settle,
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

/** A ultima lista PAGINADA pedida com este recorte (a aba aberta). */
const lastListOf = (h, view) => h.calls.filter((query) => query.page !== undefined && query.view === view).at(-1);

test("I1: a aba e um recorte do servidor -- Agora pede `open`, Concluidos pede `done`", async () => {
  const old = order("velho", "IN_PREPARATION", 300);
  const h = await mountOrders([...delivered(30), old]);
  try {
    assert.equal(h.lastList().view, "open", "a aba Agora nao pediu o recorte dos abertos");
    assert.equal(h.lastList().sort, "status", "a aba dos ativos pede os ativos primeiro");
    assert.ok(h.lastList().from, "o recorte foi pedido sem o inicio do periodo");
    // A pagina de Agora nao traz mais os 30 entregues: so o ativo antigo.
    assert.deepEqual(h.ids(), ["velho"], `a lista de Agora trouxe pedido encerrado: ${h.ids().join(",")}`);
    // A ordenacao escolhida pelo operador continua valendo.
    await act(async () => h.seen.toolbar.onChange({ sort: "oldest" }));
    await h.settle();
    assert.equal(h.lastList().sort, "oldest");
    assert.equal(h.lastList().view, "open");
    // Concluidos fica na ordem padrao (os mais recentes primeiro).
    await act(async () => h.seen.toolbar.onChange({ sort: "recent" }));
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    const done = lastListOf(h, "done");
    assert.ok(done, "a aba Concluidos nao pediu o recorte dos encerrados");
    assert.equal(done.sort, "recent");
    // A busca mostra todos os grupos que casam: sem recorte.
    await act(async () => h.seen.toolbar.onChange({ search: "velho" }));
    await waitFor(() => h.lastList().search === "velho", "a busca nao chegou ao servidor");
    assert.equal(h.lastList().view, undefined, "a busca recortou pela aba");
    // Nenhuma consulta com recorte sem `from`, nem por cursor (o servidor
    // de mentira recusa as duas como o de verdade).
    for (const query of [...h.calls, ...h.summaryCalls]) {
      if (!query.view) continue;
      assert.ok(query.from, `recorte sem from: ${JSON.stringify(query)}`);
      assert.ok(query.pagination !== "cursor", "recorte na paginacao por cursor");
    }
  } finally {
    await h.cleanup();
  }
});

test("I2: o numero da aba e o total do recorte do servidor, ou nao aparece", async () => {
  // 30 entregues e 1 ativo: Agora e o total de `open` (a lista inteira em
  // maos), Concluidos o total de `done` do resumo.
  const exactOrders = [...delivered(30), order("velho", "IN_PREPARATION", 300)];
  const exact = await mountOrders(exactOrders);
  try {
    assert.deepEqual(exact.counts(), { agora: 1, agendados: 0, concluidos: 30 });
    assert.ok(
      exact.summaryCalls.some((query) => query.view === "done"),
      "o numero de Concluidos nao veio do resumo com recorte",
    );
    // Uma pagina so: sem paginador.
    assert.equal(exact.pagerLabel(), null);
    // Em Concluidos o numero e o total de `done`, e Agora continua exato.
    await act(async () => exact.seen.toolbar.tabs.onSelect("concluidos"));
    await exact.settle();
    assert.deepEqual(exact.counts(), { agora: 1, agendados: 0, concluidos: 30 });
    assert.equal(lastListOf(exact, "done")?.page, 1, "Concluidos nao pediu o recorte dos encerrados");
    // De Concluidos, um pedido novo na cozinha chega ao numero de Agora: a
    // primeira pagina de `open` continua viva nesta aba.
    exactOrders.push(order("chegou", "SENT", 0));
    await act(async () => exact.client.invalidateQueries({ queryKey: ["orders"] }));
    await exact.settle();
    assert.deepEqual(exact.counts(), { agora: 2, agendados: 0, concluidos: 30 });
  } finally {
    await exact.cleanup();
  }
  // 45 entregues e 40 ativos: Concluidos e exato pelo servidor sem nenhum
  // entregue em maos; Agora e Agendados (30 de 40 em maos) nao.
  const partial = await mountOrders([
    ...delivered(45, 100),
    ...Array.from({ length: 40 }, (_, index) => order(`p${index}`, "IN_PREPARATION", index + 1)),
  ]);
  try {
    const counts = partial.counts();
    assert.equal(counts.agora, null, `Agora disse o tamanho da pagina: ${counts.agora}`);
    assert.equal(counts.agendados, null);
    assert.equal(counts.concluidos, 45);
    assert.ok(partial.pagerLabel(), "o paginador sumiu");
    // O paginador anda pelo recorte do servidor: o total de `open` (40) e
    // conhecido, mesmo sem a divisao exata entre Agora e Agendados.
    assert.match(partial.pagerLabel() ?? "", /orders\.center\.ordersCount:\{"count":40\}/, "o paginador ficou sem o total conhecido do recorte");
    // Na aba Agendados, o total de `open` nao e dela: sem numero.
    await act(async () => partial.seen.toolbar.tabs.onSelect("agendados"));
    await partial.settle();
    assert.doesNotMatch(partial.pagerLabel() ?? "", /ordersCount/, "Agendados ganhou o total de Agora");
    // Na aba Concluidos, o total do recorte vai para o paginador.
    await act(async () => partial.seen.toolbar.tabs.onSelect("concluidos"));
    await partial.settle();
    assert.equal(partial.counts().concluidos, 45);
    assert.match(partial.pagerLabel() ?? "", /orders\.center\.ordersCount:\{"count":45\}/);
  } finally {
    await partial.cleanup();
  }
});

test("I3: aba, filtro e atalho voltam a primeira pagina do servidor", async () => {
  const h = await mountOrders(Array.from({ length: 70 }, (_, index) => order(`p${index}`, "IN_PREPARATION", index + 1)));
  try {
    const next = () => h.view.element.querySelector('[aria-label="orders.center.next"]');
    const toPage2 = async () => {
      await click(next());
      await h.settle();
      assert.equal(h.lastList().page, 2, "a seta nao levou a pagina 2 do servidor");
    };
    await toPage2();
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    assert.equal(h.lastList().page, 1, "trocar de aba ficou na pagina 2");
    await act(async () => h.seen.toolbar.tabs.onSelect("agora"));
    await h.settle();
    await toPage2();
    await act(async () => h.seen.toolbar.onChange({ origin: "INTERNAL" }));
    await h.settle();
    assert.equal(h.lastList().page, 1, "trocar de filtro ficou na pagina 2");
    await toPage2();
    await act(async () => h.seen.metrics.onToggle("ready"));
    await h.settle();
    assert.equal(h.lastList().page, 1, "o atalho ficou na pagina 2");
  } finally {
    await h.cleanup();
  }
});

test("I4: sem contagem exata o vazio nao afirma nada; com zero exato, afirma", async () => {
  // 31 abertos: o agendado e o 31o (pagina 2 do servidor). A aba Agendados
  // fica vazia SEM prova: o servidor so sabe a soma de Agora e Agendados.
  const agendado = order("agendado", "IN_PREPARATION", 300, {
    channelLink: { orderTiming: "SCHEDULED", preparationStartAt: new Date(NOW + 2 * 3_600_000).toISOString() },
  });
  const unproven = await mountOrders([
    ...Array.from({ length: 30 }, (_, index) => order(`p${index}`, "IN_PREPARATION", index + 1)),
    agendado,
  ]);
  try {
    await act(async () => unproven.seen.toolbar.tabs.onSelect("agendados"));
    await unproven.settle();
    assert.equal(unproven.counts().agendados, null);
    assert.deepEqual(unproven.seen.list.groups.map((group) => group.key), []);
    assert.equal(unproven.seen.list.empty, null, "o vazio afirmou 'nenhum pedido' sem prova");
    assert.ok(unproven.pagerLabel(), "sem prova o paginador precisa continuar visivel");
  } finally {
    await unproven.cleanup();
  }
  const proven = await mountOrders(delivered(3));
  try {
    assert.equal(proven.counts().agora, 0);
    assert.deepEqual(proven.seen.list.empty, { title: "orders.queue.agora", body: "orders.queue.agoraBody" });
  } finally {
    await proven.cleanup();
  }
});

test("I5: o atalho leva para Agora; a busca mostra todos os grupos que casam", async () => {
  const h = await mountOrders([order("x-feito", "DELIVERED", 40), order("x-forno", "IN_PREPARATION", 5), order("y", "SENT", 3)]);
  try {
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    assert.equal(h.seen.toolbar.tabs.active, "concluidos");
    await act(async () => h.seen.metrics.onToggle("accept"));
    await h.settle();
    assert.equal(h.seen.toolbar.tabs.active, "agora", "o atalho deixou a fila na aba Concluidos");
    await act(async () => h.seen.metrics.onToggle(null));
    await act(async () => h.seen.toolbar.onChange({ search: "x-" }));
    await waitFor(() => h.lastList().search === "x-", "a busca nao chegou ao servidor");
    await h.settle();
    assert.deepEqual(
      h.seen.list.groups.map((group) => group.key),
      ["producao", "concluidos"],
      "com busca a fila mostra todo grupo que casa, na ordem fixa",
    );
    assert.equal(h.seen.list.doneExpanded, true);
  } finally {
    await h.cleanup();
  }
});

test("I6: aceite, disputa e atraso acendem Agora de qualquer aba; Concluidos nao tem Recolher", async () => {
  const h = await mountOrders(delivered(2), { awaiting: 2, disputes: 1, lateCount: 3 });
  try {
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    assert.deepEqual(
      h.seen.toolbar.tabs.attention,
      { key: "agora", label: "orders.groups.decidir", count: 6 },
      "o que pede voce nao chegou a aba Agora",
    );
    assert.equal(h.seen.list.doneExpanded, true);
    assert.equal(h.seen.list.onToggleDone, undefined, "a aba Concluidos ganhou um Recolher que troca de aba");
  } finally {
    await h.cleanup();
  }
  const quiet = await mountOrders(delivered(2));
  try {
    assert.equal(quiet.seen.toolbar.tabs.attention?.count ?? 0, 0);
  } finally {
    await quiet.cleanup();
  }
});

test("I6: a barra desenha so o ponto na aba Agora (sem numero, que podia contar um pedido duas vezes), e so nela", async () => {
  const { OrdersToolbar } = loadComponent("components/orders/OrdersToolbar.tsx", {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "./orders.utils": utils(),
  });
  const tabs = (count) => ({
    label: "Quais pedidos",
    active: "concluidos",
    items: [
      { key: "agora", label: "Agora", count: null },
      { key: "concluidos", label: "Concluidos", count: 4 },
    ],
    attention: { key: "agora", label: "Precisa de voce", count },
    onSelect() {},
  });
  const filters = { status: "ALL", origin: "ALL", tableId: "ALL", period: "today", lateOnly: false, search: "", sort: "recent" };
  const view = await mount(OrdersToolbar, { filters, tables: [], refreshing: false, tabs: tabs(3), onChange() {}, onRefresh() {} });
  try {
    const marks = view.element.querySelectorAll(".orders-tab-attention");
    assert.equal(marks.length, 1);
    assert.equal(marks[0].closest(".orders-tab").textContent.startsWith("Agora"), true);
    // O texto e so o do leitor de tela: nenhum numero pintado.
    assert.equal(marks[0].textContent, "Precisa de voce");
    assert.doesNotMatch(marks[0].textContent, /\d/);
    assert.ok(marks[0].querySelector("i[aria-hidden='true']"), "o ponto sumiu");
    await view.render({ filters, tables: [], refreshing: false, tabs: tabs(0), onChange() {}, onRefresh() {} });
    // Boolean: um `assert.equal(<no do DOM>, null)` que falha estoura a memoria.
    assert.equal(Boolean(view.element.querySelector(".orders-tab-attention")), false, "zero acendeu o ponto");
  } finally {
    await view.unmount();
  }
});

test("Concluidos aberto pela aba nao desenha a porta de recolher", async () => {
  const { OrdersList } = loadComponent("components/orders/OrdersList.tsx", {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "./OrderCard": { OrderCard: noop },
    "./TicketRow": { TicketRow: noop },
    "./orders.utils": utils(),
    "./use-orders-row-flip": loadComponent("components/orders/use-orders-row-flip.ts"),
  });
  const view = await mount(OrdersList, {
    groups: [{ key: "concluidos", orders: [order("c1", "DELIVERED", 3)], total: 1 }],
    selectedOrderId: null,
    now: NOW,
    loading: false,
    doneExpanded: true,
    onSelect() {},
  });
  try {
    assert.equal(Boolean(view.element.querySelector(".orders-group-toggle")), false, "a porta de recolher voltou");
    assert.equal(Boolean(view.element.querySelector(".orders-group-deadline")), false, "o horario voltou ao rotulo");
  } finally {
    await view.unmount();
  }
});

/*
 * ONDA 2 -- "Precisa de voce" completo com o que o servidor ja oferece.
 *
 *  I7. O rascunho do iFood que vence primeiro aparece e ABRE o grupo, mesmo na
 *      pagina 2 do servidor ou com outra ordenacao em Filtros.
 */
const rascunhoIfood = (id, minutesAgo) =>
  order(id, "DRAFT", minutesAgo, { origin: "IFOOD", channel: "DELIVERY" });

test("I7: o rascunho mais antigo da pagina 2 do servidor abre 'Precisa de voce', uma vez so", async () => {
  // 30 rascunhos da casa mais novos: com `sort=status` o do iFood (7 min) e o
  // 31o -- pagina 2 do servidor.
  const casa = Array.from({ length: 30 }, (_, index) =>
    order(`casa${index}`, "DRAFT", (index + 1) / 10),
  );
  const h = await mountOrders([...casa, rascunhoIfood("ifood-velho", 7)]);
  try {
    assert.equal(h.lastList().page, 1);
    assert.ok(
      !h.lastList().search && h.calls.some((query) => query.status === "DRAFT" && query.sort === "oldest"),
      "a consulta propria do rascunho nao foi pedida",
    );
    const decidir = h.seen.list.groups.find((group) => group.key === "decidir");
    assert.ok(decidir, "o grupo 'Precisa de voce' sumiu");
    assert.equal(decidir.orders[0]?.id, "ifood-velho", "o aceite que vence primeiro nao abre o grupo");
    // Nas duas fontes, uma linha so.
    const vezes = h.ids().filter((id) => id === "ifood-velho").length;
    assert.equal(vezes, 1, `o rascunho apareceu ${vezes} vezes`);
    assert.equal(h.ids().filter((id) => id === "casa0").length, 1);
  } finally {
    await h.cleanup();
  }
});

test("I7: com 'Mais antigos' em Filtros, o rascunho novo da pagina 2 continua em 'Precisa de voce'", async () => {
  const h = await mountOrders([...delivered(30, 100), rascunhoIfood("ifood-novo", 1)]);
  try {
    await act(async () => h.seen.toolbar.onChange({ sort: "oldest" }));
    await h.settle();
    assert.equal(h.lastList().sort, "oldest");
    assert.ok(h.ids().includes("ifood-novo"), `o rascunho sumiu: ${h.ids().join(",")}`);
    // Com outro status escolhido na barra, a consulta do rascunho se cala.
    const antes = h.calls.length;
    await act(async () => h.seen.toolbar.onChange({ status: "READY" }));
    await h.settle();
    assert.ok(
      !h.calls.slice(antes).some((query) => query.status === "DRAFT"),
      "a consulta do rascunho contradiz o status escolhido",
    );
    assert.equal(h.ids().includes("ifood-novo"), false, "o cache do rascunho vazou para o recorte READY");
  } finally {
    await h.cleanup();
  }
});

/*
 *  I8. Com `view=open` o servidor ja manda o cancelado do iFood que o
 *      parceiro negou na lista de Agora, mesmo atras de 31 entregues: a ponte
 *      dos cancelados (D9) saiu. O que so espera o iFood continua em
 *      Concluidos, e Concluidos nao o conta duas vezes.
 */
const canceladoIfood = (id, minutesAgo, cancellation) =>
  order(id, "CANCELLED", minutesAgo, {
    origin: "IFOOD",
    channel: "DELIVERY",
    channelLink: { externalStatus: "CONFIRMED", cancellation },
  });

test("I8: o cancelado que o iFood negou chega a 'Precisa de voce' pelo recorte `open`, sem a ponte antiga", async () => {
  const h = await mountOrders([
    ...delivered(31),
    canceladoIfood("negado", 200, "REFUSED_BY_PARTNER"),
    canceladoIfood("aguardando", 210, "REQUESTED"),
  ]);
  try {
    assert.equal(h.lastList().page, 1);
    assert.equal(h.lastList().view, "open");
    // A ponte antiga (todo cancelado do iFood, sem recorte) nao e mais pedida.
    assert.ok(
      !h.calls.some((query) => query.status === "CANCELLED" && !query.view),
      "a ponte antiga dos cancelados do iFood ainda foi pedida",
    );
    // A carga da tela: a lista, PRONTO, o rascunho e os cancelados de `open`;
    // o resumo do periodo e o de `done`.
    assert.deepEqual(
      h.calls.map((query) => [query.status ?? "-", query.view ?? "-"].join("/")).sort(),
      ["-/open", "CANCELLED/open", "DRAFT/-", "READY/-"],
    );
    assert.deepEqual(h.summaryCalls.map((query) => query.view ?? "periodo").sort(), ["done", "periodo"]);
    const decidir = h.seen.list.groups.find((group) => group.key === "decidir");
    assert.deepEqual(decidir?.orders.map((row) => row.id), ["negado"]);
    // O que so espera o iFood mora em Concluidos.
    assert.equal(h.ids().includes("aguardando"), false);
    // 31 entregues e o que espera o iFood: o negado esta em Agora, nao aqui.
    assert.equal(h.counts().concluidos, 32);
  } finally {
    await h.cleanup();
  }
});

test("I6 (Onda 2): so um cancelamento negado em maos acende Agora; o que espera o iFood, nao", async () => {
  const h = await mountOrders([...delivered(2), canceladoIfood("negado", 20, "REFUSED_BY_PARTNER")]);
  try {
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    assert.equal(h.seen.toolbar.tabs.attention?.key, "agora");
    assert.ok(
      (h.seen.toolbar.tabs.attention?.count ?? 0) > 0,
      "o cancelamento que o iFood negou nao acendeu a aba Agora",
    );
  } finally {
    await h.cleanup();
  }
  const quiet = await mountOrders([...delivered(2), canceladoIfood("aguardando", 20, "REQUESTED")]);
  try {
    assert.equal(quiet.seen.toolbar.tabs.attention?.count ?? 0, 0, "o pedido que so espera o iFood acendeu o ponto");
  } finally {
    await quiet.cleanup();
  }
});

/*
 *  I9. O cancelamento pedido pelo CLIENTE vem na linha da lista (S4): o
 *      pedido ja entregue e concluido no iFood volta para "Precisa de voce",
 *      na frente do aceite que vence depois, e acende Agora de Concluidos.
 */
test("I9: o cancelamento pedido pelo cliente, lido da lista, abre 'Precisa de voce' e acende Agora", async () => {
  const cliente = order("cliente", "DELIVERED", 90, {
    origin: "IFOOD",
    channel: "DELIVERY",
    channelLink: {
      externalStatus: "CON",
      consumerCancellation: {
        state: "PENDING",
        pending: true,
        requestedAt: iso(1),
        expiresAt: new Date(NOW + 60_000).toISOString(),
      },
    },
  });
  const h = await mountOrders([...delivered(31), rascunhoIfood("aceite", 2), cliente]);
  try {
    const decidir = h.seen.list.groups.find((group) => group.key === "decidir");
    // Prazo de 1 min do cliente antes do aceite que vence em 6.
    assert.deepEqual(decidir?.orders.map((row) => row.id), ["cliente", "aceite"]);
    // Concluidos nao o conta: ele esta em Agora.
    assert.equal(h.counts().concluidos, 31);
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    assert.equal(h.seen.toolbar.tabs.attention?.key, "agora");
    assert.ok(
      (h.seen.toolbar.tabs.attention?.count ?? 0) > 0,
      "o cancelamento pedido pelo cliente nao acendeu a aba Agora",
    );
  } finally {
    await h.cleanup();
  }
});

/*
 *  I10. API ANTIGA (um retorno do servidor a versao anterior): o 400
 *       "property view should not exist" poe a fila na regra de antes -- sem
 *       `view`, numero so quando exato -- e ela nao fica pedindo `view` em
 *       laco. Um 400 de outra causa nao e "API antiga".
 */
test("I10: o 400 da API antiga poe a fila na regra de antes, uma vez so, sem laco", async () => {
  const pedidos = [...delivered(30), order("velho", "IN_PREPARATION", 300)];
  const h = await mountOrders(pedidos, { viewRejection: legacyViewRejection });
  try {
    await waitFor(() => h.lastList()?.view === undefined && h.seen.list?.loading === false, "a fila nao caiu na regra de antes");
    await h.settle();
    const comView = () => [...h.calls, ...h.summaryCalls].filter((query) => query.view).length;
    const recusas = comView();
    // A lista, o resumo de `done` e os cancelados de `open`: no maximo uma
    // recusa de cada.
    assert.ok(recusas >= 1 && recusas <= 3, `pedidos com view: ${recusas}`);
    // A regra de antes: sort=status poe o ativo antigo na pagina, e os
    // numeros vem do resumo por status (exatos aqui).
    assert.equal(h.lastList().sort, "status");
    assert.ok(h.ids().includes("velho"), `o ativo sumiu: ${h.ids().join(",")}`);
    assert.deepEqual(h.counts(), { agora: 1, agendados: 0, concluidos: 30 });
    // Sem laco: trocar de aba, voltar e reler tudo nao pede `view` de novo.
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    await act(async () => h.seen.toolbar.tabs.onSelect("agora"));
    await act(async () => h.client.invalidateQueries({ queryKey: ["orders"] }));
    await h.settle();
    assert.equal(comView(), recusas, "a fila voltou a pedir view a API antiga");
    assert.equal(h.lastList().view, undefined);
    // Nenhum aviso flutuante.
    assert.ok(!h.view.element.querySelector('[role="alert"], .toast, [data-toast]'), "a queda virou aviso");
    // A PROXIMA VISITA a Pedidos (activationKey novo) tenta o recorte de novo,
    // uma vez, e volta a regra de antes se a API ainda for a antiga.
    await h.view.render({ ...h.properties, activationKey: {} });
    await waitFor(() => comView() > recusas, "a proxima visita nao tentou o recorte de novo");
    await waitFor(() => h.lastList()?.view === undefined, "a proxima visita ficou presa no recorte");
    await h.settle();
    const depoisDaVisita = comView();
    assert.ok(depoisDaVisita - recusas <= 3, `a nova visita pediu view ${depoisDaVisita - recusas} vezes`);
    await act(async () => h.client.invalidateQueries({ queryKey: ["orders"] }));
    await h.settle();
    assert.equal(comView(), depoisDaVisita, "a nova visita entrou em laco");
  } finally {
    await h.cleanup();
  }
  // A regra de antes, inteira: com "mais antigos" e a pagina 1 so de
  // encerrados, Agora fica vazia SEM afirmar "nenhum pedido".
  const unproven = await mountOrders([...delivered(30, 100), order("novo", "SENT", 1)], { viewRejection: legacyViewRejection });
  try {
    await waitFor(() => unproven.lastList()?.view === undefined, "a fila nao caiu na regra de antes");
    await act(async () => unproven.seen.toolbar.onChange({ sort: "oldest" }));
    await unproven.settle();
    assert.deepEqual(unproven.seen.list.groups.map((group) => group.key), []);
    assert.equal(unproven.seen.list.empty, null, "o vazio afirmou 'nenhum pedido' sem prova");
    assert.equal(unproven.counts().agora, null);
  } finally {
    await unproven.cleanup();
  }
});

test("I10: um 400 de outra causa nao e 'API antiga' -- o recorte continua sendo pedido", async () => {
  const h = await mountOrders([...delivered(2), order("velho", "IN_PREPARATION", 300)], { viewRejection: otherViewRejection });
  try {
    await h.settle();
    assert.ok(h.calls.length > 0 && h.calls.every((query) => query.page === undefined || query.view === "open"), "a fila desistiu do recorte por um 400 qualquer");
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    assert.ok(lastListOf(h, "done"), "a aba Concluidos deixou de pedir o recorte");
    assert.ok(!h.calls.some((query) => query.page !== undefined && !query.view), "a fila caiu na regra de antes por um 400 de outra causa");
    // O numero nao e inventado sobre a falha.
    assert.equal(h.counts().concluidos, null);
  } finally {
    await h.cleanup();
  }
});

/*
 *  I11. O servidor de mentira segue o contrato: a disputa aberta leva para
 *       `open` qualquer pedido, mesmo entregue (regra 4), e o entregue do
 *       iFood sem vinculo que o parceiro nao encerrou tambem e `open` (regra 3).
 */
test("I11: o entregue com disputa aberta vem na lista de Agora e abre 'Precisa de voce'", async () => {
  const disputado = order("disputado", "DELIVERED", 60, {
    origin: "IFOOD",
    channel: "DELIVERY",
    channelLink: { externalStatus: "CON" },
    channelDisputes: [{ status: "OPEN", expiresAt: new Date(NOW + 5 * 60_000).toISOString() }],
  });
  const semVinculo = order("sem-vinculo", "DELIVERED", 70, { origin: "IFOOD", channel: "DELIVERY", channelLink: null });
  const h = await mountOrders([...delivered(31), disputado, semVinculo]);
  try {
    await h.settle();
    const listaDeAgora = h.calls.filter((query) => query.view === "open" && query.page === 1);
    assert.ok(listaDeAgora.length > 0);
    assert.ok(h.ids().includes("disputado"), `a disputa nao veio na lista de open: ${h.ids().join(",")}`);
    assert.ok(h.ids().includes("sem-vinculo"), "o entregue do iFood sem vinculo saiu de open");
    const decidir = h.seen.list.groups.find((group) => group.key === "decidir");
    assert.ok(decidir?.orders.some((row) => row.id === "disputado"), "a disputa nao abriu 'Precisa de voce'");
    assert.equal(h.counts().concluidos, 31);
  } finally {
    await h.cleanup();
  }
});


/*
 *  I12. Com mais de 30 abertos, o encerrado que pede voce cai na pagina 2 da
 *       lista (`sort=status` poe CANCELLED no fim). A consulta propria dos
 *       cancelados de `open` o traz: "iFood negou" e o cancelamento pedido
 *       pelo cliente num pedido cancelado abrem "Precisa de voce", acendem o
 *       ponto e o numero das abas volta a ser exato.
 */
test("I12: com 30 abertos na frente, o cancelado que pede voce continua em 'Precisa de voce'", async () => {
  const agendado = (id) =>
    order(id, "SENT", 2, {
      channelLink: { orderTiming: "SCHEDULED", preparationStartAt: new Date(NOW + 3 * 3_600_000).toISOString() },
    });
  const clienteCancelado = order("cliente-cancelado", "CANCELLED", 40, {
    origin: "IFOOD",
    channel: "DELIVERY",
    channelLink: {
      externalStatus: "CON",
      cancellation: null,
      consumerCancellation: { state: "PENDING", pending: true, requestedAt: iso(1), expiresAt: new Date(NOW + 4 * 60_000).toISOString() },
    },
  });
  const h = await mountOrders([
    ...Array.from({ length: 26 }, (_, index) => order(`cozinha${index}`, "IN_PREPARATION", index + 1)),
    ...["ag1", "ag2", "ag3", "ag4"].map(agendado),
    canceladoIfood("negado", 200, "REFUSED_BY_PARTNER"),
    clienteCancelado,
    ...delivered(5, 300),
  ]);
  try {
    // A lista de Agora (30 de 32 abertos) nao os traz...
    const lista = h.calls.find((query) => query.view === "open" && query.page === 1);
    assert.ok(lista, "a lista de open nao foi pedida");
    // ...a consulta propria sim, no mesmo periodo e recorte.
    const propria = h.calls.find((query) => query.status === "CANCELLED" && query.view === "open");
    assert.ok(propria, "a consulta dos cancelados de open nao foi pedida");
    assert.ok(propria.from, "a consulta propria saiu sem o periodo");
    assert.ok(propria.limit < 100);
    const decidir = h.seen.list.groups.find((group) => group.key === "decidir");
    assert.deepEqual(
      [...(decidir?.orders.map((row) => row.id) ?? [])].sort(),
      ["cliente-cancelado", "negado"],
      "o encerrado que pede voce sumiu de 'Precisa de voce'",
    );
    assert.ok((h.seen.toolbar.tabs.attention?.count ?? 0) > 0, "o ponto da aba Agora nao acendeu");
    // Os 32 abertos em maos: as abas voltam a ter numero.
    assert.deepEqual(h.counts(), { agora: 28, agendados: 4, concluidos: 5 });
  } finally {
    await h.cleanup();
  }
});

/*
 *  I13. O selo NOVO e de pedido que CHEGOU, nao de recorte que mudou: a lista
 *       de Agora nunca traz encerrado, e a primeira ida a Concluidos nao pode
 *       acender "Novo" em todos eles. O entregue que chega depois, sim.
 */
test("I13: a primeira ida a Concluidos nao acende 'Novo'; o entregue que chega depois, sim", async () => {
  const pedidos = [...delivered(3), order("cozinha", "IN_PREPARATION", 5)];
  const h = await mountOrders(pedidos);
  try {
    const novos = () => [...(h.seen.list?.newOrderIds ?? [])];
    assert.deepEqual(novos(), []);
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await waitFor(() => h.ids().includes("c1"), "Concluidos nao carregou");
    await h.settle();
    assert.deepEqual(novos(), [], `a troca de recorte acendeu Novo: ${novos().join(",")}`);
    pedidos.push(order("chegou", "DELIVERED", 0));
    await act(async () => h.client.invalidateQueries({ queryKey: ["orders"] }));
    await waitFor(() => h.ids().includes("chegou"), "o entregue novo nao chegou");
    await h.settle();
    assert.deepEqual(novos(), ["chegou"]);
    // De volta a Agora (recorte ja visto): nada novo inventado.
    await act(async () => h.seen.toolbar.tabs.onSelect("agora"));
    await h.settle();
    assert.deepEqual(novos(), ["chegou"]);
  } finally {
    await h.cleanup();
  }
});

/*
 *  I14. Trocar de aba troca o recorte, nao e evento de operacao: com outra
 *       ordenacao em Filtros, a troca nao rele os resumos.
 */
test("I14: trocar de aba com 'Mais antigos' nao rele o resumo do periodo", async () => {
  const h = await mountOrders([...delivered(3), order("cozinha", "IN_PREPARATION", 5)]);
  try {
    await act(async () => h.seen.toolbar.onChange({ sort: "oldest" }));
    await h.settle();
    const doPeriodo = () => h.summaryCalls.filter((query) => !query.view && !query.status && !query.origin).length;
    const antes = doPeriodo();
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await waitFor(() => h.ids().includes("c1"), "Concluidos nao carregou");
    await h.settle();
    await act(async () => h.seen.toolbar.tabs.onSelect("agora"));
    await h.settle();
    assert.equal(doPeriodo(), antes, "a troca de aba releu o resumo do periodo");
  } finally {
    await h.cleanup();
  }
});

/*
 *  I15. Na troca de filtro dentro de Concluidos, a resposta anterior fica na
 *       tela enquanto a nova nao chega -- mas o numero dela e o do filtro
 *       ANTERIOR: sem numero ate a resposta chegar.
 */
test("I15: trocar o filtro em Concluidos nao mostra o total do filtro anterior", async () => {
  const doIfood = Array.from({ length: 15 }, (_, index) =>
    order(`if${index}`, "DELIVERED", 200 + index, { origin: "IFOOD", channel: "TAKEOUT", channelLink: { externalStatus: "CON" } }),
  );
  const h = await mountOrders([...delivered(30), ...doIfood]);
  try {
    await act(async () => h.seen.toolbar.tabs.onSelect("concluidos"));
    await h.settle();
    assert.equal(h.counts().concluidos, 45);
    h.hold();
    await act(async () => h.seen.toolbar.onChange({ origin: "IFOOD" }));
    await h.settle();
    assert.equal(h.counts().concluidos, null, `o numero do filtro anterior ficou na aba: ${h.counts().concluidos}`);
    await h.release();
    await h.settle();
    assert.equal(h.counts().concluidos, 15);
  } finally {
    await h.release();
    await h.cleanup();
  }
});

