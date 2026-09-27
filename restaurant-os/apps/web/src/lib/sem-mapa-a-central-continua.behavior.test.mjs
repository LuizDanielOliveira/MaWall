import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * SEM MAPA, A CENTRAL CONTINUA (P40, 27/09/2026).
 *
 * A captura "mapa indisponivel" (`capture-delivery-evidence.mjs`, chunk do
 * motor bloqueado no Chromium) mostrou a Central INTEIRA virando a tela de
 * "modo seguro": a rejeicao do `lazy` do motor subia ate a fronteira da
 * aplicacao e levava a doca, a fila e o Recolher junto. Aqui o modulo do motor
 * falha ao carregar de verdade (o stub lanca na avaliacao) e a prova e o que o
 * operador ve: a fila segue, o lugar do mapa diz que ele esta indisponivel com
 * "Tentar carregar o mapa", a falha vai para a telemetria, e tentar de novo
 * sem o chunk nao derruba a tela nem entra em laco.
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
    "/components/delivery/MapboxDeliveryMap.tsx":
      "globalThis.__mapChunkAttempts = (globalThis.__mapChunkAttempts ?? 0) + 1; throw new Error('chunk do motor fora do ar');",
  },
});

const React = await import("react");
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
const { RoutesDeliveries } =
  await import("../components/delivery/RoutesDeliveries.tsx");
const { CLIENT_ERROR_EVENT } = await import("./client-error-telemetry.ts");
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
  const reports = [];
  dom.window.addEventListener(CLIENT_ERROR_EVENT, (event) =>
    reports.push(event.detail),
  );
  const data = snapshot();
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
      assert.equal(method, "deliveryMapSnapshot", `chamada inesperada: ${method}`);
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
  // React registra o erro capturado pela fronteira; o teste le a telemetria.
  const consoleError = console.error;
  console.error = () => {};
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  t.after(async () => {
    await React.act(async () => root.unmount());
    client.clear();
    dom.window.close();
    console.error = consoleError;
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const flush = () =>
    React.act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
  await React.act(async () =>
    root.render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(RoutesDeliveries, {
          token: "test-session",
          permissions: ["delivery.view"],
          realtimeActive: true,
        }),
      ),
    ),
  );
  await flush();
  await flush();
  return { document: dom.window.document, reports, flush };
}

test("o motor do mapa falha ao carregar: a fila segue e o lugar do mapa diz o que houve", async (t) => {
  const view = await mount(t);
  const page = view.document.querySelector(".rd-page");
  assert.ok(page, "a Central inteira caiu junto com o motor do mapa");
  assert.ok(
    view.document.querySelector('[data-delivery-id="pending-a"]'),
    "a fila sumiu sem o mapa",
  );
  const unavailable = view.document.querySelector(
    '[data-map-unavailable="true"] [role="alert"]',
  );
  assert.ok(unavailable, "o lugar do mapa nao diz que ele esta indisponivel");
  assert.match(unavailable.textContent, /Mapa indisponível agora/);
  assert.match(unavailable.textContent, /continuam funcionando pela lista/);
  assert.ok(
    view.reports.some((report) => report.surface === "delivery-map"),
    "a falha do motor nao chegou a telemetria",
  );

  const attempts = globalThis.__mapChunkAttempts;
  const retry = [...unavailable.querySelectorAll("button")].find(
    (button) => button.textContent === "Tentar carregar o mapa",
  );
  assert.ok(retry, "sem 'Tentar carregar o mapa'");
  await React.act(async () => retry.click());
  await view.flush();
  await view.flush();
  // O chunk continua fora: a tela nao cai nem entra em laco, e a fila segue.
  // Na segunda falha o aviso passa a oferecer a volta confiavel — recarregar
  // a tela (o Chromium guarda a falha do import() por endereco) — sem
  // recarregar por conta propria.
  assert.ok(view.document.querySelector(".rd-page"));
  assert.ok(view.document.querySelector('[data-delivery-id="pending-a"]'));
  const still = view.document.querySelector(
    '[data-map-unavailable="true"] [role="alert"]',
  );
  assert.ok(still);
  assert.match(still.textContent, /Ainda sem o mapa/);
  assert.ok(
    [...still.querySelectorAll("button")].some(
      (button) => button.textContent === "Recarregar a tela",
    ),
    "a segunda falha precisa oferecer recarregar a tela",
  );
  assert.ok(
    globalThis.__mapChunkAttempts <= attempts + 1,
    "tentar de novo virou laco de importacao",
  );
});
