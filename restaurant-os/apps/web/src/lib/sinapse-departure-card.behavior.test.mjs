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
 *    motivo grava IGNORED;
 *  - (8.7, PD1) so com `applicable` do servidor ha "Despachar esta corrida",
 *    que abre a confirmacao no toque; sem ele, "Ver na fila" so leva o foco e
 *    NAO grava nada (o cartao novo nunca chama o ACCEPTED);
 *  - OBSERVE = o cartao nao existe; plano expirado nao e sugestao atual;
 *  - erro de rede tem 'tentar de novo'; carregando e so opacidade;
 *  - nenhum literal cru; todo alvo e um `.rd-btn` (piso de 44px da folha).
 */
registerTsxHooks({
  stubs: {
    // `apiFetch` e `newIdempotencyKey`: a confirmacao de "Despachar esta
    // corrida" (8.7) mora num chunk sob demanda e chama a rota direto, sem
    // crescer o objeto `api`.
    "/lib/api.ts":
      "export const api = new Proxy({}, { get: (_, method) => (...args) => globalThis.__sinapseApi(method, args) }); export const apiFetch = (...args) => globalThis.__sinapseApi('apiFetch', args); export const newIdempotencyKey = () => globalThis.__sinapseKey();",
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

/** A saida que o servidor disse que PODE ser aplicada (8.7). */
function applicableDepartNow(over = {}) {
  const base = departNow(over);
  return {
    ...base,
    suggestion: { ...base.suggestion, applicable: true, blockers: [] },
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
  let keySequence = 0;
  const handlers = {
    // A aplicacao do plano (8.7): a resposta do servidor, por padrao.
    apiFetch: async (path, options) => ({
      runId: "run-1",
      decisionId: "dec-1",
      courierId: "courier-a",
      planDigest: "f".repeat(64),
      appliedAt: iso(0),
      stops: (options?.body?.stopIds ?? []).map((id, index) => ({
        id,
        sequence: index + 1,
        legSource: index === 0 ? "mapbox" : "straight",
      })),
    }),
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
    __sinapseKey: () => {
      keySequence += 1;
      return `gesto-${keySequence}`;
    },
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
  assert.ok(view.$(".rd-sinapse-eyebrow .ros-sinapse-mark[aria-hidden='true']"), "o cartao mantem a identidade da Sinapse sem animacao continua");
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
    // 8.5 (V3-AI06): o valor e RISCO na chegada. "confianca da previsao:
    // baixa" leria um risco baixo como previsao ruim — o sentido invertido.
    "risco na chegada: alto",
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
  assert.equal(text(unknown), "risco na chegada: sem dado");
  assert.doesNotMatch(view.$(".rd-sinapse-plan").textContent, /confiança/u);
  // Sem `applicable` do servidor nao ha "Despachar esta corrida": so a fila.
  assert.ok(view.buttonNamed("Ver na fila"));
  assert.equal(view.buttonNamed("Despachar esta corrida"), undefined);
  assert.ok(view.buttonNamed("Agora não"));
  assert.deepEqual(
    view.calls.map((call) => call.method),
    ["sinapseDepartures"],
  );
});

test("'Ver na fila' NAO grava nada (nem ACCEPTED), NAO despacha e entrega entregador + paradas a doca", async (t) => {
  const view = await mount(t);
  await view.click(view.buttonNamed("Ver na fila"));
  // 8.7 (PD1): o ACCEPTED sozinho nao prova aplicacao; o cartao novo nao o
  // grava. So a doca vai ao primeiro cartao sugerido.
  assert.deepEqual(view.prepared, [
    { courierId: "courier-a", stopIds: ["s1", "s2"] },
  ]);
  assert.deepEqual(
    view.calls.map((call) => call.method),
    ["sinapseDepartures"],
    "nenhuma escrita: nem decisao, nem despacho, nem atribuicao",
  );
  // A sugestao continua: ninguem respondeu a ela.
  assert.ok(view.$(".rd-sinapse"));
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
  assert.ok(view.buttonNamed("Ver na fila"));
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
  // Esperar prontidao nao e saida aplicavel: so a fila.
  assert.ok(view.buttonNamed("Ver na fila"));
  assert.equal(view.buttonNamed("Despachar esta corrida"), undefined);
});

test("NO_COURIER: 'Sem entregador disponivel', sem fila nem despacho, sem plano = 'sem plano do servidor'", async (t) => {
  const view = await mount(t, { data: noCourier() });
  assert.equal(text(view.$(".rd-sinapse-title")), "Sem entregador disponível");
  assert.equal(view.buttonNamed("Ver na fila"), undefined);
  assert.equal(view.buttonNamed("Despachar esta corrida"), undefined);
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
  const sectionStart = css.indexOf("/* 26. A SINAPSE NA DOCA");
  const sectionEnd = css.indexOf("/* 27.", sectionStart);
  assert.ok(
    sectionStart >= 0 && sectionEnd > sectionStart,
    "a secao 26 e delimitada",
  );
  const section = css.slice(sectionStart, sectionEnd);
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

/* ------------------------------------------------------------------------ */
/* E05 / P16 / R2-B6 do roteiro (27/09/2026)                                 */
/* ------------------------------------------------------------------------ */

const { ApiError } = await import("./api-error.ts");

/** Uma promessa que o teste solta quando quiser. */
function held() {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/* ------------------------------------------------------------------------ */
/* 8.7 (PD1-PD3): "Despachar esta corrida"                                   */
/* ------------------------------------------------------------------------ */

const dispatchCalls = (view) =>
  view.calls.filter((call) => call.method === "apiFetch");

test("8.7: com `applicable`, 'Despachar esta corrida' abre a confirmacao no toque — entregador, paradas na ORDEM aprovada e a carga; nada enviado ainda", async (t) => {
  const view = await mount(t, { data: applicableDepartNow() });
  assert.equal(view.buttonNamed("Ver na fila"), undefined);
  const dispatch = view.buttonNamed("Despachar esta corrida");
  assert.ok(dispatch, "a saida aplicavel oferece o gesto");
  await view.click(dispatch);
  const panel = view.$(".rd-sinapse-dispatch");
  assert.ok(panel, "a confirmacao abriu dentro do cartao");
  assert.equal(panel.getAttribute("role"), "group");
  assert.equal(view.document.activeElement, panel, "o foco veio para ela");
  assert.equal(
    text(view.$(".rd-sinapse-dispatch-title")),
    "Despachar esta corrida com Ana",
  );
  assert.deepEqual(view.$$(".rd-sinapse-dispatch-stops li").map(text), [
    "1. 1001 · Cliente Um",
    "2. 1002 · Cliente Dois",
  ]);
  assert.match(
    text(view.$(".rd-sinapse-dispatch-note")),
    /tudo ou nada/i,
    "a regra do tudo ou nada e dita antes do toque",
  );
  assert.deepEqual(dispatchCalls(view), [], "abrir nao envia nada");
  // Nenhum modal sobre o mapa: a confirmacao mora no cartao.
  assert.equal(view.$('[role="dialog"], [aria-modal]'), null);
});

test("8.7: confirmar manda UM pedido com o plano aprovado e a chave do gesto; duplo clique manda um so; a resposta diz a fonte de cada perna e fechar tira o cartao", async (t) => {
  const pending = held();
  const view = await mount(t, {
    data: applicableDepartNow(),
    port: true,
  });
  view.handlers.apiFetch = async (path, options) => {
    await pending.promise;
    return {
      runId: "run-1",
      decisionId: "dec-1",
      courierId: "courier-a",
      planDigest: "a".repeat(64),
      appliedAt: iso(0),
      stops: options.body.stopIds.map((id, index) => ({
        id,
        sequence: index + 1,
        legSource: index === 0 ? "mapbox" : "straight",
      })),
    };
  };
  await view.click(view.buttonNamed("Despachar esta corrida"));
  const confirm = view.buttonNamed("Despachar");
  await React.act(async () => {
    confirm.click();
    confirm.click();
  });
  await view.flush();
  const sent = dispatchCalls(view);
  assert.equal(sent.length, 1, "um envio por gesto");
  const [path, options] = sent[0].args;
  assert.equal(path, "/delivery/sinapse/decisions/dec-1/dispatch");
  assert.equal(options.method, "POST");
  assert.equal(options.idempotencyKey, "gesto-1");
  assert.deepEqual(options.body, {
    planId: "plan-1",
    courierId: "courier-a",
    stopIds: ["s1", "s2"],
  });
  await React.act(async () => pending.release());
  await view.flush();
  assert.equal(
    text(view.$(".rd-sinapse-dispatch-title")),
    "Corrida despachada com Ana",
  );
  assert.deepEqual(
    view
      .$$(".rd-sinapse-dispatch-stops em")
      .map((item) => [item.dataset.leg, text(item)]),
    [
      ["street", "rota de rua"],
      ["straight", "linha reta (estimativa)"],
    ],
  );
  await view.click(view.buttonNamed("Fechar"));
  assert.equal(view.$(".rd-sinapse"), null, "a decisao aplicada saiu da tela");
  assert.equal(view.document.activeElement, view.portElement);
  // NUNCA a queda para atribuir parada a parada.
  assert.ok(
    view.calls.every((call) =>
      ["sinapseDepartures", "apiFetch"].includes(call.method),
    ),
    view.calls.map((call) => call.method).join(","),
  );
});

test("8.7: fundo de troco invalido nao envia; o valido vai em centavos", async (t) => {
  const view = await mount(t, { data: applicableDepartNow() });
  await view.click(view.buttonNamed("Despachar esta corrida"));
  const input = view.$(".rd-sinapse-dispatch-fund input");
  const setValue = async (value) => {
    await React.act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        view.document.defaultView.HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(input, value);
      input.dispatchEvent(
        new view.document.defaultView.Event("input", { bubbles: true }),
      );
    });
  };
  await setValue("doze reais");
  await view.click(view.buttonNamed("Despachar"));
  assert.deepEqual(dispatchCalls(view), []);
  assert.equal(
    text(view.$(".rd-sinapse-dispatch-error")),
    "Digite um valor em reais, como 50 ou 50,00.",
  );
  await setValue("12,50");
  await view.click(view.buttonNamed("Despachar"));
  assert.equal(dispatchCalls(view)[0].args[1].body.changeFundCents, 1250);
});

test("8.7: 'Agora nao' e Escape na confirmacao nao enviam nada e devolvem o foco a 'Despachar esta corrida'", async (t) => {
  const view = await mount(t, { data: applicableDepartNow() });
  await view.click(view.buttonNamed("Despachar esta corrida"));
  // O "Agora nao" DA CONFIRMACAO (o do cartao esta escondido enquanto ela
  // esta aberta).
  await view.click(view.$(".rd-sinapse-dispatch .rd-btn:not(.rd-btn-primary)"));
  assert.equal(view.$(".rd-sinapse-dispatch"), null);
  assert.equal(
    view.document.activeElement,
    view.buttonNamed("Despachar esta corrida"),
  );
  await view.click(view.buttonNamed("Despachar esta corrida"));
  await view.key(view.$(".rd-sinapse-dispatch"), "Escape");
  assert.equal(view.$(".rd-sinapse-dispatch"), null);
  assert.equal(
    view.document.activeElement,
    view.buttonNamed("Despachar esta corrida"),
  );
  assert.deepEqual(dispatchCalls(view), []);
  assert.ok(view.$(".rd-sinapse"), "desistir nao responde a sugestao");
});

test("E05/8.7: 409 SINAPSE_PLAN_EXPIRED diz 'O plano expirou antes do toque', nada sai e a sugestao e relida ate a decisao nova", async (t) => {
  const refetch = held();
  let departuresCalls = 0;
  const view = await mount(t, {
    departures: async () => {
      departuresCalls += 1;
      if (departuresCalls === 1) return applicableDepartNow();
      await refetch.promise;
      // O servidor calculou outro plano: outra decisao, outro entregador.
      return departNow({
        decisionId: "dec-2",
        computedAt: iso(1),
        suggestion: {
          kind: "DEPART_NOW",
          courierId: "courier-b",
          stopIds: ["s3"],
          departAt: iso(1),
          waitingForStopIds: [],
          reasons: [],
        },
      });
    },
  });
  view.handlers.apiFetch = async () => {
    throw new ApiError("conflict", 409, {
      code: "SINAPSE_PLAN_EXPIRED",
      message: "O plano desta sugestao expirou",
      decisionId: "dec-1",
    });
  };
  await view.click(view.buttonNamed("Despachar esta corrida"));
  await view.click(view.buttonNamed("Despachar"));
  const note = view.$(".rd-sinapse-dispatch [data-conflict]");
  assert.ok(note, "a recusa nomeada aparece na confirmacao");
  assert.equal(text(note.querySelector("strong")), "Nada foi despachado:");
  assert.equal(
    text(note.querySelector("p")),
    "O plano expirou antes do toque.",
  );
  assert.equal(note.getAttribute("role"), "status");
  assert.equal(
    view.$(".rd-sinapse-dispatch-error"),
    null,
    "nenhum erro generico",
  );
  assert.equal(
    view.buttonNamed("Despachar"),
    undefined,
    "o gesto recusado nao e oferecido de novo sobre a mesma decisao",
  );
  assert.equal(departuresCalls, 2, "a recusa pediu a sugestao de novo");
  await view.click(view.buttonNamed("Ver a sugestão nova"));
  await React.act(async () => refetch.release());
  await view.flush();
  assert.equal(
    text(view.$(".rd-sinapse-title")),
    "Sair agora com Bruno · 1 pedido",
  );
  assert.equal(view.$(".rd-sinapse-dispatch"), null);
  assert.equal(dispatchCalls(view).length, 1, "nada foi reenviado sozinho");
});

test("E05/8.7: conflito sob a trava nomeia cada parada (tomada, fila que mudou) e nunca cai para atribuir parada a parada", async (t) => {
  const view = await mount(t, { data: applicableDepartNow(), port: true });
  view.handlers.apiFetch = async () => {
    throw new ApiError("conflict", 409, {
      code: "SINAPSE_APPLY_CONFLICT",
      message: "A corrida mudou desde a sugestao",
      conflicts: [
        {
          code: "STOP_TAKEN",
          stopId: "s1",
          current: { status: "ASSIGNED", courierId: "courier-b" },
        },
        {
          code: "COMPOSITION_CHANGED",
          courierId: "courier-a",
          current: { extraStopIds: ["s3"] },
        },
        { code: "ALGO_NOVO_DO_SERVIDOR" },
      ],
    });
  };
  await view.click(view.buttonNamed("Despachar esta corrida"));
  await view.click(view.buttonNamed("Despachar"));
  assert.deepEqual(view.$$(".rd-sinapse-dispatch-refusal li").map(text), [
    "1001 não está mais livre para esta corrida",
    "o entregador ganhou outra parada atribuída: 1003",
    "algo nesta corrida mudou desde a sugestão",
  ]);
  assert.equal(
    view.$('.rd-sinapse-dispatch [role="alert"]'),
    null,
    "recusa nomeada e informacao, nao alerta",
  );
  await view.click(view.buttonNamed("Ver a sugestão nova"));
  assert.equal(view.$(".rd-sinapse"), null, "a decisao velha sai da tela");
  assert.equal(view.document.activeElement, view.portElement);
  assert.ok(
    view.calls.every((call) =>
      ["sinapseDepartures", "apiFetch"].includes(call.method),
    ),
    view.calls.map((call) => call.method).join(","),
  );
  assert.equal(dispatchCalls(view).length, 1);
});

test("8.7: sem resposta do servidor, 'Nao deu para despachar agora'; 'Tentar de novo' e OUTRO gesto, com outra chave", async (t) => {
  const view = await mount(t, { data: applicableDepartNow() });
  let fail = true;
  view.handlers.apiFetch = async (path, options) => {
    if (fail) {
      fail = false;
      throw new ApiError("rede", 0, null);
    }
    return {
      runId: "run-1",
      decisionId: "dec-1",
      courierId: "courier-a",
      planDigest: "b".repeat(64),
      appliedAt: iso(0),
      stops: options.body.stopIds.map((id, index) => ({
        id,
        sequence: index + 1,
        legSource: "mapbox",
      })),
    };
  };
  await view.click(view.buttonNamed("Despachar esta corrida"));
  await view.click(view.buttonNamed("Despachar"));
  const error = view.$(".rd-sinapse-dispatch-error");
  assert.ok(error);
  assert.equal(error.getAttribute("role"), "alert");
  assert.equal(
    text(error),
    "Não deu para despachar agora. Nada saiu; tente de novo.",
  );
  await view.click(view.buttonNamed("Tentar de novo"));
  const keys = dispatchCalls(view).map((call) => call.args[1].idempotencyKey);
  assert.deepEqual(keys, ["gesto-1", "gesto-2"]);
  assert.equal(
    text(view.$(".rd-sinapse-dispatch-title")),
    "Corrida despachada com Ana",
  );
});

test("P16 (roteiro): resposta com `computedAt` mais antigo que a exibida nao a substitui; a mais nova de verdade substitui", async (t) => {
  const answers = [
    departNow({ computedAt: iso(2) }),
    // Registro velho servido depois (replica atrasada, plano obsoleto).
    departNow({
      computedAt: iso(-1),
      decisionId: "dec-velha",
      suggestion: {
        kind: "DEPART_NOW",
        courierId: "courier-b",
        stopIds: ["s3"],
        departAt: iso(-1),
        waitingForStopIds: [],
        reasons: [],
      },
    }),
    departNow({
      computedAt: iso(3),
      decisionId: "dec-3",
      suggestion: {
        kind: "DEPART_NOW",
        courierId: "courier-b",
        stopIds: ["s3"],
        departAt: iso(3),
        waitingForStopIds: [],
        reasons: [],
      },
    }),
  ];
  let served = 0;
  const view = await mount(t, {
    departures: async () => answers[Math.min(served++, answers.length - 1)],
  });
  const cached = () =>
    view.client.getQueryData(["delivery", "sinapse", "departures"]);
  assert.equal(
    text(view.$(".rd-sinapse-title")),
    "Sair agora com Ana · 2 pedidos",
  );
  await view.tickSnapshot();
  assert.equal(served, 2, "a resposta velha chegou");
  assert.equal(
    text(view.$(".rd-sinapse-title")),
    "Sair agora com Ana · 2 pedidos",
    "o plano calculado antes nao volta para a tela",
  );
  assert.equal(cached().decisionId, "dec-1");
  assert.equal(cached().computedAt, iso(2));
  await view.tickSnapshot();
  assert.equal(served, 3);
  assert.equal(
    text(view.$(".rd-sinapse-title")),
    "Sair agora com Bruno · 1 pedido",
  );
  assert.equal(cached().decisionId, "dec-3");
});

/** A sugestao DEPART_NOW com os motivos como codigo, e as frases do servidor. */
function withCodes() {
  return departNow({
    suggestion: {
      kind: "DEPART_NOW",
      courierId: "courier-a",
      stopIds: ["s1", "s2"],
      departAt: iso(0),
      waitingForStopIds: [],
      reasons: [
        "2 parada(s) pronta(s) e entregador courier-a disponivel agora",
        "prefixo executado mantido: 1 parada(s)",
      ],
      reasonCodes: [
        { code: "DEPART_NOW", params: { courierId: "courier-a", count: 2 } },
        { code: "PREFIX_LOCKED", params: { count: 1 } },
        { code: "ARC_ESTIMATED", params: { count: 3 } },
        { code: "TIME_BUDGET", params: {} },
      ],
    },
  });
}

/** A espera, com hora, entregador e parada — inclusive uma fora do instantaneo. */
function waitingWithCodes() {
  return departNow({
    suggestion: {
      kind: "WAIT_FOR_READY",
      courierId: "courier-b",
      stopIds: ["s3"],
      departAt: iso(6),
      waitingForStopIds: ["s3"],
      reasons: ["aguardando prontidao de s3 (forecast: ...)"],
      reasonCodes: [
        { code: "WAIT_READY", params: { stopId: "s3", readyAt: iso(5) } },
        {
          code: "WAIT_COURIER",
          params: { courierId: "courier-b", availableAt: iso(7) },
        },
        {
          code: "COURIER_RETURN_OVERDUE",
          params: { courierId: "courier-b", returnDueAt: iso(-3) },
        },
        { code: "READY_UNKNOWN", params: { stopId: "s9" } },
        { code: "NO_COURIER", params: {} },
        {
          code: "COURIER_AVAILABILITY_UNKNOWN",
          params: { courierId: "courier-b" },
        },
      ],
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

/**
 * Os codigos do contrato final (27/09/2026): arco ausente (da loja e entre
 * paradas), parada fora do plano por cada restricao, e as tres contagens de
 * paradas fora da conta em `missing` — ao lado de uma entrada crua.
 */
function unplacedWithCodes() {
  return departNow({
    suggestion: {
      kind: "WAIT_FOR_READY",
      courierId: null,
      stopIds: ["s1", "s2"],
      departAt: null,
      waitingForStopIds: ["s1", "s2"],
      reasons: ["sem tempo de viagem na matriz para loja -> s1"],
      reasonCodes: [
        { code: "ARC_MISSING", params: { fromStopId: "origin", stopId: "s1" } },
        { code: "ARC_MISSING", params: { fromStopId: "s1", stopId: "s2" } },
        {
          code: "STOP_UNPLACED",
          params: { violation: "CAPACITY", stopId: "s1" },
        },
        {
          code: "STOP_UNPLACED",
          params: { violation: "MAX_STOPS", stopId: "s2" },
        },
        {
          code: "STOP_UNPLACED",
          params: { violation: "NOT_READY", stopId: "s3" },
        },
        {
          code: "STOP_UNPLACED",
          params: { violation: "MISSING_ARC", stopId: "s1" },
        },
      ],
    },
    missing: [
      "stops:truncated:1",
      "stops:scheduled:2",
      "stops:partner-logistics:3",
      "origin",
    ],
  });
}

const reasonLines = (view) => view.$$(".rd-sinapse-reasons li").map(text);

test("R2-B6 (roteiro, pt-BR): cada codigo vira a frase do catalogo — nome e codigo do instantaneo, hora no fuso, plural pela contagem", async (t) => {
  await t.test(
    "saida agora: contagem, prefixo, trechos e orcamento",
    async (st) => {
      const view = await mount(st, { data: withCodes() });
      assert.deepEqual(reasonLines(view), [
        "2 pedidos prontos e Ana na loja",
        "1 parada já feita mantida",
        "3 trechos estimados",
        "cálculo parou no limite de tempo",
      ]);
      // O id cru do servidor nunca chega a tela.
      assert.doesNotMatch(text(view.$(".rd-sinapse")), /courier-a|parada\(s\)/);
    },
  );
  await t.test(
    "espera: hora no fuso, nome e codigo do instantaneo",
    async (st) => {
      const waiting = await mount(st, { data: waitingWithCodes() });
      assert.deepEqual(reasonLines(waiting), [
        `aguardando 1003 (pronto ~${hhmm(iso(5))})`,
        `Bruno livre às ${hhmm(iso(7))}`,
        `Bruno devia voltar às ${hhmm(iso(-3))} e segue em rota`,
        "pedido fora do instantâneo sem previsão de prontidão",
        "nenhum entregador disponível",
        "Bruno sem hora para ficar livre",
      ]);
    },
  );
  await t.test(
    "arco ausente, parada fora do plano e as contagens de `missing`",
    async (st) => {
      const view = await mount(st, { data: unplacedWithCodes() });
      assert.deepEqual(reasonLines(view), [
        "sem tempo de viagem loja → 1001: horários dali em diante não são estimativa",
        "sem tempo de viagem 1001 → 1002: horários dali em diante não são estimativa",
        "1001 fora do plano: não cabe na carga",
        "1002 fora do plano: limite de paradas por corrida",
        "1003 fora do plano: não fica pronto a tempo",
        "1001 fora do plano: sem tempo de viagem",
      ]);
      // `missing` nunca e filtrado: as tres contagens com plural, e a entrada
      // que a tela nao conhece segue como veio.
      assert.equal(
        text(view.$(".rd-sinapse-missing")),
        "Sem dado: 1 parada acima do teto do cálculo, 2 agendadas antes do preparo, 3 com entregador do parceiro, origin",
      );
    },
  );
});

test("R2-B6 (roteiro): codigo desconhecido, parametro ilegivel ou servidor antigo (sem `reasonCodes`) caem no texto de `reasons`, inteiro", async (t) => {
  const serverText = [
    "2 parada(s) pronta(s) e entregador courier-a disponivel agora",
    "prefixo executado mantido: 1 parada(s)",
  ];
  const unknown = withCodes();
  unknown.suggestion.reasonCodes = [
    { code: "DEPART_NOW", params: { courierId: "courier-a", count: 2 } },
    {
      code: "CODIGO_DE_UM_SERVIDOR_MAIS_NOVO",
      params: { courierId: "courier-a" },
    },
  ];
  const unplacedUnknown = unplacedWithCodes();
  unplacedUnknown.suggestion.reasonCodes[2].params.violation =
    "OUTRA_RESTRICAO";
  const unplacedNoStop = unplacedWithCodes();
  delete unplacedNoStop.suggestion.reasonCodes[3].params.stopId;
  const unreadable = waitingWithCodes();
  unreadable.suggestion.reasonCodes[0].params.readyAt = "nunca";
  const old = withCodes();
  delete old.suggestion.reasonCodes;
  const empty = withCodes();
  empty.suggestion.reasonCodes = [];
  const cases = [
    [
      "codigo novo: a frase do servidor, sem motivo sumido",
      unknown,
      serverText,
    ],
    [
      "hora ilegivel nao vira '~--:--' inventado",
      unreadable,
      ["aguardando prontidao de s3 (forecast: ...)"],
    ],
    [
      "STOP_UNPLACED com restricao desconhecida",
      unplacedUnknown,
      ["sem tempo de viagem na matriz para loja -> s1"],
    ],
    [
      "STOP_UNPLACED sem parada",
      unplacedNoStop,
      ["sem tempo de viagem na matriz para loja -> s1"],
    ],
    ["servidor antigo, sem `reasonCodes`", old, serverText],
    ["registro antigo, `reasonCodes: []`", empty, serverText],
  ];
  for (const [label, data, expected] of cases) {
    await t.test(label, async (st) => {
      const view = await mount(st, { data });
      assert.deepEqual(reasonLines(view), expected);
    });
  }
});

test("R2-B6 (roteiro, en-US): com codigos, nenhuma frase em portugues nos motivos; hora no locale en-US e no fuso da filial", async (t) => {
  const { default: i18next } = await import("i18next");
  const { default: enUS } = await import("../i18n/locales/en-US.ts");
  i18next.addResourceBundle("en-US", "translation", enUS, true, true);
  // Como no app: a rota de entregas traz a parte `delivery` no idioma ativo,
  // e o chunk do cartao traz a parte `sinapse` (`delivery.sinapse` mora nela
  // desde 28/09/2026, Entregas V3 8.2).
  const { default: enUSDelivery } =
    await import("../i18n/locales/parts/en-US.delivery.ts");
  i18next.addResourceBundle("en-US", "translation", enUSDelivery, true, true);
  const { default: enUSSinapse } =
    await import("../i18n/locales/parts/en-US.sinapse.ts");
  i18next.addResourceBundle("en-US", "translation", enUSSinapse, true, true);
  await i18next.changeLanguage("en-US");
  configureFormatting({
    locale: "en-US",
    currency: "BRL",
    timeZone: "America/Sao_Paulo",
  });
  t.after(async () => {
    await i18next.changeLanguage("pt-BR");
    configureFormatting({
      locale: "pt-BR",
      currency: "BRL",
      timeZone: "America/Sao_Paulo",
    });
  });
  const enTime = (value) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  const PORTUGUESE =
    /[ãõçáéíóúâêô]|\b(aguardando|pronto|prontos|pedidos?|entregador|paradas?|livre|loja|trechos?|prontidao|disponivel|mantid[oa]s?)\b/i;
  const noPortuguese = (lines) => {
    for (const line of lines)
      assert.doesNotMatch(line, PORTUGUESE, `portugues no en-US: "${line}"`);
  };
  await t.test("leave now", async (st) => {
    const view = await mount(st, { data: withCodes() });
    const lines = reasonLines(view);
    assert.deepEqual(lines, [
      "2 orders ready and Ana at the store",
      "1 completed stop kept",
      "3 legs estimated",
      "calculation stopped at the time limit",
    ]);
    noPortuguese(lines);
    // O proprio titulo tambem esta em ingles (catalogo), para o motivo nao
    // ser a unica linha traduzida.
    assert.equal(
      text(view.$(".rd-sinapse-title")),
      "Leave now with Ana · 2 orders",
    );
  });
  await t.test("waiting", async (st) => {
    const waiting = await mount(st, { data: waitingWithCodes() });
    const lines = reasonLines(waiting);
    assert.deepEqual(lines, [
      `waiting for 1003 (ready ~${enTime(iso(5))})`,
      `Bruno free at ${enTime(iso(7))}`,
      `Bruno was due back at ${enTime(iso(-3))}, still out`,
      "order outside the snapshot has no readiness forecast",
      "no courier available",
      "Bruno has no time to be free",
    ]);
    noPortuguese(lines);
  });
  await t.test(
    "missing leg, unplaced stop and the `missing` counts",
    async (st) => {
      const view = await mount(st, { data: unplacedWithCodes() });
      const lines = reasonLines(view);
      assert.deepEqual(lines, [
        "no travel time store → 1001: times from there on are not estimates",
        "no travel time 1001 → 1002: times from there on are not estimates",
        "1001 left out: over the load",
        "1002 left out: stop limit per run",
        "1003 left out: not ready in time",
        "1001 left out: no travel time",
      ]);
      noPortuguese(lines);
      assert.equal(
        text(view.$(".rd-sinapse-missing")),
        "No data: 1 stop over the calculation cap, 2 scheduled before prep, 3 with the partner's courier, origin",
      );
    },
  );
});
