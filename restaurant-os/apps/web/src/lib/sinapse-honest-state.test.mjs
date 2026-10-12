import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * A SINAPSE NÃO PODE DIZER "SOB CONTROLE" QUANDO NÃO CONSEGUE LER O RESTAURANTE.
 *
 * Até 02/09/2026 o estado do turno derivava `degraded` de duas coisas erradas:
 * o campo `source` do briefing e um regex sobre o texto de interface do agente
 * Zelador (`/modo local|local mode/`). Com a API fora do ar não há briefing nem
 * agente — as duas condições viram falso — e o painel exibia "Sob controle ·
 * Turno aberto e ainda sem movimento" sobre zero mesas, zero pedidos e zero
 * pratos: uma medição inventada, no lugar mais nobre da tela.
 *
 * O contrato aqui é comportamental, não textual: o modelo recebe o ESTADO das
 * consultas (`{ state, data }`) e é executado de verdade com o dado de um turno
 * calmo. Reprova no código anterior porque `buildShiftStatus` ignorava o estado
 * e devolvia `controlled`.
 *
 * Ambiente: `node --test` puro, sem DOM. O modelo é `.ts` com imports só de
 * tipo; o hook abaixo transpila com o esbuild que o Vite já traz — nada novo é
 * instalado (mesma técnica de safe-error-boundary.behavior.test.mjs).
 */

const requireFromApp = createRequire(import.meta.url);
const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))(
  "esbuild",
);

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        for (const extension of [".ts", ".tsx"]) {
          try {
            return nextResolve(`${specifier}${extension}`, context);
          } catch {
            // tenta a próxima extensão
          }
        }
      }
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) {
      return {
        format: "module",
        source: "export default {};",
        shortCircuit: true,
      };
    }
    if (url.endsWith(".ts") || url.endsWith(".tsx")) {
      const file = fileURLToPath(url);
      const { code } = esbuild.transformSync(readFileSync(file, "utf8"), {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        format: "esm",
        jsx: "automatic",
        sourcefile: file,
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const sources = await import("../components/brain/brain-sources.ts");
const model = await import("../components/brain/shift-command-model.ts");

/** Tradutor que devolve a chave: a asserção é sobre QUAL frase, não o texto. */
const t = (key) => key;

const ready = (data) => ({ state: "ready", data });
const failed = () => ({ state: "error", data: null });
const loading = () => ({ state: "loading", data: null });
const forbidden = () => ({ state: "forbidden", data: null });
const paused = () => ({ state: "paused", data: null });

/** Um turno calmo: zero em tudo — a leitura que a tela antiga chamava de "sob controle". */
function quietData(overrides = {}) {
  return {
    metrics: {
      mesasAbertas: 0,
      mesasEmAtencao: 0,
      pedidosAtivos: 0,
      pedidosSubLabel: "",
      emPreparo: 0,
      emPreparoNoPrazo: 0,
      prontos: 0,
      prontosSubLabel: "",
      aguardPgto: 0,
      aguardPgtoCents: 0,
      faturamentoCents: 0,
      faturamentoVsMediaPct: null,
      paymentAmountsKnown: true,
    },
    vitals: {
      cargaCozinhaPct: 0,
      pratosAtivos: 0,
      ocupacaoSalaoPct: 0,
      guests: 0,
      totalSeats: 0,
      filaPagamento: 0,
      ritmoPedidos: 0,
    },
    kitchenFlow: { fila: [], emPreparo: [], pronto: [], servido: [] },
    kitchenLoad: {
      activeCount: 0,
      overdueCount: 0,
      avgPrepMin: null,
      targetMin: null,
      matchedAvgPrepMin: null,
      withTargetCount: 0,
      withoutTargetCount: 0,
    },
    shiftState: "open",
    shiftOpenedAt: null,
    isLoading: false,
    sources: {
      tables: ready([]),
      orders: ready({ orders: { activeCount: 0, createdLastHour: 0 } }),
      kitchen: ready([]),
      bar: ready([]),
      shiftCurrent: ready(null),
    },
    ...overrides,
  };
}

function statusWith(readability, extra = {}) {
  return model.buildShiftStatus({
    t,
    data: quietData(),
    brain: null,
    readability,
    priorities: [],
    phase: "live",
    staleReadingMin: null,
    providerMode: null,
    ...extra,
  });
}

/* ------------------------------ o envelope ------------------------------ */

test("sourceFromQuery: cada estado da consulta vira um estado nomeado, nunca um vazio ambíguo", () => {
  const base = {
    data: undefined,
    isPending: true,
    isError: false,
    isPaused: false,
    isSuccess: false,
    fetchStatus: "fetching",
    error: null,
    failureCount: 0,
  };
  const from = (patch, options = { enabled: true }) =>
    sources.sourceFromQuery({ ...base, ...patch }, options).state;

  assert.equal(from({}), "loading", "primeira leitura em curso");
  assert.equal(
    from({ isPending: true, isPaused: true, fetchStatus: "paused" }),
    "paused",
    "navegador sem rede",
  );
  assert.equal(
    from({
      isPending: false,
      isError: true,
      error: { status: 503 },
    }),
    "error",
    "5xx é erro, mesmo que haja cache",
  );
  assert.equal(
    from({
      isPending: false,
      isError: true,
      error: { status: 403 },
    }),
    "forbidden",
    "403 é permissão, não pane",
  );
  assert.equal(
    from({
      isPending: false,
      isError: true,
      error: { status: 404 },
    }),
    "unavailable",
    "404/501 é 'este serviço não tem o dado'",
  );
  assert.equal(
    from({ isPending: false, isSuccess: true, data: [] }),
    "ready",
    "lista vazia com sucesso É medição: zero de verdade",
  );
  assert.equal(
    from({ isPending: false, isSuccess: true, data: [], failureCount: 2 }),
    "stale",
    "sucesso antigo com reconfirmação falhando",
  );
  assert.equal(from({}, { enabled: false }), "off", "consulta desligada");
  assert.equal(
    from({}, { enabled: true, permitted: false }),
    "forbidden",
    "desligada por permissão ausente é 'você não vê', não 'carregando'",
  );
});

/* ------------------------------ o veredito ------------------------------ */

test("API caída: o turno diz que não sabe, nunca 'sob controle'", () => {
  const readability = sources.shiftReadability({
    required: [failed(), failed(), failed()],
    contextual: [failed(), failed()],
    intelligence: [failed(), failed(), failed()],
  });
  assert.equal(readability.verdict, "unreachable");

  const status = statusWith(readability);
  assert.equal(status.health, "unknown");
  assert.equal(status.label, "shift.state.unreadable");
  assert.equal(status.sentence, "shift.state.unreachableSentence");
  assert.notEqual(status.label, "shift.state.controlled");
});

test("primeira leitura em curso: 'lendo', não 'turno sem movimento'", () => {
  const readability = sources.shiftReadability({
    required: [loading(), loading(), loading()],
    contextual: [loading(), loading()],
    intelligence: [loading(), loading(), loading()],
  });
  assert.equal(readability.verdict, "loading");
  const status = statusWith(readability);
  assert.equal(status.health, "unknown");
  assert.equal(status.label, "shift.state.reading");
  assert.equal(status.sentence, "shift.state.readingSentence");
});

test("sem rede no aparelho: o veredito é 'offline', com frase própria", () => {
  const readability = sources.shiftReadability({
    required: [paused(), ready([]), ready(null)],
    contextual: [ready([]), ready(null)],
    intelligence: [ready(null), ready([]), ready([])],
  });
  assert.equal(readability.verdict, "offline");
  assert.equal(statusWith(readability).sentence, "shift.state.offlineSentence");
});

test("sem permissão para ler o salão: 'você não vê', não 'zero mesas'", () => {
  const readability = sources.shiftReadability({
    required: [forbidden(), ready([]), ready(null)],
    contextual: [ready([]), ready(null)],
    intelligence: [ready(null), ready([]), ready([])],
  });
  assert.equal(readability.verdict, "forbidden");
  assert.equal(
    statusWith(readability).sentence,
    "shift.state.forbiddenSentence",
  );
});

test("fonte contextual sem permissão (bar, caixa) não bloqueia o veredito", () => {
  const readability = sources.shiftReadability({
    required: [ready([]), ready([]), ready(null)],
    contextual: [forbidden(), { state: "off", data: null }],
    intelligence: [ready(null), ready([]), ready([])],
  });
  assert.equal(readability.verdict, "ready");
});

test("fonte contextual em erro (bar caiu) torna a leitura indisponível", () => {
  const readability = sources.shiftReadability({
    required: [ready([]), ready([]), ready(null)],
    contextual: [failed(), ready(null)],
    intelligence: [ready(null), ready([]), ready([])],
  });
  assert.equal(readability.verdict, "unreachable");
});

test("base lida e inteligência fora: 'modo limitado', e a operação segue", () => {
  const readability = sources.shiftReadability({
    required: [ready([]), ready([]), ready(null)],
    contextual: [ready([]), ready(null)],
    intelligence: [failed(), ready([]), ready([])],
  });
  assert.equal(readability.verdict, "limited");
  const status = statusWith(readability);
  assert.equal(status.health, "limited");
  assert.equal(status.sentence, "shift.state.limitedSentence");
});

test("provedor em modo determinístico (campo tipado do briefing) também é 'limitado'", () => {
  const readability = sources.shiftReadability({
    required: [ready([]), ready([]), ready(null)],
    contextual: [ready([]), ready(null)],
    intelligence: [ready(null), ready([]), ready([])],
  });
  assert.equal(readability.verdict, "ready");
  const status = statusWith(readability, { providerMode: "deterministic" });
  assert.equal(status.health, "limited");
});

test("tudo lido e calmo: continua 'sob controle' (a correção não inventa alarme)", () => {
  const readability = sources.shiftReadability({
    required: [ready([]), ready([]), ready(null)],
    contextual: [ready([]), ready(null)],
    intelligence: [ready(null), ready([]), ready([])],
  });
  const status = statusWith(readability);
  assert.equal(status.health, "controlled");
  assert.equal(status.sentence, "shift.state.quietSentence");
});

test("leitura indisponível vence a leitura atrasada: a frase diz o que aconteceu", () => {
  const readability = sources.shiftReadability({
    required: [failed(), ready([]), ready(null)],
    contextual: [ready([]), ready(null)],
    intelligence: [ready(null), ready([]), ready([])],
  });
  const status = statusWith(readability, { staleReadingMin: 12 });
  assert.equal(status.sentence, "shift.state.unreachableSentence");
});

/* ---------------------------- a faixa AO VIVO --------------------------- */

test("salão sem leitura: o tile diz 'sem leitura', não '0% · 0 pessoas em 0 lugares'", () => {
  const domains = model.buildLiveDomains({
    t,
    profileSource: ready(null),
    stockSource: ready(null),
    laborSource: ready(null),
    deliverySource: ready(null),
    timeZone: "UTC",
    formatClock: String,
    data: quietData({
      sources: {
        tables: failed(),
        orders: failed(),
        kitchen: ready([]),
        bar: ready([]),
        shiftCurrent: ready(null),
      },
    }),
    profile: null,
    delivery: null,
    canSeeDelivery: false,
    stock: null,
    labor: null,
    formatMoney: (cents) => String(cents),
  });
  const salon = domains.find((domain) => domain.id === "salon");
  const orders = domains.find((domain) => domain.id === "orders");
  assert.ok(salon && orders);
  assert.equal(salon.hasValue, false);
  assert.equal(salon.state, "nodata");
  assert.equal(salon.value, "shift.domain.noReading");
  assert.notEqual(salon.value, "0%");
  assert.equal(orders.hasValue, false);
  assert.notEqual(orders.value, "0");
});

/**
 * O BAR COMPLETA A LEITURA DA COZINHA; NÃO A CONDICIONA (regressão do #206,
 * 05/09/2026). O tile "Cozinha e bar" passou a exigir o bar lido, e todo
 * usuário sem `bar.queue.view` passou a ver "—" com a cozinha lida e certa. A
 * doutrina de `shiftReadability` já dizia o contrário: o bar é contextual —
 * sem permissão, sem sessão ou sem o serviço a leitura segue parcial e honesta;
 * só ERRO, pausa e carregamento a tornam indisponível.
 */
const cozinhaComMedida = {
  activeCount: 2,
  overdueCount: 0,
  avgPrepMin: 12,
  targetMin: 15,
  matchedAvgPrepMin: 12,
  withTargetCount: 2,
  withoutTargetCount: 0,
};

function tileDaCozinha(bar) {
  const domains = model.buildLiveDomains({
    t,
    profileSource: ready(null),
    stockSource: ready(null),
    laborSource: ready(null),
    deliverySource: ready(null),
    timeZone: "UTC",
    formatClock: String,
    data: quietData({
      kitchenLoad: cozinhaComMedida,
      sources: {
        tables: ready([]),
        orders: ready({ orders: { activeCount: 0, createdLastHour: 0 } }),
        kitchen: ready([]),
        bar,
        shiftCurrent: ready(null),
      },
    }),
    profile: null,
    delivery: null,
    canSeeDelivery: false,
    stock: null,
    labor: null,
    formatMoney: (cents) => String(cents),
  });
  const kitchen = domains.find((domain) => domain.id === "kitchen");
  assert.ok(kitchen);
  return kitchen;
}

test("cozinha lida e bar sem permissão, sem sessão ou sem o serviço: a leitura é parcial e honesta, não '—'", () => {
  for (const bar of [
    forbidden(),
    { state: "off", data: null },
    { state: "unavailable", data: null },
    ready([]),
    { state: "stale", data: [] },
  ]) {
    const kitchen = tileDaCozinha(bar);
    assert.equal(kitchen.hasValue, true, bar.state);
    assert.equal(kitchen.state, "ok", bar.state);
    assert.equal(kitchen.value, "shift.domain.minutes", bar.state);
    assert.equal(kitchen.detail, "shift.domain.kitchen.detail", bar.state);
  }
});

test("cozinha lida e bar em erro, pausado ou carregando: sem leitura — '0 no bar' com o bar caído seria zero inventado", () => {
  for (const bar of [failed(), paused(), loading()]) {
    const kitchen = tileDaCozinha(bar);
    assert.equal(kitchen.hasValue, false, bar.state);
    assert.equal(kitchen.state, "nodata", bar.state);
    assert.equal(kitchen.value, "shift.domain.noReading", bar.state);
    assert.equal(kitchen.detail, "shift.domain.noData", bar.state);
    assert.equal(kitchen.needsAction, false, bar.state);
  }
});

test("salão lido e vazio: zero é medição, e o tile mostra o zero", () => {
  const domains = model.buildLiveDomains({
    t,
    profileSource: ready(null),
    stockSource: ready(null),
    laborSource: ready(null),
    deliverySource: ready(null),
    timeZone: "UTC",
    formatClock: String,
    data: quietData(),
    profile: null,
    delivery: null,
    canSeeDelivery: false,
    stock: null,
    labor: null,
    formatMoney: (cents) => String(cents),
  });
  const salon = domains.find((domain) => domain.id === "salon");
  assert.equal(salon.hasValue, true);
  assert.equal(salon.value, "0%");
});

/* ----------------------- a origem do veredito na tela ------------------- */

test("o painel não deriva 'degraded' de regex sobre texto de interface", () => {
  const page = readFileSync(
    new URL("../components/brain/ShiftCommand.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(page, /modo local\|local mode/);
  assert.doesNotMatch(page, /agent\.metric\)/);
  assert.match(page, /shiftReadability\(/);
});

test("o contêiner entrega envelope { state, data } nas fontes obrigatórias, não `?? []`", () => {
  const center = readFileSync(
    new URL("../components/brain/BrainCenter.tsx", import.meta.url),
    "utf8",
  );
  for (const query of [
    "brainQuery",
    "briefingQuery",
    "agentsQuery",
    "actionRecsQuery",
    "forecastQuery",
    "stockQuery",
    "episodesQuery",
    "profileQuery",
    "economicsQuery",
    "autonomyQuery",
    "initiativeQuery",
  ]) {
    assert.doesNotMatch(
      center,
      new RegExp(`${query}\\.data \\?\\? (\\[\\]|null)`),
      `${query} ainda descarta o estado da consulta`,
    );
  }
  assert.match(center, /useSource\(/);
});

/* ------------------------- o Turno redesenhado (11/10) ------------------------- */

/**
 * "HA 128679 MINUTOS" NAO E UMA DATA. O retorno do dono veio com a tela dizendo
 * que a ultima leitura foi "ha 128679 minutos": a idade da leitura passa a ser
 * dita na maior unidade que faz sentido.
 */
test("a idade da leitura sai em minutos, horas ou dias, nunca em milhares de minutos", () => {
  const plural = (key, options) => `${key}:${options?.count}`;
  assert.equal(model.agoPhrase(plural, 4), "shift.ago.minutes:4");
  assert.equal(model.agoPhrase(plural, 59), "shift.ago.minutes:59");
  assert.equal(model.agoPhrase(plural, 60), "shift.ago.hours:1");
  assert.equal(model.agoPhrase(plural, 23 * 60 + 59), "shift.ago.hours:23");
  assert.equal(model.agoPhrase(plural, 24 * 60), "shift.ago.days:1");
  assert.equal(model.agoPhrase(plural, 128679), "shift.ago.days:89");
});

/** O salao em miniatura so existe sobre uma leitura de mesas: nunca casas apagadas fingindo um salao vazio. */
test("o salao em miniatura acompanha a leitura de mesas, e some sem ela", () => {
  const floor = { occupied: 3, service: 1, payment: 1, dirty: 0, free: 3 };
  const salonWith = (tables) =>
    model
      .buildLiveDomains({
        t,
        profileSource: ready(null),
        stockSource: ready(null),
        laborSource: ready(null),
        deliverySource: ready(null),
        timeZone: "UTC",
        formatClock: String,
        data: quietData({
          floor,
          sources: {
            tables,
            orders: ready({ orders: { activeCount: 0, createdLastHour: 0 } }),
            kitchen: ready([]),
            bar: ready([]),
            shiftCurrent: ready(null),
          },
        }),
        profile: null,
        delivery: null,
        canSeeDelivery: false,
        stock: null,
        labor: null,
        formatMoney: (cents) => String(cents),
      })
      .find((domain) => domain.id === "salon");
  assert.deepEqual(salonWith(ready([])).floor, floor);
  assert.equal(salonWith(failed()).floor, null);
});

/** A curva comeca AGORA: o ponto de partida e a ocupacao lida junto com a previsao. */
test("a previsao leva a ocupacao de agora como ponto de partida do grafico", () => {
  const now = new Date("2026-10-11T19:00:00.000Z");
  const outlook = model.buildOutlook({
    t,
    labor: null,
    now,
    forecast: {
      generatedAt: "2026-10-11T18:59:00.000Z",
      freshness: "fresh",
      validUntil: "2026-10-11T19:20:00.000Z",
      totalTables: 12,
      activeNow: 8,
      windows: [
        { atMin: 30, expectedActive: 9, expectedFree: 3, departures: 1, reservations: 1, walkins: 1 },
        { atMin: 60, expectedActive: 11, expectedFree: 1, departures: 2, reservations: 2, walkins: 1 },
      ],
      fillsInMin: null,
      freeingBeforeFill: 0,
      confidence: 0.8,
    },
  });
  assert.ok(outlook);
  assert.equal(outlook.nowDemand, 8);
  assert.deepEqual(
    outlook.points.map((point) => point.atMin),
    [29, 59],
  );
});
