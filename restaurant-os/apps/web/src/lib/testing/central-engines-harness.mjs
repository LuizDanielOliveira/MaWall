import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { toGeometryRefs } from "./geometry-refs.mjs";
import { initPtBrI18n, registerTsxHooks } from "./mount-tsx.mjs";

/**
 * A CENTRAL COM OS DOIS MOTORES DE VERDADE, NUMA JANELA SO
 * (Entregas V3, incremento 7 — V3-PER05, PER07, PER08, PER10).
 *
 * `central-dispatch-harness.mjs` dubla o motor do mapa (prova o que viaja).
 * Aqui o `RoutesDeliveries.tsx` real monta o `MapboxDeliveryMap.tsx` real,
 * com o carregador real (`mapbox-gl-loader.ts`) — o SDK e o que o teste pos
 * em `window.mapboxgl` (`fake-mapbox-gl.mjs`), ou nada, para o `<script>` do
 * CDN ficar pendurado como num proxy que nao responde — e cai no
 * `LeafletDeliveryMap.tsx` real (Leaflet no jsdom) quando o Mapbox desiste.
 *
 * UMA JANELA POR SESSAO, VARIAS MONTAGENS. Ciclo de abrir e fechar so prova
 * vazamento se o que sobra de um ciclo e contado no mesmo documento. A
 * sessao conta, na janela e no documento:
 *  - listeners por tipo (`addEventListener` menos `removeEventListener`), e
 *    os de `matchMedia`;
 *  - timers e intervalos pendentes da janela (com o callback, para o teste
 *    disparar um prazo AGORA em vez de esperar 10 s);
 *  - quadros (`requestAnimationFrame`) pendentes;
 *  - `ResizeObserver` e `MutationObserver` vivos;
 *  - `Worker` criados e contextos de canvas pedidos;
 *  - nos no `body` e no `head`.
 *
 * O servidor e dublado no `fetch` (o `api.ts` real): `GET
 * /delivery/map-snapshot` devolve o instantaneo da sessao; o resto responde
 * pelo `route` do teste ou 404 nomeado. Cada requisicao fica gravada.
 *
 * `geometryRefs: true` (V2-P23) liga o modo por referencia do servidor: o
 * instantaneo pedido com `?geometry=ref` vem com as pernas por referencia e
 * `GET /delivery/map-geometry` responde as coordenadas (`geometry-refs.mjs`).
 * Desligado (o padrao), o servidor ignora o parametro e manda o inteiro.
 */
const BASE_STUBS = {
  "/lib/config.ts":
    "export const config = { apiUrl: 'https://api.mawall.test/api', realtimeUrl: 'https://api.mawall.test/realtime' };",
  "/ui/components/index.ts":
    "export function useToast() { return { push() {}, success() {}, danger(message) { globalThis.__toasts?.push(message); }, info() {} }; }",
  "/app/use-effective-feature-flags.ts":
    "export function useEffectiveFeatureFlags() { return {}; }",
  "/lib/effective-feature-flags.js":
    "export function releaseCapabilityQueryPolicy() { return 'unavailable'; }",
  "/components/delivery/CourierOperationsModal.tsx":
    "export function CourierOperationsModal() { return null; }",
  "/components/delivery/IfoodDriverModal.tsx":
    "export function IfoodDriverModal() { return null; }",
  "/components/delivery/SinapseDepartureCard.tsx":
    "export function SinapseDepartureCard() { return null; }",
  // O motor Mapbox le as cores do mapa de um JSON (o Vite importa JSON como
  // modulo; o Node exige o atributo `type: json`): o mesmo conteudo, como ESM.
  "/design-system/v2/map-colors.json": `export default ${readFileSync(
    new URL("../../design-system/v2/map-colors.json", import.meta.url),
    "utf8",
  )};`,
};

export const text = (element) =>
  (element?.textContent ?? "")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function loadCentralWithEngines({ stubs = {} } = {}) {
  registerTsxHooks({ stubs: { ...BASE_STUBS, ...stubs } });
  const React = await import("react");
  // O TanStack decide `isServer` NA CARGA do modulo (ver
  // central-dispatch-harness): uma janela de boot so para isso.
  const bootWindow = new JSDOM("", { url: "https://mawall.test/" }).window;
  globalThis.window = bootWindow;
  const { QueryClient, QueryClientProvider } = await import(
    "@tanstack/react-query"
  );
  delete globalThis.window;
  bootWindow.close();

  /**
   * Abre a janela da sessao e instala os contadores. Os modulos da Central e
   * dos motores so sao importados depois (o Leaflet le `window` na carga).
   */
  async function openSession(
    t,
    { snapshot, route = () => null, geometryRefs = false } = {},
  ) {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', {
      url: "https://mawall.test/app/delivery",
      pretendToBeVisual: true,
    });
    const win = dom.window;
    const doc = win.document;
    const counts = {
      listeners: new Map(),
      media: 0,
      workers: 0,
      contexts: new Map(),
      observers: { resize: new Set(), mutation: 0 },
    };
    const bump = (map, key, delta) =>
      map.set(key, (map.get(key) ?? 0) + delta);
    for (const [label, target] of [
      ["window", win],
      ["document", doc],
    ]) {
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      target.addEventListener = (type, fn, options) => {
        bump(counts.listeners, `${label}:${type}`, 1);
        return add(type, fn, options);
      };
      target.removeEventListener = (type, fn, options) => {
        bump(counts.listeners, `${label}:${type}`, -1);
        return remove(type, fn, options);
      };
    }
    // Preferencias do sistema: movimento reduzido LIGADO (o laco das motos
    // anda por timer de 1 s, que o teste controla), e cada listener contado.
    const mediaState = { reducedMotion: true };
    win.matchMedia = (query) => ({
      get matches() {
        return query.includes("reduced-motion") && mediaState.reducedMotion;
      },
      media: query,
      addEventListener() {
        counts.media += 1;
      },
      removeEventListener() {
        counts.media -= 1;
      },
    });
    win.HTMLElement.prototype.scrollTo = function () {};
    win.HTMLElement.prototype.scrollIntoView = function () {};
    // O jsdom nao faz layout: sem area o motor trata o mapa como oculto.
    Object.defineProperty(win.HTMLElement.prototype, "clientWidth", {
      get: () => 1024,
      configurable: true,
    });
    Object.defineProperty(win.HTMLElement.prototype, "clientHeight", {
      get: () => 700,
      configurable: true,
    });
    // Canvas: o Leaflet pinta os pinos leves em 2D; o jsdom nao desenha.
    win.HTMLCanvasElement.prototype.getContext = function (kind) {
      bump(counts.contexts, String(kind), 1);
      return new Proxy(
        {},
        {
          get: (target, key) =>
            key in target ? target[key] : () => ({ width: 0 }),
          set: (target, key, value) => {
            target[key] = value;
            return true;
          },
        },
      );
    };
    win.Worker = class {
      constructor() {
        counts.workers += 1;
      }
      terminate() {}
      postMessage() {}
    };
    // Timers da janela: pendentes com o callback. `hold` segura os que
    // vencerem (o laco das motos, o tique do relogio) ate `release`: a conta
    // de um evento nao pega trabalho que so aconteceu porque o tempo passou.
    const timers = new Map();
    const held = { on: false, queue: [] };
    const guarded = (run) => {
      if (held.on) held.queue.push(run);
      else run();
    };
    const realSetTimeout = win.setTimeout.bind(win);
    const realClearTimeout = win.clearTimeout.bind(win);
    const realSetInterval = win.setInterval.bind(win);
    const realClearInterval = win.clearInterval.bind(win);
    win.setTimeout = (callback, delay, ...args) => {
      const id = realSetTimeout(
        (...inner) => {
          timers.delete(id);
          guarded(() => callback(...inner));
        },
        delay,
        ...args,
      );
      timers.set(id, { id, kind: "timeout", delay, callback });
      return id;
    };
    win.clearTimeout = (id) => {
      timers.delete(id);
      return realClearTimeout(id);
    };
    win.setInterval = (callback, delay, ...args) => {
      // Um tique segurado nao se acumula: o relogio volta a andar no seguinte.
      const id = realSetInterval(
        (...inner) => {
          if (!held.on) callback(...inner);
        },
        delay,
        ...args,
      );
      timers.set(id, { id, kind: "interval", delay, callback });
      return id;
    };
    win.clearInterval = (id) => {
      timers.delete(id);
      return realClearInterval(id);
    };
    const frames = new Map();
    const realRaf = win.requestAnimationFrame.bind(win);
    const realCaf = win.cancelAnimationFrame.bind(win);
    win.requestAnimationFrame = (callback) => {
      const id = realRaf((time) => {
        frames.delete(id);
        callback(time);
      });
      frames.set(id, callback);
      return id;
    };
    win.cancelAnimationFrame = (id) => {
      frames.delete(id);
      return realCaf(id);
    };
    class CountedResizeObserver {
      constructor(callback) {
        this.callback = callback;
      }
      observe() {
        counts.observers.resize.add(this);
      }
      unobserve() {}
      disconnect() {
        counts.observers.resize.delete(this);
      }
    }
    const MO = win.MutationObserver;
    const moObserve = MO.prototype.observe;
    const moDisconnect = MO.prototype.disconnect;
    const liveMutation = new Set();
    MO.prototype.observe = function (...args) {
      liveMutation.add(this);
      return moObserve.apply(this, args);
    };
    MO.prototype.disconnect = function (...args) {
      liveMutation.delete(this);
      return moDisconnect.apply(this, args);
    };

    const requests = [];
    const toasts = [];
    const session = {
      snapshot,
      route,
    };
    const globals = {
      window: win,
      document: doc,
      navigator: win.navigator,
      HTMLElement: win.HTMLElement,
      HTMLInputElement: win.HTMLInputElement,
      Element: win.Element,
      Node: win.Node,
      Event: win.Event,
      CustomEvent: win.CustomEvent,
      KeyboardEvent: win.KeyboardEvent,
      MouseEvent: win.MouseEvent,
      MutationObserver: MO,
      getComputedStyle: win.getComputedStyle.bind(win),
      requestAnimationFrame: win.requestAnimationFrame,
      cancelAnimationFrame: win.cancelAnimationFrame,
      CSS: { escape: (value) => String(value).replaceAll('"', '\\"') },
      ResizeObserver: CountedResizeObserver,
      IS_REACT_ACT_ENVIRONMENT: true,
      __toasts: toasts,
      fetch: async (input, init = {}) => {
        const url = new URL(String(input));
        const request = {
          method: String(init.method ?? "GET").toUpperCase(),
          path: url.pathname.replace(/^\/api/, ""),
          search: url.search,
          body: init.body === undefined ? undefined : JSON.parse(init.body),
        };
        requests.push(request);
        const byRef = geometryRefs && request.method === "GET";
        if (
          request.method === "GET" &&
          request.path === "/delivery/map-snapshot"
        )
          return json(
            structuredClone(
              byRef && url.searchParams.get("geometry") === "ref"
                ? toGeometryRefs(session.snapshot).snapshot
                : session.snapshot,
            ),
          );
        if (byRef && request.path === "/delivery/map-geometry") {
          const { lines } = toGeometryRefs(session.snapshot);
          return json(
            Object.fromEntries(
              url.searchParams
                .get("refs")
                .split(",")
                .filter((ref) => ref in lines)
                .map((ref) => [ref, lines[ref]]),
            ),
          );
        }
        const answer = await session.route(request);
        if (answer) return answer;
        return json({ code: "NOT_IN_SCRIPT", message: "fora do roteiro" }, 404);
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
    const { RoutesDeliveries } = await import(
      "../../components/delivery/RoutesDeliveries.tsx"
    );
    const { configureFormatting } = await import("../../ui/formatters.ts");
    configureFormatting({
      locale: "pt-BR",
      currency: "BRL",
      timeZone: "America/Sao_Paulo",
    });
    await initPtBrI18n();
    const { createRoot } = await import("react-dom/client");

    const wait = (ms) =>
      React.act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
    const flush = () => wait(35);
    let mounted = null;
    t.after(async () => {
      if (mounted) await mounted.unmount();
      win.close();
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    });

    /** Monta a Central (uma por vez), espera o instantaneo chegar. */
    async function mount({ permissions, props = {} } = {}) {
      assert.equal(mounted, null, "a Central anterior ainda esta montada");
      const container = doc.getElementById("root");
      const client = new QueryClient({
        defaultOptions: {
          queries: { retry: false, gcTime: 0 },
          mutations: { retry: false, gcTime: 0 },
        },
      });
      const root = createRoot(container);
      await React.act(async () =>
        root.render(
          React.createElement(
            QueryClientProvider,
            { client },
            React.createElement(RoutesDeliveries, {
              token: "test-session",
              permissions,
              realtimeActive: true,
              ...props,
            }),
          ),
        ),
      );
      await flush();
      await flush();
      const view = {
        client,
        $: (selector) => doc.querySelector(selector),
        $$: (selector) => [...doc.querySelectorAll(selector)],
        async unmount() {
          await React.act(async () => root.unmount());
          client.clear();
          mounted = null;
          await flush();
        },
      };
      mounted = view;
      return view;
    }

    return {
      React,
      window: win,
      document: doc,
      requests,
      toasts,
      mediaState,
      session,
      wait,
      flush,
      mount,
      $: (selector) => doc.querySelector(selector),
      $$: (selector) => [...doc.querySelectorAll(selector)],
      /** Espera ate a condicao valer (import() e parte do catalogo em voo). */
      async until(condition, label, timeoutMs = 5_000) {
        const started = Date.now();
        while (!condition()) {
          assert.ok(
            Date.now() - started < timeoutMs,
            `esperei demais: ${label}`,
          );
          await wait(20);
        }
      },
      async click(element) {
        assert.ok(element, "alvo de interacao ausente");
        await React.act(async () => element.click());
        await flush();
      },
      /** Os timers da janela pendentes agora. */
      pendingTimers: () => [...timers.values()],
      /** Dispara AGORA os timers que casam (o prazo de 10 s, por exemplo). */
      async fireTimers(predicate) {
        const due = [...timers.values()].filter(predicate);
        await React.act(async () => {
          for (const entry of due) {
            if (entry.kind === "timeout") win.clearTimeout(entry.id);
            entry.callback();
          }
        });
        await flush();
        return due.length;
      },
      pendingFrames: () => frames.size,
      /** Segura os timers da janela que vencerem ate `releaseTimers`. */
      holdTimers() {
        held.on = true;
      },
      async releaseTimers() {
        held.on = false;
        const due = held.queue.splice(0);
        await React.act(async () => {
          for (const run of due) run();
        });
        await flush();
      },
      /** O que sobra na janela: listeners por tipo, timers, quadros, observadores. */
      residue() {
        return {
          listeners: [...counts.listeners.entries()]
            .filter(([, count]) => count !== 0)
            .sort(([a], [b]) => a.localeCompare(b)),
          media: counts.media,
          timers: [...timers.values()].map(
            (entry) => `${entry.kind}:${entry.delay}`,
          ),
          frames: frames.size,
          resizeObservers: counts.observers.resize.size,
          mutationObservers: liveMutation.size,
          workers: counts.workers,
          bodyNodes: doc.body.getElementsByTagName("*").length,
          headNodes: doc.head.children.length,
        };
      },
      counts,
    };
  }

  return { React, openSession };
}
