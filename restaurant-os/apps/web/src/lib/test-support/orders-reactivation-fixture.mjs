import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { React, act, click, deferred, flush, loadComponent, mount, waitFor } from "./component-harness.mjs";

const require = createRequire(import.meta.url);
const query = require("@tanstack/react-query");
const { QueryClient, QueryClientProvider } = query;
const noop = () => null;

// Full, unmodified source component + real Activity + real QueryClient. Only
// transport, unrelated leaves and native clock/intervals are controlled.
// An explicit source override lets the same assertions run against a preserved
// pre-fix source file without rewriting either the test or the product.
export async function ordersReactivationFixture(t, {
  at = Date.parse("2026-10-04T18:00:00Z"), deadline = false, visitToken,
  strict = false, payloads = false, profileCommits = false,
  // Status do pedido que a fila recebe com `payloads` (o pronto pede o
  // relogio de 1 s: "pronto ha mm:ss").
  payloadStatus = "IN_PREPARATION",
  // Status que o DETALHE do pedido aberto devolve (o pedido aberto sobrevive
  // a sair da pagina: a fila pode mostrar outro status, ou nem mostra-lo).
  detailStatus = null,
} = {}) {
  let wallTime = at;
  const NativeDate = globalThis.Date;
  class ControlledDate extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [wallTime])); }
    static now() { return wallTime; }
  }
  const intervals = new Map();
  let sequence = 0;
  const saved = {
    Date: Object.getOwnPropertyDescriptor(globalThis, "Date"),
    resize: Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver"),
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
  };
  Object.defineProperty(globalThis, "Date", { configurable: true, writable: true, value: ControlledDate });
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: undefined });
  window.setInterval = (callback, delay) => {
    const id = ++sequence;
    intervals.set(id, { callback, delay });
    return id;
  };
  window.clearInterval = id => intervals.delete(id);
  window.localStorage.clear();
  const reads = [], queryOptions = [], commits = [], pendingReads = [], profiles = [];
  let holdReads = false;
  const emptySummary = {
    total: 0, totalCents: 0, lateCount: 0,
    byStatus: {}, byOrigin: {},
  };
  const respond = (kind, parameters, value) => {
    reads.push({ kind, parameters: { ...parameters } });
    if (!holdReads) return Promise.resolve(value);
    const pending = deferred();
    pendingReads.push({ ...pending, value });
    return pending.promise;
  };
  const transport = {
    orders: (_token, parameters) => {
      const data = !payloads || parameters.status === "READY" ? [] : [{
        // Ativo de proposito: a fila mostra a aba Agora, e um cancelado mora
        // em Concluidos (Onda 1); o probe le os grupos que a fila recebe.
        id: `range:${parameters.from}`, status: payloadStatus, channel: "COUNTER", origin: "INTERNAL",
        createdAt: new NativeDate(at).toISOString(), updatedAt: new NativeDate(at).toISOString(),
        items: [], kitchenTickets: [], payments: [], totalCents: 100, customer: null, table: null,
      }];
      return respond("orders", parameters, { data, total: data.length });
    },
    ordersSummary: (_token, parameters) => respond("summary", parameters, emptySummary),
    order: async (_token, id) => {
      if (!detailStatus) throw new Error("Unexpected operation in read-only clock fixture: order");
      return {
        id, status: detailStatus, channel: "COUNTER", origin: "INTERNAL",
        createdAt: new NativeDate(at).toISOString(), updatedAt: new NativeDate(at).toISOString(),
        items: [], kitchenTickets: [], payments: [], totalCents: 100, customer: null, table: null,
      };
    },
    channelDisputes: async () => [],
    channelOrdersAwaitingCursor: async () => ({
      items: [], summary: { total: deadline ? 1 : 0, oldestCreatedAt: null },
    }),
  };
  const api = new Proxy(transport, {
    get(target, key) {
      if (key in target) return target[key];
      throw new Error(`Unexpected operation in read-only clock fixture: ${String(key)}`);
    },
  });
  const client = new QueryClient({ defaultOptions: { queries: {
    retry: false, staleTime: Infinity, gcTime: Infinity,
  } } });
  const source = process.env.MAWALL_ORDERS_SOURCE ||
    fileURLToPath(new URL("../../components/orders/OrdersCenter.tsx", import.meta.url));
  function ListProbe({ now, groups, onSelect }) {
    const ids = groups.flatMap(group => group.orders.map(order => order.id));
    React.useLayoutEffect(() => { commits.push({ now, ids }); });
    return React.createElement("div", null,
      React.createElement("button", { "data-select-first": true, onClick: () => ids[0] && onSelect?.(ids[0]) }, "select"),
      React.createElement("output", { "data-list-now": true }, String(now)),
      React.createElement("output", { "data-payload-ids": true }, JSON.stringify(ids)));
  }
  const stubs = {
    "@tanstack/react-query": { ...query, useQuery(options) {
      queryOptions.push({ key: options.queryKey, enabled: options.enabled });
      return query.useQuery(options);
    } },
    "../../lib/api": { api },
    "../../auth/permissions": { usePermissions: () => ({ can: () => false }) },
    "react-i18next": { useTranslation: () => ({ t: key => key }) },
    "../../app/use-effective-feature-flags": { useEffectiveFeatureFlags: () => ({}) },
    "../../lib/effective-feature-flags": { channelOrdersQueryPolicy: () => "mount" },
    "../../lib/alert-sound": { playAlertSound() {}, primeAlertSound() {} },
    "../../features/commerce/StorefrontInbox": { StorefrontInbox: noop },
    "../../features/commerce/StoreStatusPill": { StoreStatusPill: noop },
    "../documents/PrintButton": { PrintButton: noop },
    "../documents/PrintFeedWatchBadge": { PrintFeedWatchBadge: noop },
    // A porta leve do "Novo pedido" (08/11/2026): o modal e sob demanda.
    "../../features/novo-pedido/novo-pedido-door": {
      NovoPedidoModal: noop,
      HeldDraftsPopover: noop,
      prefetchNovoPedido() {},
      useDraftOwner: () => null,
      useHeldDrafts: () => ({ count: 0, discarded: null, undo() {} }),
    },
    "../../auth/use-auth": { useAuth: () => ({ user: null, token: null }) },
    "./OrderDetailPanel": { OrderDetailPanel: noop },
    "./OrdersDisclosure": { OrdersDisclosure: noop },
    "./OrdersMetrics": { OrdersMetrics: ({ now }) => React.createElement("output", { "data-metrics-now": true }, String(now)) },
    "./OrdersList": { OrdersList: ListProbe },
    "./OrdersToolbar": { OrdersToolbar: ({ filters, onChange, onRefresh, shortcuts }) => React.createElement("div", null,
      shortcuts ?? null,
      React.createElement("output", { "data-current-period": true }, filters.period),
      ...["today", "24h", "7d"].map(period => React.createElement("button", {
        key: period, "data-period": period, onClick: () => onChange({ period }),
      }, period)),
      React.createElement("button", { "data-refresh": true, onClick: onRefresh }, "refresh")) },
    "./use-origin-summaries": { useOriginSummaries: (_token, _range, summary) => ({
      ifoodSummary: summary, linkSummary: summary, houseSummary: summary,
    }) },
    "../remote-data/RemoteDataBoundary": { RemoteDataBoundary: ({ children }) => children },
    "../remote-data/use-online-status": { useOnlineStatus: () => true },
  };
  // Load pure production helpers from the actual tree, including when source
  // points at the immutable old component in an external staging directory.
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
  const { OrdersCenter } = loadComponent(source, stubs);
  const properties = {
    token: "synthetic-cookie", tables: [], canView: true,
    canCreate: false, canCancel: false, canReview: true,
    canSignalReady: false, canConfirmDelivery: false, canDispatch: false,
    realtimeActive: true, onOpenTable() {}, onGoToKitchen() {},
    onGoToBar() {}, onGoToBilling() {}, onRefreshOperation: async () => {},
  };
  let current = { hidden: false, visitToken };
  function CommitGate({ pending }) {
    if (pending) React.use(pending);
    return null;
  }
  function Host(value) {
    const activity = React.createElement(React.Activity, { mode: value.hidden ? "hidden" : "visible" },
      React.createElement(OrdersCenter, { ...properties, activationKey: value.visitToken }),
      profileCommits ? React.createElement(CommitGate, { pending: value.suspendAfterOrders }) : null);
    const observed = profileCommits
      ? React.createElement(React.Profiler, { id: "orders-clock", onRender(_id, phase) {
          profiles.push({ phase, hidden: value.hidden, now: commits.at(-1)?.now });
        } }, activity)
      : activity;
    const tree = React.createElement(QueryClientProvider, { client },
      profileCommits ? React.createElement(React.Suspense, { fallback: null }, observed) : observed);
    return strict ? React.createElement(React.StrictMode, null, tree) : tree;
  }
  let view, disposed = false;
  async function dispose() {
    if (disposed) return;
    disposed = true;
    if (view) await view.unmount();
    client.clear();
  }
  t.after(async () => {
    try { await dispose(); }
    finally {
      window.setInterval = saved.setInterval;
      window.clearInterval = saved.clearInterval;
      for (const [key, descriptor] of [["Date", saved.Date], ["ResizeObserver", saved.resize]]) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
  view = await mount(Host, current);
  const expectedDelay = deadline || (payloads && payloadStatus === "READY") ? 1_000 : 30_000;
  await waitFor(() => intervals.size === 1 && [...intervals.values()][0].delay === expectedDelay);
  await flush();
  return {
    view, client, reads, queryOptions, commits, profiles, intervals, dispose,
    setTime(value) { wallTime = value; },
    now: () => wallTime,
    root: () => view.element.querySelector(".orders-center"),
    displayed: () => Number(view.element.querySelector("[data-list-now]")?.textContent),
    metrics: () => Number(view.element.querySelector("[data-metrics-now]")?.textContent),
    ids: () => JSON.parse(view.element.querySelector("[data-payload-ids]")?.textContent ?? "[]"),
    holdReads() { holdReads = true; },
    async resolveReads() {
      holdReads = false;
      await act(async () => { for (const request of pendingReads.splice(0)) request.resolve(request.value); });
      await flush();
    },
    async setDeadline(value) {
      await act(async () => client.setQueryData(["channel-orders", "awaiting", "cursor-v1", "oldest", 100], {
        items: [], summary: { total: value ? 1 : 0, oldestCreatedAt: null },
      }));
      await flush();
    },
    async render(delta) { current = { ...current, ...delta }; await view.render(current); },
    async renderTransition(delta) {
      current = { ...current, ...delta };
      let pending;
      React.startTransition(() => { pending = view.render(current); });
      await pending;
    },
    async tick() {
      const active = [...intervals.values()];
      await act(async () => { for (const timer of active) timer.callback(); });
      await flush();
    },
    async period(value) { await click(view.element.querySelector(`[data-period="${value}"]`)); },
    async refresh() { await click(view.element.querySelector("[data-refresh]")); },
    async selectFirst() { await click(view.element.querySelector("[data-select-first]")); },
  };
}
