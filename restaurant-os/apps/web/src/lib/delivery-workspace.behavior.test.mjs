import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__deliveryApi(method, args) });",
    "/ui/components/index.ts":
      "export function useToast() { return { push() {} }; }",
    "/app/use-effective-feature-flags.ts":
      "export function useEffectiveFeatureFlags() { return {}; }",
    "/lib/effective-feature-flags.js":
      "export function releaseCapabilityQueryPolicy() { return 'unavailable'; }",
    "/components/delivery/CourierOperationsModal.tsx": `import React from 'react';
      import { createPortal } from 'react-dom';
      import { useDialogLifecycle } from '../../ui/dialog-lifecycle.ts';
      globalThis.__courierModuleStarted?.();
      await globalThis.__courierModuleGate;
      export function CourierOperationsModal({ onClose }) {
        const ref = React.useRef(null);
        useDialogLifecycle(ref, onClose);
        return createPortal(React.createElement('section', {
          ref, role: 'dialog', tabIndex: -1, 'aria-label': 'Equipe carregada'
        }, React.createElement('button', { onClick: onClose }, 'Fechar equipe')), document.body);
      }`,
    "/components/delivery/IfoodDriverModal.tsx":
      "export function IfoodDriverModal() { return null; }",
    "/components/delivery/MapboxDeliveryMap.tsx": `
      import React from 'react';
      export const MapboxDeliveryMap = React.forwardRef(function Map(props, ref) {
        globalThis.__deliveryMapProps = props;
        React.useImperativeHandle(ref, () => ({ recenter() {} }));
        return React.createElement('div', { className: 'map-test-surface' },
          React.createElement('button', { type: 'button', onClick: () => props.onSelect('pending-a') }, 'Selecionar pino A'),
          React.createElement('button', { type: 'button', onClick: props.onClearSelection }, 'Limpar seleção no mapa'));
      });`,
  },
});

const React = await import("react");
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
const { RoutesDeliveries } =
  await import("../components/delivery/RoutesDeliveries.tsx");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
await initPtBrI18n();

function snapshot() {
  const now = new Date().toISOString();
  return {
    serverNow: now,
    liveTraffic: false,
    mapboxToken: "public-fixture-token",
    origin: {
      lat: -23.5,
      lng: -47.4,
      name: "Matriz",
      addressLabel: "Rua da loja",
    },
    deliveryConfig: { zones: [], maxKm: 10 },
    couriers: [
      {
        id: "courier-b",
        name: "Ana",
        status: "AVAILABLE",
        activeCount: 0,
        phone: null,
        position: null,
        lastPositionAt: null,
      },
    ],
    deliveries: [
      {
        id: "pending-a",
        version: 1,
        code: "A",
        customerName: "Cliente A",
        phone: null,
        addressLine: "Rua A",
        neighborhood: "Centro",
        lat: -23.51,
        lng: -47.41,
        items: [],
        totalCents: 2500,
        status: "PENDING",
        courierId: null,
        courierName: null,
        placedAt: now,
        dispatchedAt: null,
        deliveredAt: null,
        settledAt: null,
        returnedAt: null,
        arrivedAt: null,
        routeSeq: null,
        routeGeometry: null,
        routeDurationSec: null,
        returnGeometry: null,
        returnLate: false,
        paymentStatus: "PENDING",
        paymentMethod: null,
        changeCents: 0,
        deadlineAt: null,
        distanceMeters: null,
        etaMinutes: null,
        courierReportedDeliveredAt: null,
        courierReportedReturnAt: null,
        returnDueAt: null,
      },
    ],
    stats: {
      pending: 1,
      assigned: 0,
      dispatched: 0,
      deliveredToday: 0,
      awaitingSettlement: 0,
      awaitingReturn: 0,
      awaitingReturnLate: 0,
      pendingValueCents: 2500,
      avgTicketCents: 2500,
      feesTodayCents: 0,
    },
    intel: { batches: [], routes: [], late: [] },
  };
}

async function mount(t, storedPerspective = null, planning = false) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  const calls = [];
  if (storedPerspective !== null)
    dom.window.localStorage.setItem("rd-map-perspective", storedPerspective);
  const scrolls = [];
  const data = snapshot();
  if (planning) {
    data.deliveries[0].status = "ASSIGNED";
    data.deliveries[0].courierId = "courier-b";
    data.deliveries[0].courierName = "Ana";
    data.stats.pending = 0;
    data.stats.assigned = 1;
  }
  dom.window.matchMedia = (query) => ({
    matches: query.includes("max-width") || query.includes("reduced-motion"),
    addEventListener() {},
    removeEventListener() {},
  });
  const rect = (left, top, width, height) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {},
  });
  dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList.contains("rd-page")) return rect(0, 0, 390, 700);
    if (this.classList.contains("rd-panel")) {
      const open = this.closest(".rd-page")?.dataset.dock === "open";
      return rect(0, open ? 200 : 568, 390, open ? 500 : 132);
    }
    if (this.classList.contains("rd-dock-scroll"))
      return rect(0, 340, 390, 240);
    if (this.dataset.deliveryId) return rect(12, 610, 360, 90);
    return rect(0, 0, 0, 0);
  };
  dom.window.HTMLElement.prototype.scrollTo = function (options) {
    scrolls.push(options);
    this.scrollTop = options.top;
  };
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    CSS: { escape: (value) => String(value).replaceAll('"', '\\"') },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    IS_REACT_ACT_ENVIRONMENT: true,
    __deliveryMapProps: null,
    __deliveryApi: async (method, args) => {
      calls.push({ method, args });
      if (planning && method === "deliveryRouteOptions")
        return {
          deliveryId: args[1],
          computedAt: new Date().toISOString(),
          options: [
            {
              index: 0,
              label: "Rota de teste",
              geometry: [
                [-47.4, -23.5],
                [-47.41, -23.51],
              ],
              durationSec: 540,
              distanceMeters: 1800,
              source: "osrm",
              liveTraffic: false,
              congestion: "UNKNOWN",
              trafficDelaySec: null,
              deltaMinutes: 0,
            },
          ],
        };
      assert.equal(
        method,
        "deliveryMapSnapshot",
        "contextual interaction attempted an operational API mutation",
      );
      return data;
    },
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  t.after(async () => {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const flush = () =>
    React.act(async () => new Promise((resolve) => setTimeout(resolve, 35)));
  await React.act(async () =>
    root.render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(RoutesDeliveries, {
          token: "test-session",
          permissions: planning
            ? ["delivery.view", "delivery.dispatch"]
            : ["delivery.view"],
          realtimeActive: true,
        }),
      ),
    ),
  );
  await flush();
  return {
    document: dom.window.document,
    window: dom.window,
    data,
    client,
    calls,
    scrolls,
    flush,
    click: async (element) => {
      assert.ok(element, "missing interaction target");
      await React.act(async () => element.click());
      await flush();
    },
  };
}

test("selecionar pino revela pedido filtrado na doca móvel sem despachar nem roubar foco no refetch", async (t) => {
  const view = await mount(t);
  const closedFrame = globalThis.__deliveryMapProps.frame.bottom;
  const team = view.document.querySelector(".rd-team");
  await view.click(team.querySelector(":scope > summary"));
  assert.equal(team.open, true);
  await view.click(
    view.document.querySelector('.rd-courier[data-status="AVAILABLE"]'),
  );
  await view.click(
    view.document.querySelector('.rd-tab[data-tone="delivered"]'),
  );
  assert.equal(
    view.document.querySelector('[data-delivery-id="pending-a"]'),
    null,
  );
  await view.click(
    [...view.document.querySelectorAll("button")].find(
      (button) => button.textContent === "Selecionar pino A",
    ),
  );
  const selected = view.document.querySelector(
    '[data-delivery-id="pending-a"]',
  );
  assert.ok(selected?.classList.contains("is-sel"));
  assert.equal(view.document.querySelector(".rd-page").dataset.dock, "open");
  assert.equal(view.document.querySelector(".rd-active-filter"), null);
  assert.equal(view.document.activeElement, selected);
  assert.equal(view.scrolls.length, 1);
  assert.ok(globalThis.__deliveryMapProps.frame.bottom > closedFrame);
  const input = view.document.querySelector(".rd-triage-search input");
  await React.act(async () => input.focus());
  await React.act(async () =>
    view.client.setQueriesData(
      { queryKey: ["delivery", "map-snapshot"] },
      { ...view.data, serverNow: new Date().toISOString() },
    ),
  );
  await view.flush();
  assert.equal(
    view.document.activeElement,
    input,
    "snapshot refresh stole focus from the operator",
  );
  assert.equal(
    view.scrolls.length,
    1,
    "snapshot refresh repeated the contextual scroll",
  );
  await view.click(
    [...view.document.querySelectorAll("button")].find(
      (button) => button.textContent === "Limpar seleção no mapa",
    ),
  );
  assert.equal(view.document.querySelector(".rd-row.is-sel"), null);
  assert.ok(view.calls.every(({ method }) => method === "deliveryMapSnapshot"));
});

test("carregamento lento do modal pode ser cancelado e não reabre quando o chunk chega", async (t) => {
  let finishModule;
  let moduleStarted = false;
  globalThis.__courierModuleGate = new Promise((resolve) => {
    finishModule = resolve;
  });
  globalThis.__courierModuleStarted = () => {
    moduleStarted = true;
  };
  t.after(() => {
    finishModule();
    delete globalThis.__courierModuleGate;
    delete globalThis.__courierModuleStarted;
  });
  const view = await mount(t);
  assert.equal(
    moduleStarted,
    false,
    "the map must not load team operations on entry",
  );
  view.window.HTMLElement.prototype.getClientRects = function () {
    return [this.getBoundingClientRect()];
  };
  await view.click(view.document.querySelector(".rd-team > summary"));
  /* "Resumo" e "Cadastrar" sao acoes da barra da equipe desde 27/09/2026,
     nao fichas: a grade abaixo e so gente. Este operador so VE a entrega —
     "Cadastrar" nem aparece; o dialogo que ele abre e o do resumo. */
  const trigger = view.document.querySelector(
    ".rd-team .rd-couriers-head .rd-team-action",
  );
  assert.equal(trigger?.textContent.trim(), "Resumo");
  assert.equal(view.document.querySelector(".rd-team-register"), null);
  assert.equal(
    view.document.querySelector(
      ".rd-team .rd-fiches .rd-team-action, .rd-team .rd-fiches .is-new",
    ),
    null,
    "acao nenhuma disfarcada de entregador na grade",
  );
  trigger.focus();
  await view.click(trigger);
  assert.equal(moduleStarted, true);
  assert.ok(view.document.querySelector('[role="dialog"] [role="status"]'));
  await React.act(async () =>
    view.document.dispatchEvent(
      new view.window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
      }),
    ),
  );
  await view.flush();
  assert.equal(view.document.querySelector('[role="dialog"]'), null);
  assert.equal(view.document.activeElement, trigger);
  await React.act(async () => finishModule());
  await view.flush();
  assert.equal(view.document.querySelector('[role="dialog"]'), null);
  await view.click(trigger);
  assert.ok(view.document.querySelector('[aria-label="Equipe carregada"]'));
  await view.click(
    view.document.querySelector('[aria-label="Equipe carregada"] button'),
  );
  assert.equal(view.document.querySelector('[role="dialog"]'), null);
  assert.equal(view.document.activeElement, trigger);
});

test("Escape fecha opções e equipe devolvendo foco ao controle que abriu, sem mutações", async (t) => {
  const view = await mount(t);
  for (const selector of [".rd-map-options", ".rd-team"]) {
    const disclosure = view.document.querySelector(selector);
    const summary = disclosure.querySelector(":scope > summary");
    await view.click(summary);
    assert.equal(disclosure.open, true);
    summary.focus();
    await React.act(async () =>
      summary.dispatchEvent(
        new view.window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
        }),
      ),
    );
    assert.equal(disclosure.open, false);
    assert.equal(view.document.activeElement, summary);
  }
  assert.ok(view.calls.every(({ method }) => method === "deliveryMapSnapshot"));
});

test("perspectiva 3D é uma escolha lembrada, sem alterar pedidos ou o estilo Foco", async (t) => {
  const view = await mount(t);
  assert.equal(globalThis.__deliveryMapProps.perspective, "flat");
  const choices = view.document.querySelectorAll(".rd-map-perspective button");
  assert.equal(choices.length, 2);
  await view.click(choices[1]);
  assert.equal(globalThis.__deliveryMapProps.perspective, "tilted");
  assert.equal(globalThis.__deliveryMapProps.mapKind, "focus");
  assert.equal(
    view.document.querySelector(".rd-page").dataset.perspective,
    "tilted",
  );
  assert.equal(
    view.window.localStorage.getItem("rd-map-perspective"),
    "tilted",
  );
  assert.equal(choices[1].getAttribute("aria-pressed"), "true");
  await React.act(async () =>
    view.client.setQueriesData(
      { queryKey: ["delivery", "map-snapshot"] },
      { ...view.data, serverNow: new Date().toISOString() },
    ),
  );
  await view.flush();
  assert.equal(globalThis.__deliveryMapProps.perspective, "tilted");
  await view.click(choices[0]);
  assert.equal(globalThis.__deliveryMapProps.perspective, "flat");
  assert.equal(view.window.localStorage.getItem("rd-map-perspective"), "flat");
  assert.ok(view.calls.every(({ method }) => method === "deliveryMapSnapshot"));
});

test("preferência 3D retorna ao abrir a central", async (t) => {
  const view = await mount(t, "tilted");
  assert.equal(globalThis.__deliveryMapProps.perspective, "tilted");
  assert.equal(
    view.document
      .querySelectorAll(".rd-map-perspective button")[1]
      .getAttribute("aria-pressed"),
    "true",
  );
});

test("planejar substitui a doca, fecha opções e devolve foco sem despachar", async (t) => {
  const view = await mount(t, null, true);
  const disclosure = view.document.querySelector(".rd-map-options");
  await view.click(disclosure.querySelector("summary"));
  assert.equal(disclosure.open, true);
  const trigger = view.document.querySelector(".rd-row .rd-btn-act");
  assert.ok(trigger, "assigned delivery must expose route planning");
  trigger.focus();
  // JSDOM does not implement CSS visibility blur. Chrome moves focus away
  // when the dock becomes hidden, before the planner's layout effect runs.
  const activeElement = Object.getOwnPropertyDescriptor(
    view.window.Document.prototype,
    "activeElement",
  ).get;
  Object.defineProperty(view.document, "activeElement", {
    configurable: true,
    get() {
      const active = activeElement.call(view.document);
      return active === trigger &&
        view.document.querySelector('.rd-page[data-planning="true"]')
        ? view.document.body
        : active;
    },
  });
  t.after(() => delete view.document.activeElement);
  await view.click(trigger);
  const page = view.document.querySelector(".rd-page");
  const planner = view.document.querySelector(".rd-route-planner");
  assert.ok(planner);
  assert.equal(page.dataset.planning, "true");
  assert.equal(page.dataset.dock, "open");
  assert.equal(disclosure.open, false);
  assert.equal(view.document.activeElement, planner);
  assert.ok(
    view.document.querySelector(".rd-panel"),
    "measured dock must remain mounted",
  );
  assert.ok(planner.querySelector('.rd-route-options [aria-checked="true"]'));
  await React.act(async () =>
    planner.dispatchEvent(
      new view.window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
      }),
    ),
  );
  await view.flush();
  assert.equal(view.document.querySelector(".rd-route-planner"), null);
  assert.equal(page.dataset.planning, undefined);
  assert.equal(view.document.activeElement, trigger);
  assert.ok(view.calls.some(({ method }) => method === "deliveryRouteOptions"));
  assert.ok(
    view.calls.every(({ method }) =>
      ["deliveryMapSnapshot", "deliveryRouteOptions"].includes(method),
    ),
  );
});
