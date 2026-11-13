import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/*
 * PEDIDOS: O POUSO DO NOVO PEDIDO FICA NO PROPRIO PEDIDO (revisao W0-W3,
 * achado 25).
 *
 * A Central de Pedidos de verdade, com a lista, o detalhe e o modal trocados
 * por sondas: o modal fecha com "criado" e a frase do pouso ("Troco R$ 21,10")
 * vai para a linha do pedido e para o detalhe dele, sem relogio, ate o proximo
 * pouso ou ate o operador abrir o pedido e sair dele.
 */

const require = createRequire(import.meta.url);
const query = require("@tanstack/react-query");
const { QueryClient, QueryClientProvider } = query;
const noop = () => null;

async function mountOrders(seen, OWNER, { can = () => true, extra = {}, orders = () => [] } = {}) {
  const empty = { total: 0, totalCents: 0, lateCount: 0, byStatus: {}, byOrigin: {} };
  const transport = {
    orders: async () => {
      const data = orders();
      return { data, total: data.length };
    },
    ordersSummary: async () => empty,
    channelDisputes: async () => [],
    channelOrdersAwaitingCursor: async () => ({ items: [], summary: { total: 0, oldestCreatedAt: null } }),
    order: async (_token, id) => ({ id, status: "SENT", items: [], kitchenTickets: [], payments: [], totalCents: 2890 }),
  };
  const api = new Proxy(transport, {
    get(target, key) {
      return key in target ? target[key] : async () => [];
    },
  });
  const stubs = {
    "../../lib/api": { api },
    "../../auth/permissions": { usePermissions: () => ({ can }) },
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../../app/use-effective-feature-flags": { useEffectiveFeatureFlags: () => ({}) },
    "../../lib/effective-feature-flags": { channelOrdersQueryPolicy: () => "mount" },
    "../../lib/alert-sound": { playAlertSound() {}, primeAlertSound() {} },
    "../../features/commerce/StoreStatusPill": { StoreStatusPill: noop },
    "../documents/PrintButton": { PrintButton: noop },
    "../documents/PrintFeedWatchBadge": { PrintFeedWatchBadge: noop },
    "../../features/novo-pedido/novo-pedido-door": {
      NovoPedidoModal: (props) => {
        seen.modal = props;
        // Fechou (a Central desmontou o modal): a sonda volta a vazia.
        React.useEffect(
          () => () => {
            seen.modal = null;
          },
          [],
        );
        return null;
      },
      HeldDraftsPopover: noop,
      prefetchNovoPedido() {},
      useDraftOwner: () => OWNER,
      useHeldDrafts: () => ({ count: 0, discarded: null, undo() {} }),
    },
    "../../auth/use-auth": { useAuth: () => ({ user: { id: "u1", tenantId: "t1", branchId: "b1" }, token: "tok" }) },
    "./OrderDetailPanel": {
      OrderDetailPanel: (props) => {
        seen.detail = props;
        return null;
      },
    },
    "./OrdersDisclosure": { OrdersDisclosure: noop },
    "./OrdersMetrics": { OrdersMetrics: noop },
    "./OrdersList": {
      OrdersList: (props) => {
        // Cada pouso novo (outro objeto) entra na conta: o mesmo pouso nunca repete.
        if (seen.list && seen.list.landing !== props.landing) seen.landings = [...(seen.landings ?? []), props.landing ?? null];
        seen.list = props;
        return null;
      },
    },
    // A barra so desenha os botoes que a Central lhe passa (o "Novo pedido").
    "./OrdersToolbar": { OrdersToolbar: ({ actions }) => React.createElement("div", null, actions) },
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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const properties = {
    token: "tok",
    tables: [],
    canView: true,
    canCreate: true,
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
    ...extra,
  };
  const view = await mount(OrdersCenter, properties, (child) => React.createElement(QueryClientProvider, { client }, child));
  return { view, client };
}

test("o troco do novo pedido fica na linha e no detalhe; abrir e sair do pedido o tira; sem relogio", async () => {
  const seen = { list: null, detail: null, modal: null };
  const { view, client } = await mountOrders(seen, { tenantId: "t1", branchId: "b1", userId: "u1" });
  try {
    const newOrder = await waitFor(
      () => [...view.element.querySelectorAll("button")].find((element) => element.textContent.includes("orders.center.newOrder") && !element.disabled),
      "o botao Novo pedido nao ficou pronto",
    );
    void newOrder;
    await click([...view.element.querySelectorAll("button")].find((element) => element.textContent.includes("orders.center.newOrder")));
    await waitFor(() => seen.modal, "o modal nao abriu");
    await act(async () => {
      seen.modal.onClose({ kind: "created", orderId: "o1", code: "#B-1", channel: "balcao", tone: "ok", feedback: "Troco R$ 21,10" });
    });
    await flush();
    assert.deepEqual(seen.list.landing, { orderId: "o1", tone: "ok", text: "Troco R$ 21,10" }, "o pouso nao chegou a linha do pedido");
    // Sem relogio: passa do tempo que antes apagava.
    await act(async () => {
      await new Promise((done) => setTimeout(done, 2_600));
    });
    await flush();
    assert.equal(seen.list.landing?.text, "Troco R$ 21,10", "o troco sumiu sozinho");
    // Abrir o pedido: o detalhe tambem diz; sair dele tira o pouso.
    await act(async () => seen.list.onSelect("o1"));
    await waitFor(() => seen.detail?.landing?.text === "Troco R$ 21,10", "o detalhe do pedido nao disse o troco");
    await act(async () => seen.list.onSelect("o2"));
    await waitFor(() => seen.list.landing === null, "sair do pedido nao tirou o pouso");
    assert.equal(seen.detail?.landing ?? null, null);
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("Comanda viva ('Pedido criado'): o onCreated pousa o pedido na hora, com o modal aberto; o Fechar depois so fecha", async () => {
  const seen = { list: null, detail: null, modal: null };
  const { view, client } = await mountOrders(seen, { tenantId: "t1", branchId: "b1", userId: "u1" });
  try {
    await waitFor(
      () => [...view.element.querySelectorAll("button")].find((element) => element.textContent.includes("orders.center.newOrder") && !element.disabled),
      "o botao Novo pedido nao ficou pronto",
    );
    await click([...view.element.querySelectorAll("button")].find((element) => element.textContent.includes("orders.center.newOrder")));
    await waitFor(() => seen.modal, "o modal nao abriu");
    assert.equal(typeof seen.modal.onCreated, "function", "Pedidos nao passou o onCreated");
    const modal = seen.modal;
    await act(async () => {
      modal.onCreated({ kind: "created", orderId: "o1", code: "#B-1", channel: "balcao", tone: "ok", feedback: "Troco R$ 21,10" });
    });
    await flush();
    assert.deepEqual(seen.list.landing, { orderId: "o1", tone: "ok", text: "Troco R$ 21,10" }, "o pouso nao chegou com o modal aberto");
    // A sonda zera no desmonte (depois da saida animada do DialogPresence):
    // passado mais que a saida, o modal segue montado.
    await act(async () => {
      await new Promise((done) => setTimeout(done, 1_100));
    });
    await flush();
    assert.ok(seen.modal !== null, "o onCreated fechou o modal");
    const landed = seen.list.landing;
    const landings = (seen.landings ?? []).length;
    // "Fechar" na tela "Pedido criado": `empty` (o pouso ja aconteceu e fica).
    await act(async () => seen.modal.onClose({ kind: "empty" }));
    await flush();
    await waitFor(() => seen.modal === null, "o Fechar nao fechou o modal");
    assert.ok(seen.list.landing === landed, "fechar trocou o pouso");
    assert.equal((seen.landings ?? []).length, landings, "fechar pousou de novo");
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("43: sem filial ativa, 'Novo pedido' fica desabilitado e diz por que; a tecla N nao abre", async () => {
  const seen = { list: null, detail: null, modal: null };
  const { view, client } = await mountOrders(seen, null);
  try {
    const button = await waitFor(
      () => [...view.element.querySelectorAll("button")].find((element) => element.textContent.includes("orders.center.newOrder")),
      "o botao Novo pedido sumiu",
    );
    void button;
    const newOrder = [...view.element.querySelectorAll("button")].find((element) => element.textContent.includes("orders.center.newOrder"));
    assert.equal(newOrder.disabled, true, "o botao ficou habilitado e mudo");
    assert.match(view.element.querySelector("#orders-new-nobranch")?.textContent ?? "", /orders\.center\.noBranch/);
    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true }));
    });
    await flush();
    assert.ok(seen.modal === null, "a tecla N abriu o modal sem filial");
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("21: Pedidos so passa o 'Receber' a quem registra pagamento e ve Contas", async () => {
  const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
  const opened = [];
  const seen = { list: null, detail: null, modal: null };
  const allowed = await mountOrders(seen, OWNER, { extra: { onOpenBill: (billId) => opened.push(billId) } });
  try {
    await waitFor(() => seen.list, "a lista nao montou");
    await act(async () => seen.list.onSelect("o1"));
    await waitFor(() => seen.detail, "o detalhe nao montou");
    assert.equal(typeof seen.detail.onOpenBill, "function", "quem registra pagamento ficou sem o Receber");
    seen.detail.onOpenBill("bill-1");
    assert.deepEqual(opened, ["bill-1"]);
  } finally {
    await allowed.view.unmount();
    allowed.client.clear();
  }
  for (const missing of ["bill.payment.register", "bill.view"]) {
    const other = { list: null, detail: null, modal: null };
    const denied = await mountOrders(other, OWNER, {
      can: (permission) => permission !== missing,
      extra: { onOpenBill: () => opened.push("nao") },
    });
    try {
      await waitFor(() => other.list, "a lista nao montou");
      await act(async () => other.list.onSelect("o1"));
      await waitFor(() => other.detail, "o detalhe nao montou");
      assert.equal(other.detail.onOpenBill, undefined, `sem ${missing} o Receber chegou ao detalhe`);
    } finally {
      await denied.view.unmount();
      denied.client.clear();
    }
  }
});

test("M2-6: lancar sobre o rascunho que a lista ja via (a mesa) acende o selo NOVO, um so", async () => {
  const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
  const draft = { id: "o-garcom", status: "DRAFT", items: [], kitchenTickets: [], payments: [], totalCents: 2890 };
  let current = [draft];
  const seen = { list: null, detail: null, modal: null };
  const { view, client } = await mountOrders(seen, OWNER, { orders: () => current });
  try {
    // A primeira leitura ja traz o rascunho do garcom: nunca acende sozinha.
    await waitFor(() => seen.list && seen.list.loading === false, "a primeira leitura nao chegou");
    await flush();
    assert.equal(seen.list.newOrderIds.has("o-garcom"), false);
    await click([...view.element.querySelectorAll("button")].find((element) => element.textContent.includes("orders.center.newOrder")));
    await waitFor(() => seen.modal, "o modal nao abriu");
    current = [{ ...draft, status: "SENT" }];
    await act(async () => {
      seen.modal.onClose({ kind: "created", orderId: "o-garcom", code: "#M-03", channel: "mesa", tone: "ok", feedback: "Lancado · na cozinha" });
    });
    await flush();
    assert.equal(seen.list.newOrderIds.has("o-garcom"), true, "o pedido lancado sobre o rascunho nao ganhou o selo NOVO");
    // A releitura (agora SENT) nao duplica nem apaga o selo.
    await act(async () => {
      await client.refetchQueries();
    });
    await flush();
    assert.equal(seen.list.newOrderIds.has("o-garcom"), true);
    assert.equal([...seen.list.newOrderIds].filter((id) => id === "o-garcom").length, 1);
  } finally {
    await view.unmount();
    client.clear();
  }
});
