import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * O CLIQUE NO VALOR SELECIONA O CARTAO (defeito achado na auditoria de testes,
 * item 12, fase 2, 11/10/2026).
 *
 * O conserto de 18/09 ("eu fico clicando no card e nada muda") trocou a
 * parada incondicional do `.rd-row-actions` por `paraSoNoBotao`, que para o
 * evento so quando ele nasce de algo interativo, procurado com
 * `closest('button, a, ..., [role="button"]')`. Mas o proprio cartao e
 * `role="button"`: subindo do texto do valor, o `closest` chegava nele e a
 * parada voltava a valer para todo clique. A Central real, montada aqui com
 * a fila (pendente) e a pilha (atribuida), clica no VALOR e cobra a selecao;
 * e apertar o botao continua sem selecionar a linha por baixo.
 */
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
    "/components/delivery/CourierOperationsModal.tsx":
      "export function CourierOperationsModal() { return null; }",
    "/components/delivery/IfoodDriverModal.tsx":
      "export function IfoodDriverModal() { return null; }",
    "/components/delivery/MapboxDeliveryMap.tsx": `
      import React from 'react';
      export const MapboxDeliveryMap = React.forwardRef(function Map(_props, ref) {
        React.useImperativeHandle(ref, () => ({ recenter() {} }));
        return null;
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

function delivery(now, overrides) {
  return {
    version: 1,
    phone: null,
    addressLine: "Rua A",
    neighborhood: "Centro",
    lat: -23.51,
    lng: -47.41,
    items: [],
    totalCents: 4800,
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
    ...overrides,
  };
}

function snapshot() {
  const now = new Date().toISOString();
  const courier = (id, name, photoUrl, activeCount) => ({
    id,
    name,
    photoUrl,
    status: "AVAILABLE",
    activeCount,
    phone: null,
    position: null,
    lastPositionAt: null,
  });
  return {
    serverNow: now,
    liveTraffic: false,
    mapboxToken: "public-fixture-token",
    origin: { lat: -23.5, lng: -47.4, name: "Matriz", addressLabel: "Rua da loja" },
    deliveryConfig: { zones: [], maxKm: 10 },
    couriers: [
      courier("courier-ana", "Ana Souza", "https://fotos.example/ana.jpg", 1),
      courier("courier-bia", "Bia Lima", null, 0),
    ],
    deliveries: [
      delivery(now, { id: "pending-a", code: "A", customerName: "Cliente A", status: "PENDING" }),
      delivery(now, {
        id: "assigned-b",
        code: "B",
        customerName: "Cliente B",
        status: "ASSIGNED",
        courierId: "courier-ana",
        courierName: "Ana Souza",
        totalCents: 3600,
      }),
    ],
    stats: {
      pending: 1,
      assigned: 1,
      dispatched: 0,
      deliveredToday: 0,
      awaitingSettlement: 0,
      awaitingReturn: 0,
      awaitingReturnLate: 0,
      pendingValueCents: 8400,
      avgTicketCents: 4200,
      feesTodayCents: 0,
    },
    intel: { batches: [], routes: [], late: [] },
  };
}

async function mount(t) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  dom.window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  const data = snapshot();
  const calls = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    CustomEvent: dom.window.CustomEvent,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    CSS: { escape: (value) => String(value).replaceAll('"', '\\"') },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    IS_REACT_ACT_ENVIRONMENT: true,
    __deliveryApi: async (method) => {
      calls.push(method);
      if (method === "deliveryMapSnapshot") return data;
      return [];
    },
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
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
  const flush = () => React.act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
  await React.act(async () =>
    root.render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(RoutesDeliveries, {
          token: "test-session",
          permissions: ["delivery.view", "delivery.assign", "delivery.dispatch", "delivery.cancel"],
          realtimeActive: true,
        }),
      ),
    ),
  );
  await flush();
  await flush();
  const doc = dom.window.document;
  const row = (id) => doc.querySelector(`[data-delivery-id="${id}"]`);
  // Clique de verdade: pointerdown e click nascem no alvo e sobem a arvore.
  const press = async (element) => {
    await React.act(async () => {
      element.dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      element.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await flush();
  };
  return { doc, row, press, flush, calls, window: dom.window };
}

const selected = (row) => row.getAttribute("aria-pressed") === "true";

test("clicar no VALOR, texto puro no canto das acoes, seleciona o cartao — nas duas familias", async (t) => {
  const view = await mount(t);
  for (const id of ["pending-a", "assigned-b"]) {
    const card = view.row(id);
    assert.ok(card, `o cartao ${id} existe`);
    assert.equal(selected(card), false);
    const money = card.querySelector(".rd-row-actions .rd-row-money b");
    assert.ok(money, "o valor mora no conteiner de acoes");
    await view.press(money);
    assert.equal(selected(view.row(id)), true, `clicar no valor de ${id} nao selecionou o cartao`);
  }
});

test("apertar o botao do cartao nao seleciona a linha por baixo (brasa so no botao)", async (t) => {
  const view = await mount(t);
  const pending = view.row("pending-a");
  const assign = pending.querySelector(".rd-row-actions .rd-btn-act");
  assert.ok(assign, "a fila tem Atribuir");
  // O icone DENTRO do botao tambem e o botao.
  await view.press(assign.querySelector(".rd-btn-av") ?? assign);
  assert.equal(selected(view.row("pending-a")), false, "Atribuir acendeu a linha tambem");
  // A brasa do toque acende no botao, e so nele.
  assert.equal(view.row("pending-a").querySelector(".rd-btn-act").classList.contains("is-pressed"), true);
  assert.equal(view.row("pending-a").classList.contains("is-pressed"), false, "brasa dupla: botao e linha");
  assert.equal(
    view.row("pending-a").querySelector(".rd-btn-act").getAttribute("aria-expanded"),
    "true",
    "o botao respondeu",
  );
});
