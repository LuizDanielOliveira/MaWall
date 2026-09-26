import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * O CARTAO "SAIR AGORA COM X · N PEDIDOS" (26/09/2026), MONTADO DE VERDADE.
 *
 * O `SinapseDepartureCard.tsx` real, com jsdom, i18n pt-BR real e a API
 * stubada (o mesmo dublê por Proxy de `delivery-run-dock.behavior.test.mjs`).
 * Cada caso e um estado que a doca encontra:
 *
 *  - DEPART_NOW / WAIT_FOR_READY / NO_COURIER, com a verdade sobre a conta;
 *  - "Agora nao" abre os motivos e grava OVERRIDDEN com o motivo; fechar sem
 *    motivo grava IGNORED; "Preparar despacho" grava ACCEPTED e NAO despacha;
 *  - OBSERVE = o cartao nao existe; plano expirado nao e sugestao atual;
 *  - erro de rede tem 'tentar de novo'; carregando e so opacidade;
 *  - nenhum literal cru; todo alvo e um `.rd-btn` (piso de 44px da folha).
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__sinapseApi(method, args) });",
    // As capacidades da release, controlaveis pelo teste: o padrao e o
    // servidor dizendo que entregas estao LIGADAS. O modulo real de politica
    // (`lib/effective-feature-flags.js`) continua sendo o real.
    "/app/use-effective-feature-flags.ts":
      "export function useEffectiveFeatureFlags() { return globalThis.__sinapseFlags; }",
  },
});

const FLAGS_ON = {
  status: "ready",
  flags: {},
  releaseCapabilitiesKnown: true,
  releaseCapabilities: { DELIVERY_ENABLED: true, COURIER_LINK: false },
};
const FLAGS_OFF = {
  ...FLAGS_ON,
  releaseCapabilities: { DELIVERY_ENABLED: false, COURIER_LINK: false },
};

const React = await import("react");
const { QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
const { SinapseDepartureCard } =
  await import("../components/delivery/SinapseDepartureCard.tsx");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
await initPtBrI18n();

const TOKEN = "test-session";
const NOW = Date.now();
const iso = (minutesFromNow) =>
  new Date(NOW + minutesFromNow * 60_000).toISOString();
const hhmm = (value) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
const text = (element) =>
  (element?.textContent ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();

const snapshot = {
  deliveries: [
    { id: "s1", code: "1001", customerName: "Cliente Um" },
    { id: "s2", code: "1002", customerName: "Cliente Dois" },
    { id: "s3", code: "1003", customerName: "Cliente Tres" },
  ],
  couriers: [
    { id: "courier-a", name: "Ana" },
    { id: "courier-b", name: "Bruno" },
  ],
};

function departNow(over = {}) {
  return {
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
          totalLateSec: 120,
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
            {
              id: "s2",
              sequence: 2,
              arriveAt: iso(15),
              departAt: iso(16),
              waitSec: 0,
              lateSec: 120,
              travelSecFromPrev: 360,
              metersFromPrev: null,
            },
          ],
        },
      ],
      unassigned: [],
      violations: [],
      dataQuality: {
        matrixSource: "estimate",
        missingArcs: 0,
        stopsWithoutReadyAt: 1,
        stopsWithoutPromise: 0,
      },
    },
    suggestion: {
      kind: "DEPART_NOW",
      courierId: "courier-a",
      stopIds: ["s1", "s2"],
      departAt: iso(0),
      waitingForStopIds: [],
      reasons: ["dois pedidos prontos no mesmo bairro"],
    },
    stops: [
      {
        id: "s1",
        readyAt: iso(-3),
        readyBasis: "observed",
        promisedAt: iso(20),
        quality: "HIGH",
      },
      {
        id: "s2",
        readyAt: null,
        readyBasis: "unknown",
        promisedAt: null,
        quality: "UNKNOWN",
      },
    ],
    missing: ["prontidao de 1002"],
    ...over,
  };
}

function waitForReady() {
  return departNow({
    suggestion: {
      kind: "WAIT_FOR_READY",
      courierId: "courier-b",
      stopIds: ["s3"],
      departAt: iso(6),
      waitingForStopIds: ["s3"],
      reasons: [],
    },
    stops: [
      {
        id: "s3",
        readyAt: iso(5),
        readyBasis: "forecast",
        promisedAt: null,
        quality: "ATTENTION",
      },
    ],
    missing: [],
  });
}

function noCourier() {
  return departNow({
    plan: null,
    suggestion: {
      kind: "NO_COURIER",
      courierId: null,
      stopIds: ["s1"],
      departAt: null,
      waitingForStopIds: [],
      reasons: ["nenhum entregador livre"],
    },
    missing: [],
  });
}

async function mount(t, options = {}) {
  const {
    data = departNow(),
    departures = null,
    action = null,
    flags = FLAGS_ON,
    /** Um elemento estavel da doca para o foco voltar (a aba "Saidas"). */
    port = false,
    /** Grava o atraso de cada `window.setTimeout` que o cartao arma. */
    spyTimers = false,
  } = options;
  const dom = new JSDOM(
    port
      ? '<button id="port" type="button">Saídas</button><div id="root"></div>'
      : '<div id="root"></div>',
    {
      url: "https://mawall.test/app/delivery",
      pretendToBeVisual: true,
    },
  );
  const portElement = port ? dom.window.document.getElementById("port") : null;
  const timerDelays = [];
  if (spyTimers) {
    const original = dom.window.setTimeout.bind(dom.window);
    dom.window.setTimeout = (handler, timeout, ...args) => {
      timerDelays.push(timeout);
      return original(handler, timeout, ...args);
    };
  }
  const calls = [];
  const prepared = [];
  const handlers = {
    sinapseDepartures: departures ?? (async () => data),
    sinapseDecisionAction:
      action ??
      (async (_token, decisionId, body) => ({
        decisionId,
        operatorAction: body.action,
        overrideReason: body.overrideReason ?? null,
      })),
  };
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
    __sinapseFlags: flags,
    __sinapseApi: async (method, args) => {
      calls.push({ method, args });
      const handler = handlers[method];
      if (handler) return handler(...args);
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
  let snapshotUpdatedAt = NOW;
  const render = () =>
    React.act(async () =>
      root.render(
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(SinapseDepartureCard, {
            token: TOKEN,
            snapshot,
            snapshotUpdatedAt,
            returnFocusTo: portElement ? { current: portElement } : undefined,
            onPrepare: (courierId, stopIds) =>
              prepared.push({ courierId, stopIds }),
          }),
        ),
      ),
    );
  await render();
  await flush();
  const document = dom.window.document;
  return {
    document,
    portElement,
    timerDelays,
    calls,
    prepared,
    handlers,
    client,
    flush,
    $: (selector) => document.querySelector(selector),
    $$: (selector) => [...document.querySelectorAll(selector)],
    buttonNamed: (label) =>
      [...document.querySelectorAll("button")].find(
        (button) => text(button) === label,
      ),
    click: async (element) => {
      assert.ok(element, "elemento para clicar nao existe");
      await React.act(async () => {
        element.click();
      });
      await flush();
    },
    key: async (element, key) => {
      assert.ok(element, "alvo do teclado ausente");
      await React.act(async () =>
        element.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { key, bubbles: true }),
        ),
      );
      await flush();
    },
    /** Um refetch da doca: o cartao segue o ritmo do instantaneo. */
    tickSnapshot: async () => {
      snapshotUpdatedAt += 1000;
      await render();
      await flush();
    },
  };
}

test("DEPART_NOW: titulo com plural do catalogo, verdade sobre a conta, 'Ver plano' com 'sem dado'", async (t) => {
  const view = await mount(t);
  const card = view.$(".rd-sinapse");
  assert.ok(card, "o cartao existe em ASSIST");
  assert.equal(card.dataset.kind, "DEPART_NOW");
  assert.equal(
    text(view.$(".rd-sinapse-title")),
    "Sair agora com Ana · 2 pedidos",
  );
  // A fonte da matriz e as contagens, sempre visiveis.
  assert.equal(
    text(view.$(".rd-sinapse-data")),
    "matriz: estimada · 1 parada sem prontidão",
  );
  // O que faltou NUNCA se esconde.
  assert.equal(
    text(view.$(".rd-sinapse-missing")),
    "Sem dado: prontidao de 1002",
  );
  assert.equal(
    text(view.$(".rd-sinapse-reasons li")),
    "dois pedidos prontos no mesmo bairro",
  );
  // "Ver plano": paradas em ordem, chegada e atraso previstos, qualidade.
  assert.equal(text(view.$(".rd-sinapse-plan summary")), "Ver plano");
  const stops = view.$$(".rd-sinapse-stops li");
  assert.equal(stops.length, 2);
  assert.equal(text(stops[0].querySelector("strong")), "1. 1001 · Cliente Um");
  assert.equal(
    text(stops[0].querySelector("span")),
    `chegada ~${hhmm(iso(8))} · sem atraso previsto`,
  );
  assert.equal(
    text(stops[0].querySelector(".rd-sinapse-quality")),
    "confiança da previsão: alta",
  );
  assert.equal(
    text(stops[1].querySelector("strong")),
    "2. 1002 · Cliente Dois",
  );
  assert.equal(
    text(stops[1].querySelector("span")),
    `chegada ~${hhmm(iso(15))} · atraso previsto 2 min`,
  );
  // UNKNOWN e "sem dado", nunca "ok"/"alta".
  const unknown = stops[1].querySelector(".rd-sinapse-quality");
  assert.equal(unknown.dataset.quality, "UNKNOWN");
  assert.equal(text(unknown), "confiança da previsão: sem dado");
  // As duas acoes existem; nenhuma delas despachou nada.
  assert.ok(view.buttonNamed("Preparar despacho"));
  assert.ok(view.buttonNamed("Agora não"));
  assert.deepEqual(
    view.calls.map((call) => call.method),
    ["sinapseDepartures"],
  );
});

test("'Preparar despacho' grava ACCEPTED, NAO despacha e entrega entregador + paradas a doca", async (t) => {
  const view = await mount(t);
  await view.click(view.buttonNamed("Preparar despacho"));
  const action = view.calls.find(
    (call) => call.method === "sinapseDecisionAction",
  );
  assert.ok(action, "a decisao foi registrada");
  assert.deepEqual(action.args, [TOKEN, "dec-1", { action: "ACCEPTED" }]);
  assert.deepEqual(view.prepared, [
    { courierId: "courier-a", stopIds: ["s1", "s2"] },
  ]);
  // Nenhuma chamada de despacho: preparar nao e despachar.
  assert.ok(
    view.calls.every((call) =>
      ["sinapseDepartures", "sinapseDecisionAction"].includes(call.method),
    ),
    view.calls.map((call) => call.method).join(","),
  );
  // A decisao respondida sai da tela ate o servidor mandar outra.
  assert.equal(view.$(".rd-sinapse"), null);
});

test("'Agora nao' abre os quatro motivos e grava OVERRIDDEN com o motivo escolhido", async (t) => {
  const view = await mount(t);
  await view.click(view.buttonNamed("Agora não"));
  const chips = view.$$(".rd-sinapse-reason-chips button[data-reason]");
  assert.deepEqual(chips.map(text), [
    "cozinha atrasada",
    "entregador ocupado",
    "cliente pediu horário",
    "outro",
  ]);
  assert.equal(text(view.$(".rd-sinapse-reason-title")), "Por que não agora?");
  // O foco vai ao primeiro motivo: teclado completo.
  assert.equal(view.document.activeElement, chips[0]);
  // Enquanto os motivos estao abertos, nada foi gravado.
  assert.equal(
    view.calls.filter((call) => call.method === "sinapseDecisionAction").length,
    0,
  );
  await view.click(view.buttonNamed("cozinha atrasada"));
  const action = view.calls.find(
    (call) => call.method === "sinapseDecisionAction",
  );
  assert.deepEqual(action.args, [
    TOKEN,
    "dec-1",
    { action: "OVERRIDDEN", overrideReason: "KITCHEN_LATE" },
  ]);
  assert.equal(view.$(".rd-sinapse"), null);
});

test("fechar os motivos sem escolher grava IGNORED", async (t) => {
  const view = await mount(t);
  await view.click(view.buttonNamed("Agora não"));
  await view.click(view.buttonNamed("Fechar sem motivo"));
  const action = view.calls.find(
    (call) => call.method === "sinapseDecisionAction",
  );
  assert.deepEqual(action.args, [TOKEN, "dec-1", { action: "IGNORED" }]);
});

test("Escape no seletor SO fecha o seletor e devolve o foco a 'Agora nao': nenhuma decisao gravada", async (t) => {
  const view = await mount(t);
  await view.click(view.buttonNamed("Agora não"));
  const picker = view.$(".rd-sinapse-reason-picker");
  assert.ok(picker);
  const firstChip = view.$(".rd-sinapse-reason-chips button[data-reason]");
  assert.equal(view.document.activeElement, firstChip);
  await view.key(firstChip, "Escape");
  // Desistir de escolher um motivo nao e dispensar a sugestao: nada viajou.
  assert.equal(
    view.calls.filter((call) => call.method === "sinapseDecisionAction").length,
    0,
    "Escape nao grava IGNORED nem nada",
  );
  assert.equal(view.$(".rd-sinapse-reason-picker"), null, "o seletor fechou");
  const notNow = view.buttonNamed("Agora não");
  assert.ok(notNow, "o cartao continua, com as duas acoes");
  assert.ok(view.buttonNamed("Preparar despacho"));
  assert.equal(
    view.document.activeElement,
    notNow,
    "o foco voltou a 'Agora nao'",
  );
  // O caminho para dispensar continua sendo o botao — e so ele.
  await view.click(notNow);
  await view.click(view.buttonNamed("Fechar sem motivo"));
  assert.deepEqual(
    view.calls
      .filter((call) => call.method === "sinapseDecisionAction")
      .map((call) => call.args[2]),
    [{ action: "IGNORED" }],
  );
});

test("depois da resposta o cartao some e o foco vai ao porto da doca, nunca ao body", async (t) => {
  const view = await mount(t, { port: true });
  await view.click(view.buttonNamed("Agora não"));
  await view.click(view.buttonNamed("Fechar sem motivo"));
  assert.equal(
    view.$(".rd-sinapse"),
    null,
    "a decisao respondida saiu da tela",
  );
  assert.equal(view.document.activeElement, view.portElement);
  assert.notEqual(view.document.activeElement, view.document.body);
});

test("depois da resposta, se o operador JA esta noutro lugar, o foco nao e roubado", async (t) => {
  let release;
  const view = await mount(t, {
    port: true,
    action: () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            decisionId: "dec-1",
            operatorAction: "OVERRIDDEN",
            overrideReason: "OTHER",
          });
      }),
  });
  await view.click(view.buttonNamed("Agora não"));
  await view.click(view.buttonNamed("outro"));
  // Enquanto a decisao viaja o operador foi trabalhar noutro botao da doca.
  const elsewhere = view.document.createElement("button");
  elsewhere.id = "elsewhere";
  view.document.body.appendChild(elsewhere);
  elsewhere.focus();
  await React.act(async () => release());
  await view.flush();
  assert.equal(view.$(".rd-sinapse"), null);
  assert.equal(
    view.document.activeElement,
    elsewhere,
    "o foco do operador e dele",
  );
});

test("`expiresAt` ilegivel e plano vencido: 'plano expirado, atualizando', nunca sugestao atual para sempre", async (t) => {
  const view = await mount(t, { data: departNow({ expiresAt: "nunca" }) });
  const note = view.$(".rd-sinapse-expired");
  assert.ok(note, "o prazo que nao se le e tratado como vencido");
  assert.equal(text(note), "plano expirado, atualizando");
  assert.equal(view.$(".rd-sinapse-title"), null);
  assert.equal(view.$$("button").length, 0);
});

test("um `expiresAt` muito distante nao vira laco: o atraso armado respeita o teto de 2^31-1 ms do navegador", async (t) => {
  // No navegador, `setTimeout` com atraso > 2^31-1 ms dispara IMEDIATAMENTE,
  // e cada disparo invalidaria a consulta: a sugestao seria rebuscada sem
  // parar. O jsdom nao reproduz o estouro, entao o teste olha o atraso que o
  // cartao ARMA — e o que o navegador receberia.
  const MAX_DELAY = 2 ** 31 - 1;
  const view = await mount(t, {
    spyTimers: true,
    data: departNow({ expiresAt: "2200-01-01T00:00:00.000Z" }),
  });
  await view.flush();
  assert.equal(
    text(view.$(".rd-sinapse-title")),
    "Sair agora com Ana · 2 pedidos",
    "o plano distante e atual",
  );
  assert.ok(view.timerDelays.length >= 1, "o relogio do plano foi armado");
  for (const delay of view.timerDelays) {
    assert.ok(
      Number.isFinite(delay) && delay <= MAX_DELAY,
      `atraso acima do teto do navegador: ${delay}`,
    );
    assert.ok(delay > 60 * 60_000, `um plano distante nao acorda ja: ${delay}`);
  }
  assert.equal(
    view.calls.filter((call) => call.method === "sinapseDepartures").length,
    1,
    "nenhuma invalidacao espuria: uma consulta so",
  );
});

test("o relogio do plano acorda no vencimento real: um plano a 5 min arma ~5 min, nunca o teto", async (t) => {
  const view = await mount(t, { spyTimers: true });
  assert.ok(view.timerDelays.length >= 1);
  const armed = view.timerDelays.at(-1);
  assert.ok(
    armed >= 4 * 60_000 && armed <= 5 * 60_000 + 1_000,
    `armado: ${armed}`,
  );
});

test("WAIT_FOR_READY: 'Sair as HH:MM com ...' e a lista 'aguardando: codigo · pronto ~HH:MM'", async (t) => {
  const view = await mount(t, { data: waitForReady() });
  assert.equal(
    text(view.$(".rd-sinapse-title")),
    `Sair às ${hhmm(iso(6))} com Bruno · 1 pedido`,
  );
  assert.equal(text(view.$(".rd-sinapse-waiting > span")), "aguardando:");
  assert.equal(
    text(view.$(".rd-sinapse-waiting li")),
    `1003 · pronto ~${hhmm(iso(5))}`,
  );
  assert.equal(view.$(".rd-sinapse-missing"), null, "sem `missing`, sem faixa");
  assert.ok(view.buttonNamed("Preparar despacho"));
});

test("NO_COURIER: 'Sem entregador disponivel', sem 'Preparar despacho', sem plano = 'sem plano do servidor'", async (t) => {
  const view = await mount(t, { data: noCourier() });
  assert.equal(text(view.$(".rd-sinapse-title")), "Sem entregador disponível");
  assert.equal(view.buttonNamed("Preparar despacho"), undefined);
  assert.ok(view.buttonNamed("Agora não"));
  assert.equal(text(view.$(".rd-sinapse-data")), "sem plano do servidor");
});

test("entregas desligadas na release: a doca nem pergunta a Sinapse; nada na tela", async (t) => {
  const view = await mount(t, { flags: FLAGS_OFF });
  assert.equal(view.document.getElementById("root").innerHTML, "");
  assert.deepEqual(view.calls, []);
});

test("capacidades ainda carregando ('hold'): sem erro e sem consulta", async (t) => {
  const view = await mount(t, { flags: { ...FLAGS_ON, status: "pending" } });
  assert.equal(view.document.getElementById("root").innerHTML, "");
  assert.deepEqual(view.calls, []);
});

test("OBSERVE: o cartao nao existe — nem placeholder", async (t) => {
  const view = await mount(t, {
    data: departNow({
      mode: "OBSERVE",
      suggestion: null,
      decisionId: null,
      plan: null,
    }),
  });
  assert.equal(view.document.getElementById("root").innerHTML, "");
});

test("plano expirado nao e sugestao atual: 'plano expirado, atualizando', sem titulo nem acoes", async (t) => {
  const view = await mount(t, { data: departNow({ expiresAt: iso(-1) }) });
  const note = view.$(".rd-sinapse-expired");
  assert.ok(note);
  assert.equal(text(note), "plano expirado, atualizando");
  assert.equal(note.getAttribute("role"), "status");
  assert.equal(view.$(".rd-sinapse-title"), null);
  assert.equal(view.$$("button").length, 0);
});

test("erro de rede: a mensagem e 'tentar de novo', que recarrega", async (t) => {
  let fail = true;
  const view = await mount(t, {
    departures: async () => {
      if (fail) throw new Error("rede caiu");
      return departNow();
    },
  });
  const error = view.$(".rd-sinapse-error");
  assert.ok(error);
  assert.equal(error.getAttribute("role"), "status");
  assert.equal(
    text(error.querySelector("p")),
    "Não foi possível carregar a sugestão de saída.",
  );
  const retry = view.buttonNamed("tentar de novo");
  assert.ok(retry);
  fail = false;
  await view.click(retry);
  assert.equal(view.$(".rd-sinapse-error"), null);
  assert.equal(
    text(view.$(".rd-sinapse-title")),
    "Sair agora com Ana · 2 pedidos",
  );
});

test("erro ao gravar a decisao: o cartao fica e diz; nenhum sucesso inventado", async (t) => {
  const view = await mount(t, {
    action: async () => {
      throw new Error("500");
    },
  });
  await view.click(view.buttonNamed("Agora não"));
  await view.click(view.buttonNamed("outro"));
  assert.ok(view.$(".rd-sinapse"), "o cartao continua na tela");
  assert.equal(
    text(view.$(".rd-sinapse-action-error")),
    "Não foi possível registrar a decisão.",
  );
  assert.equal(
    view.$(".rd-sinapse-action-error").getAttribute("role"),
    "alert",
  );
});

test("o cartao segue o ritmo do instantaneo: um refetch da doca puxa a sugestao de novo; carregando e so opacidade", async (t) => {
  const view = await mount(t);
  const before = view.calls.filter(
    (call) => call.method === "sinapseDepartures",
  ).length;
  assert.equal(before, 1);
  await view.tickSnapshot();
  const after = view.calls.filter(
    (call) => call.method === "sinapseDepartures",
  ).length;
  assert.equal(
    after,
    2,
    "a invalidacao de ['delivery','sinapse'] refez a consulta",
  );
  // Com dado na tela o cartao nunca sumiu (keepPreviousData): sem esqueleto.
  assert.ok(view.$(".rd-sinapse-title"));
  assert.equal(view.$(".rd-skeleton-card"), null);
});

test("todo alvo do cartao e um `.rd-btn` (piso de 44px da folha), nenhum literal cru, silencio respeitado", async (t) => {
  const view = await mount(t);
  await view.click(view.buttonNamed("Agora não"));
  const targets = [...view.$$("button"), ...view.$$("summary")];
  assert.ok(targets.length >= 5);
  for (const target of targets) {
    assert.ok(
      target.classList.contains("rd-btn"),
      `alvo sem .rd-btn: ${target.outerHTML}`,
    );
  }
  const css = await readFile(
    new URL("../components/delivery/delivery-v2.css", import.meta.url),
    "utf8",
  );
  assert.match(css, /--rd-action-h: 2\.75rem;/);
  assert.match(
    css,
    /\[data-ui-version="2"\] \.rd-btn,[\s\S]*?\{\s*min-block-size: var\(--rd-action-h\);/,
  );
  const section = css.slice(css.indexOf("/* 26. A SINAPSE NA DOCA"));
  assert.ok(section.length > 0, "a secao 26 existe");
  assert.doesNotMatch(
    section,
    /^\s*(?:min-|max-)?(?:block-size|height)\s*:/m,
    "a secao nao rebaixa alvo",
  );
  assert.doesNotMatch(section, /#[0-9a-fA-F]{3,8}\b/, "cores so por token");
  assert.doesNotMatch(section, /gradient\(/);
  assert.doesNotMatch(
    section,
    /@keyframes|animation:/,
    "nenhuma animacao obrigatoria",
  );
  assert.match(
    section,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none;/,
  );

  const tsx = await readFile(
    new URL("../components/delivery/SinapseDepartureCard.tsx", import.meta.url),
    "utf8",
  );
  // A mesma heuristica do gate de i18n: no de texto JSX com duas palavras.
  for (const match of tsx.matchAll(/>\s*([^<>{}\n]*?)\s*</g)) {
    assert.doesNotMatch(
      match[1],
      /[A-Za-zÀ-ÿ]{2,}\s+[A-Za-zÀ-ÿ]{2,}/,
      `literal cru no JSX: "${match[1]}"`,
    );
  }
  assert.doesNotMatch(tsx, /[áâãàéêíóôõúçÁÂÃÀÉÊÍÓÔÕÚÇ]/, "sem acento no TSX");
  assert.doesNotMatch(tsx, /setInterval\(/, "sem relogio proprio");
});
