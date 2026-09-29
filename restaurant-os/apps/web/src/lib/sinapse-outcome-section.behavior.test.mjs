import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * OS RESULTADOS DA SINAPSE NO PAINEL, MONTADOS DE VERDADE (Entregas V3 8.8).
 *
 * O `SinapseArrivalPanel` real, com jsdom, i18n pt-BR real e `apiFetch`
 * stubado por caminho (a configuracao, a qualidade, os entregadores e o
 * resumo). Cada caso e o que a pessoa ve:
 *
 *  - abrir o painel NAO pede resultado nenhum: so o cabecalho e "Ver os
 *    resultados"; o chunk da secao e o texto dela chegam no toque;
 *  - o resumo: quantas sugestoes, o que foi feito, o erro por base e por
 *    fonte em minutos com sinal, a faixa P80 como "N de M" e as paradas —
 *    nenhum percentual, nenhuma economia, nenhum id;
 *  - trocar o periodo pede OUTRA janela; periodo vazio diz que esta vazio;
 *    erro de leitura tem "Tentar de novo".
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const apiFetch = (...args) => globalThis.__outcomeApi(...args); export const api = {};",
    "/auth/use-auth.ts":
      "export function useAuth() { return { user: { permissions: ['delivery.view'] } }; }",
  },
});

const React = await import("react");
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
const { SinapseArrivalPanel } =
  await import("../components/settings/SinapseArrivalPanel.tsx");
const i18n = await initPtBrI18n();
const { default: ptBRSinapseConfig } =
  await import("../i18n/locales/parts/pt-BR.sinapseConfig.ts");
i18n.addResourceBundle("pt-BR", "translation", ptBRSinapseConfig, true, true);

const text = (element) =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const RULES = {
  waitAtStoreForReadyMaxSec: 900,
  serviceSec: 180,
  pickupSlackSec: 120,
  returnToStore: true,
  stationParallelism: 2,
  prepFallbackMinutes: 15,
  estimateSpeedKmh: 25,
  defaultCapacityUnits: 6,
  defaultMaxStops: 4,
  qualityLimitPolicy: "WARN",
  loadCompatibilityPolicy: "WARN",
  matrixProvider: "OFF",
  matrixDailyElementBudget: 0,
};

const CONFIG = {
  revision: 3,
  source: "BRANCH",
  mode: {
    effective: "ASSIST",
    limitedBy: null,
    env: "ASSIST",
    tenantAssist: true,
    branch: "ASSIST",
    ceiling: "ASSIST",
    ceilingLimitedBy: null,
  },
  rules: RULES,
  defaults: RULES,
  matrix: null,
  updatedAt: null,
};

const band = (n, p50Sec, p90Sec) => ({ n, p50Sec, p90Sec });

function summary(over = {}) {
  return {
    from: "2026-09-21T20:00:00.000Z",
    to: "2026-09-28T20:00:00.000Z",
    truncated: false,
    decisions: 3,
    final: 2,
    open: 1,
    followed: {
      APPLIED: 1,
      MANUAL_SAME: 1,
      MANUAL_DIFFERENT: 0,
      NOT_DISPATCHED: 1,
      UNKNOWN: 0,
    },
    readyErrorByBasis: {
      observed: band(2, 0, 60),
      forecast: band(3, 180, 540),
      unknown: band(0, null, null),
    },
    arriveErrorByMatrixSource: {
      estimate: band(4, -120, 300),
      provider: band(2, 60, 60),
    },
    departError: band(2, 60, 120),
    p80: { covered: 2, total: 3, rate: 0.667 },
    stops: {
      total: 6,
      deliveredWithPhysicalTime: 3,
      physicalTimeUnknown: 1,
      cancelled: 1,
      notDispatched: 1,
    },
    ...over,
  };
}

async function mount(t, { outcomes = async () => summary() } = {}) {
  const dom = new JSDOM('<div id="root"></div>', {
    url: "https://mawall.test/app/settings",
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
    __outcomeApi: async (path, options) => {
      calls.push(path);
      if (path === "/delivery/sinapse/config") return CONFIG;
      if (path === "/delivery/sinapse/quality") {
        return {
          packaging: [],
          rules: [],
          targets: { categories: [], products: [], truncated: false },
        };
      }
      if (path === "/delivery/couriers") return [];
      if (path.startsWith("/delivery/sinapse/outcomes/summary")) {
        return outcomes(path, options);
      }
      throw new Error(`chamada inesperada no teste: ${path}`);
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
        React.createElement(SinapseArrivalPanel, { token: "test-session" }),
      ),
    ),
  );
  await flush();
  const document = dom.window.document;
  return {
    document,
    calls,
    flush,
    $: (selector) => document.querySelector(selector),
    $$: (selector) => [...document.querySelectorAll(selector)],
    buttonNamed: (label) =>
      [...document.querySelectorAll("button")].find(
        (button) => text(button) === label,
      ),
    click: async (element) => {
      assert.ok(element, "elemento para clicar nao existe");
      await React.act(async () => element.click());
      await flush();
    },
  };
}

const summaryCalls = (view) =>
  view.calls.filter((path) => path.startsWith("/delivery/sinapse/outcomes"));

test("8.8: abrir o painel nao pede resultado nenhum — so o cabecalho e 'Ver os resultados'", async (t) => {
  const view = await mount(t);
  const heading = view.$("#sinapse-outcomes-title");
  assert.equal(text(heading), "Resultados");
  assert.ok(view.buttonNamed("Ver os resultados"));
  assert.deepEqual(summaryCalls(view), [], "nenhum resumo antes do toque");
  assert.equal(view.$(".sinapse-outcome"), null);
});

test("8.8: no toque chega a secao; o resumo e so agregado — minutos com sinal, P80 'N de M', paradas; nenhum percentual", async (t) => {
  const view = await mount(t);
  await view.click(view.buttonNamed("Ver os resultados"));
  const section = view.$(".sinapse-outcome");
  assert.ok(section, "a secao chegou");
  assert.equal(summaryCalls(view).length, 1);
  assert.match(
    summaryCalls(view)[0],
    /^\/delivery\/sinapse\/outcomes\/summary\?from=.+&to=.+$/,
  );
  assert.equal(
    text(section.querySelector('[role="status"]')),
    "3 sugestões avaliadas (2 fechadas, 1 em aberto)",
  );
  assert.deepEqual(
    [...section.querySelectorAll('[data-outcome="followed"] li')].map(text),
    [
      "Aplicada pelo botão: 1",
      "Despachada à mão, igual à sugestão: 1",
      "Despachada à mão, diferente: 0",
      "Nada saiu: 1",
      "Saída sem registro de corrida: 0",
    ],
  );
  assert.deepEqual(
    [...section.querySelectorAll('[data-outcome="errors"] li')].map(text),
    [
      "Prontidão — pronto já registrado: 0 min · +1 min (2 casos)",
      "Prontidão — previsão: +3 min · +9 min (3 casos)",
      "Prontidão — sem hora: sem caso com as duas horas",
      "Chegada — matriz do roteirizador: +1 min · +1 min (2 casos)",
      "Chegada — matriz estimada: -2 min · +5 min (4 casos)",
      "Saída da loja: +1 min · +2 min (2 casos)",
    ],
  );
  assert.equal(
    text(section.querySelector('[data-outcome="p80"]')),
    "2 de 3 ficaram prontos dentro da faixa",
  );
  assert.deepEqual(
    [...section.querySelectorAll('[data-outcome="stops"] li')].map(text),
    [
      "Paradas sugeridas: 6",
      "Com a hora relatada na porta: 3",
      "Entregues sem hora da porta (baixa sem relato): 1",
      "Canceladas: 1",
      "Não saíram: 1",
    ],
  );
  const all = text(section);
  assert.equal(all.includes("%"), false, "nenhum percentual");
  assert.match(all, /Não mede economia nem diz o que causou o quê\./);
  // O botao saiu: a secao ficou no lugar dele.
  assert.equal(view.buttonNamed("Ver os resultados"), undefined);
});

test("8.8: trocar o periodo pede outra janela; periodo vazio diz que esta vazio", async (t) => {
  let served = 0;
  const view = await mount(t, {
    // A primeira janela tem sugestoes; a segunda, nenhuma.
    outcomes: async () =>
      served++ === 0 ? summary() : summary({ decisions: 0, final: 0, open: 0 }),
  });
  await view.click(view.buttonNamed("Ver os resultados"));
  const radios = view.$$('.sinapse-outcome input[type="radio"]');
  assert.deepEqual(
    radios.map((radio) => [radio.value, radio.checked]),
    [
      ["1", false],
      ["7", true],
      ["30", false],
    ],
  );
  await view.click(radios[2]);
  const paths = summaryCalls(view);
  assert.equal(paths.length, 2);
  const span = (path) => {
    const query = new URLSearchParams(path.split("?")[1]);
    return (
      (Date.parse(query.get("to")) - Date.parse(query.get("from"))) / 86_400_000
    );
  };
  assert.deepEqual(paths.map(span), [7, 30]);
  assert.equal(
    text(view.$('.sinapse-outcome [role="status"]')),
    "Nenhuma sugestão avaliada neste período.",
  );
});

test("8.8: erro ao ler o resumo tem 'Tentar de novo', que pede de novo", async (t) => {
  let fail = true;
  const view = await mount(t, {
    outcomes: async () => {
      if (fail) {
        fail = false;
        throw new Error("rede");
      }
      return summary();
    },
  });
  await view.click(view.buttonNamed("Ver os resultados"));
  const alert = view.$('.sinapse-outcome [role="alert"]');
  assert.ok(alert);
  assert.match(text(alert), /Não foi possível ler os resultados\./);
  await view.click(view.buttonNamed("Tentar de novo"));
  assert.equal(summaryCalls(view).length, 2);
  assert.equal(view.$('.sinapse-outcome [role="alert"]'), null);
  assert.equal(
    text(view.$('.sinapse-outcome [role="status"]')),
    "3 sugestões avaliadas (2 fechadas, 1 em aberto)",
  );
});
