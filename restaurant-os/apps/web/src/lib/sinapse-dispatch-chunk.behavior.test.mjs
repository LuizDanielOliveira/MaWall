import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * O CHUNK DA CONFIRMACAO NAO CHEGOU (Entregas V3 8.7).
 *
 * "Despachar esta corrida" busca o painel de confirmacao por `import()` no
 * toque. Se o chunk falha (rede caiu, deploy trocou os arquivos), o cartao
 * nao cai para a fronteira da aplicacao e nao despacha nada: diz "Nao deu
 * para abrir a confirmacao", o botao continua, e tocar de novo tenta de novo.
 * Aqui o modulo do painel e trocado por um que falha ao carregar — o cartao
 * real, com i18n pt-BR real, e a API stubada que grava cada chamada.
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__chunkApi(method, args) }); export const apiFetch = (...args) => globalThis.__chunkApi('apiFetch', args); export const newIdempotencyKey = () => 'gesto';",
    "/app/use-effective-feature-flags.ts":
      "export function useEffectiveFeatureFlags() { return { status: 'ready', flags: {}, releaseCapabilitiesKnown: true, releaseCapabilities: { DELIVERY_ENABLED: true, COURIER_LINK: false } }; }",
    // O chunk que nao chega: avaliar o modulo lanca, e o `import()` rejeita.
    "/components/delivery/SinapseDispatchDialog.tsx":
      "globalThis.__chunkLoads = (globalThis.__chunkLoads ?? 0) + 1; throw new Error('chunk da confirmacao indisponivel');",
  },
});

const React = await import("react");
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
const { SinapseDepartureCard } =
  await import("../components/delivery/SinapseDepartureCard.tsx");
await initPtBrI18n();

const NOW = Date.now();
const iso = (minutes) => new Date(NOW + minutes * 60_000).toISOString();
const text = (element) =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const DATA = {
  mode: "ASSIST",
  basedOnNow: iso(0),
  computedAt: iso(0),
  expiresAt: iso(5),
  decisionId: "dec-1",
  plan: {
    id: "plan-1",
    status: "FEASIBLE",
    runs: [
      {
        courierId: "courier-a",
        departAt: iso(0),
        returnAt: iso(30),
        totalTravelSec: 900,
        totalLateSec: 0,
        loadUnits: 2,
        reasons: [],
        stops: [
          {
            id: "s1",
            sequence: 1,
            arriveAt: iso(8),
            departAt: iso(9),
            waitSec: 0,
            lateSec: 0,
            travelSecFromPrev: 480,
            metersFromPrev: 2100,
          },
        ],
      },
    ],
    unassigned: [],
    violations: [],
    dataQuality: {
      matrixSource: "estimate",
      missingArcs: 0,
      stopsWithoutReadyAt: 0,
      stopsWithoutPromise: 0,
    },
  },
  suggestion: {
    kind: "DEPART_NOW",
    courierId: "courier-a",
    stopIds: ["s1"],
    departAt: iso(0),
    waitingForStopIds: [],
    reasons: [],
    applicable: true,
    blockers: [],
  },
  stops: [
    {
      id: "s1",
      readyAt: iso(-3),
      readyBasis: "observed",
      promisedAt: iso(20),
      quality: "HIGH",
    },
  ],
  missing: [],
};

test("o chunk da confirmacao falha: a frase no cartao, nada enviado, o botao continua e tentar de novo busca de novo", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/delivery",
    pretendToBeVisual: true,
  });
  const calls = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
    __chunkApi: async (method, args) => {
      calls.push(method);
      if (method === "sinapseDepartures") return DATA;
      throw new Error(`chamada de API inesperada no teste: ${method}`);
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
        React.createElement(SinapseDepartureCard, {
          token: "test-session",
          snapshot: {
            deliveries: [{ id: "s1", code: "1001", customerName: "Cliente" }],
            couriers: [{ id: "courier-a", name: "Ana" }],
          },
          snapshotUpdatedAt: NOW,
          onPrepare: () => undefined,
        }),
      ),
    ),
  );
  await flush();
  const document = dom.window.document;
  const dispatchButton = () =>
    [...document.querySelectorAll("button")].find(
      (button) => text(button) === "Despachar esta corrida",
    );
  const click = async (element) => {
    assert.ok(element, "o botao nao existe");
    await React.act(async () => element.click());
    await flush();
  };

  await click(dispatchButton());
  assert.equal(globalThis.__chunkLoads, 1, "o chunk foi pedido no toque");
  const alert = document.querySelector(".rd-sinapse-action-error");
  assert.ok(alert, "a falha e dita no cartao");
  assert.equal(alert.getAttribute("role"), "alert");
  assert.equal(text(alert), "Não deu para abrir a confirmação. Tente de novo.");
  assert.equal(document.querySelector(".rd-sinapse-dispatch"), null);
  assert.ok(dispatchButton(), "o botao continua");
  assert.equal(dispatchButton().disabled, false);
  assert.ok(document.querySelector(".rd-sinapse"), "o cartao continua");

  // Tentar de novo e buscar de novo (o modulo falha outra vez aqui).
  await click(dispatchButton());
  assert.ok(document.querySelector(".rd-sinapse-action-error"));
  // Nenhuma escrita: nem aplicacao, nem decisao, nem atribuicao.
  assert.deepEqual([...new Set(calls)], ["sinapseDepartures"], calls.join(","));
});
