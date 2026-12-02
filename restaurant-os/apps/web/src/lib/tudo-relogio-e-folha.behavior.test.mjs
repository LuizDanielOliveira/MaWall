import assert from "node:assert/strict";
import test from "node:test";
import { click, loadComponent, mount } from "./test-support/component-harness.mjs";

/**
 * A TELA DE TUDO: O RELOGIO DO PRONTO E A FOLHA "VER TODOS" (cacada de
 * 16/11/2026, grupo G1). A tela inteira com a API falsa (o mesmo palco de
 * `tudo-screen.behavior.test.mjs`, num arquivo proprio do grupo); o modelo,
 * a diferenca do servidor e a janela de 24 h sao os de verdade.
 *
 *  - H5b-1: falha passageira de GET /kitchen/ready-clock tenta de novo em
 *    15 s tambem com o tempo real ligado (a mesma regra do KDS);
 *  - H5b-2: a releitura que falha guarda a ultima resposta boa (o modo "sem
 *    tela" nao cai para "com tela" num tropeco da API); sem nenhuma, o modo
 *    de antes;
 *  - H3a-4: a janela de 24 h conta pela hora do servidor (aparelho 25 h
 *    adiantado ou 50 h atrasado), com a chave ainda arredondada a 5 min;
 *  - H5a-2: com o Selecionar ligado, a folha "ver todos" abre em modo de
 *    selecao (prototipo aprovado, pronto.html:1810 e 2355): caixa em cada
 *    cartao, sem as acoes avulsas, "Selecionar: toque nos pedidos" e a barra
 *    das acoes no pe; o toque marca, e o "Confirmar pronto (N)" alcanca os
 *    escondidos.
 *
 * Nos do DOM so com `assert.ok(a === b)`.
 */

const NOW = Date.parse("2026-11-07T21:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;

const model = loadComponent("features/tudo/tudo-model.ts");
const tudoData = loadComponent("features/tudo/use-tudo-data.ts");
const kdsClock = loadComponent("kds/kds-ready-clock-context.ts");

const palco = {
  pages: new Map(),
  clock: null,
  clockError: false,
  /** Hora do APARELHO: o relogio da tela e a chegada de cada resposta. */
  device: NOW,
  overflow: 0,
  hook: null,
  calls: [],
  readyInputs: [],
  queries: [],
};

/** O texto da tela: a chave e os valores simples, na ordem. */
const screenT = (key, values) => {
  const shown =
    values && typeof values === "object"
      ? Object.values(values).filter((value) => value !== undefined && value !== null && typeof value !== "object")
      : [];
  return shown.length > 0 ? `${key}:${shown.join("/")}` : key;
};

const SCREEN_AUTH = { token: "tok", user: { id: "u1", tenantId: "t1", branchId: "b1" } };
const SCREEN_HELD = { count: 0, discarded: null, undo() {} };
const EMPTY_LIST = [];
const EMPTY_AWAITING = { items: [] };
const EMPTY_OVERVIEW = { couriers: [], deliveries: [], runs: [] };
const SCREEN_ACTIONS = {
  busy: new Set(),
  feedback: new Map(),
  landed: null,
  say() {},
  land() {},
  clearLanding() {},
  clearFeedback() {},
  errorText: () => "",
  refresh: async () => undefined,
  accept: async () => true,
  acceptMany: async () => ({ ok: 0, failures: [] }),
  markTicketReady: async () => true,
  handOff: async () => true,
  notifyIfood: async () => true,
  dispatch: async () => ({ kind: "out" }),
  swap: async () => ({ ok: 0, failures: [] }),
  remove: async () => ({ ok: 0, failures: [] }),
  settle: async () => true,
  collect: async () => true,
  settleCollect: async () => true,
  cancel: async () => ({ ok: 0, failures: [] }),
  pauseStore: async () => true,
};

/** As paginas por status, com a hora do servidor (NOW) e a mesma identidade a cada render. */
function palcoOrders(list) {
  palco.pages = new Map(
    ["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY"].map((status) => {
      const data = list.filter((order) => order.status === status);
      return [status, { data, total: data.length, page: 1, limit: 60, serverNow: new Date(NOW).toISOString() }];
    }),
  );
}

/** A `useQuery` falsa: responde do palco; a chegada e a hora do aparelho. */
function palcoQuery(options) {
  palco.queries.push(options);
  const key = options.queryKey;
  const answer = (data) => ({
    data,
    isError: false,
    dataUpdatedAt: data === undefined ? 0 : palco.device,
    refetch: async () => undefined,
  });
  if (key[0] === "orders" && key[1] === "tudo") {
    // A chave nova (a janela andou): a resposta anterior como placeholder, buscando, sem hora propria.
    if (palco.placeholder)
      return {
        data: palco.pages.get(key[2]),
        isError: false,
        isSuccess: true,
        isFetching: true,
        isPlaceholderData: true,
        dataUpdatedAt: 0,
        refetch: async () => undefined,
      };
    return answer(palco.pages.get(key[2]));
  }
  if (key[0] === "ready-clock") {
    // Como no TanStack: a releitura que falha deixa a ultima resposta boa em `data`.
    return palco.clockError
      ? {
          data: palco.clock ?? undefined,
          isError: true,
          dataUpdatedAt: palco.clock ? palco.device : 0,
          refetch: async () => undefined,
        }
      : answer(palco.clock ?? undefined);
  }
  if (key[0] === "channel-orders") return answer(EMPTY_AWAITING);
  if (key[0] === "storefront-inbox" || key[0] === "tables") return answer(EMPTY_LIST);
  if (key[0] === "delivery") return answer(EMPTY_OVERVIEW);
  if (key[0] === "cash-register-current") return answer(null);
  return answer(undefined);
}

/** GET /kitchen/ready-clock (hora do servidor: NOW). */
const clockOf = (authority, lateAfterMinutes = 20) => ({
  serverNow: new Date(NOW).toISOString(),
  authority,
  counterOnClock: false,
  overdueAlert: "AT_DEADLINE",
  lateAfterMinutes,
  prepMinutes: { min: 20, max: 40 },
  deliveryExtraMinutes: 15,
  snoozeMinutes: 5,
  snoozeUndoWindowMs: 15_000,
});

/** O gancho do gesto, falso: cada gesto vira uma linha em `palco.calls`. */
function fakeReady() {
  return {
    revision: 0,
    waits: new Map(),
    flash: new Map(),
    unsnoozeOffers: new Map(),
    snoozing: new Set(),
    batch: null,
    hints: {},
    progress: () => null,
    positionArmed: () => true,
    confirm: (target, via) => {
      palco.calls.push(["confirm", target.key, via]);
      return true;
    },
    confirmMany: (targets, via) => {
      palco.calls.push(["confirmMany", targets.map((entry) => entry.key), via]);
      return targets.length;
    },
    undo: () => true,
    undoAll: () => 0,
    snooze: async (target, via) => {
      palco.calls.push(["snooze", target.key, via]);
      return true;
    },
    unsnooze: async () => true,
    armPosition() {},
    releaseTop() {},
  };
}

const START = NOW - 30 * MIN;

/** Retirada da loja online com uma comanda da cozinha que deve estar pronta `dueIn` min a partir de NOW. */
function pedido(id, { dueIn = -2 } = {}) {
  const iso = (at) => new Date(at).toISOString();
  return {
    id,
    code: id,
    status: "IN_PREPARATION",
    channel: "TAKEAWAY",
    origin: "PUBLIC_LINK",
    customerName: `Cliente ${id.toUpperCase()}`,
    customerPhone: null,
    sentAt: iso(START),
    createdAt: iso(START),
    updatedAt: iso(START),
    totalCents: 3000,
    items: [{ id: `i-${id}`, quantity: 1, status: "IN_PREPARATION" }],
    bill: { id: `b-${id}`, totalCents: 3000, paidCents: 0, status: "OPEN" },
    kitchenTickets: [
      {
        id: `k-${id}`,
        status: "IN_PREPARATION",
        createdAt: iso(START),
        readyDueAt: iso(NOW + dueIn * MIN),
        readyDeadlineAt: iso(NOW + (dueIn + 20) * MIN),
        readyAt: null,
        readyHow: null,
        kitchenStation: { id: "s-k", name: "Cozinha", type: "KITCHEN" },
      },
    ],
    delivery: null,
    channelLink: null,
    tableSessionId: null,
    session: null,
  };
}

const screenStubs = {
  "react-i18next": { useTranslation: () => ({ t: screenT }) },
  "@tanstack/react-query": {
    keepPreviousData: (previous) => previous,
    useQuery: (options) => palcoQuery(options),
  },
  "../../lib/api": { api: {} },
  "../../app/use-effective-feature-flags": { useEffectiveFeatureFlags: () => ({}) },
  "../../lib/effective-feature-flags": { channelOrdersQueryPolicy: () => "mount" },
  "../../ui/dialog-presence": { DialogPresence: ({ children }) => children ?? null },
  "../../lib/remote-data-state": {
    deriveRemoteDataState: (input) => {
      palco.remoteInput = input;
      return "ready";
    },
    oldestRemoteUpdate: () => 0,
  },
  "../../lib/section-access": { sectionAllowsAction: () => true, sectionAllowsQuery: () => true },
  "../../auth/use-auth": { useAuth: () => SCREEN_AUTH },
  // O tempo real LIGADO: a falha do relogio precisa tentar de novo mesmo assim.
  "../../realtime/use-realtime": { useRealtimeConnection: () => ({ connected: true }) },
  "../../components/remote-data/RemoteDataBoundary": { RemoteDataBoundary: ({ children }) => children },
  "../../components/remote-data/use-online-status": { useOnlineStatus: () => true },
  // A janela, a diferenca do servidor e o ritmo do relogio sao os de verdade;
  // so o relogio do aparelho e o despertador sao fixos.
  "./use-tudo-data": {
    ...tudoData,
    useTudoClock: (_active, offsetMs = 0) => ({ now: palco.device + offsetMs, resumeEpoch: 0, tick() {} }),
    useWakeAt() {},
  },
  "./use-tudo-actions": { useTudoActions: () => SCREEN_ACTIONS },
  // Os canais na barra (27/11/2026): sem retrato das lojas, a barra fica como
  // era; os paineis so chegam por import() e nao entram nesta montagem.
  "./use-tudo-channels": {
    useTudoChannels: () => ({
      ready: true,
      channels: [],
      pill: { kind: "open" },
      pending: null,
      busy: new Set(),
      issues: new Map(),
      canManagePartners: false,
      request() {},
      undo() {},
      reopen() {},
    }),
  },
  "../../lib/retryable-lazy": { retryableLazyComponent: () => () => null },
  "./use-tudo-ready": {
    useTudoReady: (input) => {
      palco.readyInputs.push(input);
      return palco.hook;
    },
  },
  "./tudo-client": { tudoReadyApi: { clock: () => Promise.resolve(palco.clock) } },
  "./tudo-ready-locale": {
    ensureTudoReadyLocale: () => Promise.resolve(),
    tudoReadyLocaleLoaded: () => true,
  },
  "./tudo-locale": {},
  "./tudo-model": model,
  "./tudo-view": {
    money: (cents) => `R$ ${(cents / 100).toFixed(2)}`,
    clock: () => "20:00",
    firstName: (name) => String(name).trim().split(/\s+/)[0] ?? "",
    initialOf: (name) => String(name).charAt(0).toUpperCase(),
    // Quantos cartoes a coluna esconde (a medicao real precisa de layout).
    useOverflowCount: () => palco.overflow,
    useFitViewport() {},
    useTudoFlip() {},
    prefersReducedMotion: () => false,
  },
  "./TudoMenu": { TudoMenu: () => null },
  "./tudo-collect": {
    tudoCollectBody: () => ({}),
    tudoCollectCta: () => null,
    tudoCollectFailure: () => "uncertain",
  },
  "../../ui/formatters": {
    moneyInputErrorKey: () => "x",
    parseMoneyInput: () => ({ ok: true, cents: 0 }),
  },
  "../../ui/dialog-lifecycle": { useDialogLifecycle() {} },
  "../../ui/press-origin": { applyPressOrigin() {} },
  "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
  "../novo-pedido/novo-pedido-door": {
    HeldDraftsPopover: () => null,
    NovoPedidoModal: () => null,
    prefetchNovoPedido() {},
    useDraftOwner: () => null,
    useHeldDrafts: () => SCREEN_HELD,
  },
  "../../lib/use-landing-seen": { useLandingSeen() {} },
};

let ScreenModule = null;

async function mountScreen({
  orders = [],
  authority = "TIME_CONFIRM",
  lateAfterMinutes = 20,
  clockError = false,
  device = NOW,
  overflow = 0,
} = {}) {
  ScreenModule ??= loadComponent("features/tudo/TudoScreen.tsx", screenStubs);
  if (typeof window.requestIdleCallback !== "function") {
    window.requestIdleCallback = (callback) => window.setTimeout(callback, 1);
    window.cancelIdleCallback = (handle) => window.clearTimeout(handle);
  }
  palcoOrders(orders);
  palco.clock = authority ? clockOf(authority, lateAfterMinutes) : null;
  palco.clockError = clockError;
  palco.device = device;
  palco.overflow = overflow;
  palco.hook = fakeReady();
  palco.calls = [];
  palco.readyInputs = [];
  palco.queries = [];
  const view = await mount(ScreenModule.TudoScreen, {
    accessContext: {},
    onOpenTable() {},
    onGoTo() {},
    onOpenBill() {},
    focusOrderId: null,
  });
  return { view, root: view.element };
}

/** Monta, roda e SEMPRE desmonta: a folha e portal no body, e um caso que falha nao pode sujar o proximo. */
async function withScreen(options, body) {
  const screen = await mountScreen(options);
  try {
    await body(screen);
  } finally {
    await screen.view.unmount();
    for (const node of document.querySelectorAll(".tudo-sheet-backdrop")) node.remove();
  }
}

const columnOf = (root, id) => root.querySelector(`.tudo-col[data-col="${id}"]`);
const sheet = () => document.querySelector(".tudo-sheet");
const ordersFrom = () =>
  palco.queries
    .filter((options) => options.queryKey[0] === "orders" && options.queryKey[1] === "tudo" && options.queryKey[2] !== "landed")
    .map((options) => options.queryKey[3]);

/* ------------------------- H5b-1 e H5b-2 ------------------------------ */

test("H5b-1: a falha passageira do relogio tenta de novo em 15 s com o tempo real ligado; a recusa nao martela", async () => {
  await withScreen({ orders: [pedido("a")] }, async () => {
    const clockQuery = palco.queries.findLast((options) => options.queryKey[0] === "ready-clock");
    assert.equal(typeof clockQuery.refetchInterval, "function", "o ritmo nao olha o erro");
    const at = (state) => clockQuery.refetchInterval({ state });
    assert.equal(at({ status: "error", error: { status: 503 } }), 15_000);
    assert.equal(at({ status: "error", error: new TypeError("Failed to fetch") }), 15_000);
    assert.equal(at({ status: "error", error: { status: 403 } }), false);
    assert.equal(at({ status: "success", error: null }), false);
    assert.equal(clockQuery.staleTime, 300_000);
    assert.equal(clockQuery.refetchIntervalInBackground, false);
  });
});

test("H5b-1: a copia da regra na Tela de Tudo responde igual a do KDS", () => {
  const states = [
    { status: "error", error: { status: 503 } },
    { status: "error", error: { status: 500 } },
    { status: "error", error: { status: 0 } },
    { status: "error", error: null },
    { status: "error", error: new Error("rede") },
    { status: "error", error: { status: 408 } },
    { status: "error", error: { status: 429 } },
    { status: "error", error: { status: 401 } },
    { status: "error", error: { status: 403 } },
    { status: "error", error: { status: 404 } },
    { status: "success", error: null },
    { status: "pending", error: null },
  ];
  for (const state of states) {
    for (const realtime of [true, false]) {
      assert.equal(
        tudoData.readyClockRefetchMs(state, realtime, 300_000),
        kdsClock.readyClockRefetchMs(state, realtime, 300_000),
        JSON.stringify({ state, realtime }),
      );
    }
  }
  assert.equal(tudoData.READY_CLOCK_RETRY_MS, kdsClock.READY_CLOCK_RETRY_MS);
});

test("H5b-2: a releitura que falha guarda a ultima resposta boa: o modo 'sem tela' e os 40 min continuam", async () => {
  await withScreen({ clockError: true, lateAfterMinutes: 40, orders: [pedido("a", { dueIn: -3 })] }, async (screen) => {
    assert.equal(palco.readyInputs.at(-1).mode, "clock", "um tropeco da API trocou o modo para 'com tela'");
    const card = columnOf(screen.root, "prep").querySelector('[data-tudo-flip="order:a"]');
    assert.ok(card !== null);
    assert.equal(card.getAttribute("data-phase"), "due");
  });
});

test("H5b-2: sem nenhuma resposta boa (a primeira leitura falhou), o modo de antes: 'kitchen'", async () => {
  await withScreen({ clockError: true, authority: null, orders: [pedido("a", { dueIn: -3 })] }, async (screen) => {
    assert.equal(palco.readyInputs.at(-1).mode, "kitchen");
  });
});

/* ------------------------------ H3a-4 --------------------------------- */

test("H3a-4: aparelho 25 h ADIANTADO: a janela de 24 h e a do servidor (nao esvazia a tela)", async () => {
  await withScreen({ orders: [pedido("a")], device: NOW + 25 * HOUR }, async (screen) => {
    const expected = tudoData.ordersWindowStart(NOW);
    assert.equal(ordersFrom().at(-1), expected, "a janela ficou na data do aparelho");
    // A chave segue arredondada a 5 min.
    assert.equal(Date.parse(expected) % (5 * MIN), 0);
  });
});

test("H3a-4: aparelho 50 h ATRASADO: a janela nao volta para pedidos de mais de 24 h", async () => {
  await withScreen({ orders: [pedido("a")], device: NOW - 50 * HOUR }, async (screen) => {
    assert.equal(ordersFrom().at(-1), tudoData.ordersWindowStart(NOW));
  });
});

test("H3a-4: com o aparelho certo, a janela de sempre", async () => {
  await withScreen({ orders: [pedido("a")], device: NOW + 400 }, async (screen) => {
    assert.equal(ordersFrom().at(-1), tudoData.ordersWindowStart(NOW));
    assert.ok(new Set(ordersFrom()).size === 1, "a latencia girou a chave");
  });
});

/* ------------------------------ H5a-2 --------------------------------- */

test("H5a-2: Selecionar ligado, a folha 'ver todos' abre em modo de selecao e o 'Confirmar pronto (N)' alcanca os escondidos", async () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  await withScreen({ orders: ids.map((id, index) => pedido(id, { dueIn: -10 + index })), overflow: 3 }, async (screen) => {
    const select = [...screen.root.querySelectorAll(".tudo-top button")].find((button) =>
      button.textContent.includes("tudo.top.select"),
    );
    await click(select);
    const more = columnOf(screen.root, "prep").querySelector(".tudo-more");
    assert.ok(more !== null, "sem o '+ N a confirmar · ver todos'");
    await click(more);
    const folha = sheet();
    assert.ok(folha !== null, "a folha nao abriu");
    assert.match(folha.querySelector("h2").textContent, /tudo\.sheet\.list\.title/);
    // O subtitulo do prototipo e a caixa em cada cartao, sem as acoes avulsas.
    assert.equal(folha.querySelector(".tudo-sheet-titles p")?.textContent, "tudo.sheet.list.picking");
    const boxes = folha.querySelectorAll('.tudo-card input[type="checkbox"]');
    assert.equal(boxes.length, ids.length, "cartao da folha sem caixa");
    assert.equal(folha.querySelectorAll(".tudo-confirm").length, 0, "Confirmar pronto avulso na folha");
    assert.equal(folha.querySelectorAll(".tudo-snooze").length, 0, "+5 avulso na folha");
    // A barra das acoes no pe, ao alcance do polegar.
    const foot = () => folha.querySelector(".tudo-sheet-foot [role='toolbar']");
    assert.ok(foot() !== null, "sem a barra das acoes no pe da folha");
    assert.match(foot().textContent, /tudo\.selection\.hint/);
    // O toque no corpo de um escondido marca (nao abre o detalhe).
    const hidden = folha.querySelector('[data-tudo-flip="order:f"]') ?? folha.querySelectorAll(".tudo-card")[5];
    await click(hidden.querySelector(".tudo-card-line") ?? hidden);
    assert.ok(sheet() === folha, "o toque abriu outra folha");
    assert.match(sheet().querySelector("h2").textContent, /tudo\.sheet\.list\.title/);
    assert.match(foot().textContent, /tudo\.selection\.count:1/);
    // Marca o resto pela caixa e confirma todos pelo pe.
    for (const box of [...folha.querySelectorAll('.tudo-card input[type="checkbox"]')]) {
      if (!box.checked) await click(box);
    }
    const confirmAll = [...foot().querySelectorAll("button")].find((button) =>
      button.textContent.includes("tudo.selection.confirmReady"),
    );
    assert.ok(confirmAll !== undefined, "o pe nao ofereceu Confirmar pronto");
    assert.match(confirmAll.textContent, /tudo\.selection\.confirmReady:6/);
    // Ids unicos: o pe nao repete o id da barra do topo.
    assert.ok(document.querySelectorAll("#tudo-selwhy").length <= 1);
    await click(confirmAll);
    assert.deepEqual(palco.calls, [["confirmMany", ids.map((id) => `order:${id}`), "selection"]]);
    assert.ok(sheet() === null, "a folha ficou aberta depois de confirmar");
    assert.ok(screen.root.querySelector(".tudo-selbar") === null, "o Selecionar nao terminou");
  });
});

test("H5a-2: sem o Selecionar, a folha e a de sempre (sem caixa, sem subtitulo, sem pe; o toque abre o detalhe)", async () => {
  const ids = ["a", "b", "c", "d"];
  await withScreen({ orders: ids.map((id, index) => pedido(id, { dueIn: -10 + index })), overflow: 2 }, async (screen) => {
    await click(columnOf(screen.root, "prep").querySelector(".tudo-more"));
    const folha = sheet();
    assert.ok(folha !== null);
    assert.equal(folha.querySelectorAll('.tudo-card input[type="checkbox"]').length, 0);
    assert.ok(folha.querySelector(".tudo-sheet-titles p") === null);
    assert.ok(folha.querySelector(".tudo-sheet-foot") === null);
    await click(folha.querySelector(".tudo-card-name"));
    assert.doesNotMatch(sheet()?.querySelector("h2")?.textContent ?? "", /tudo\.sheet\.list\.title/);
  });
});
/* ------------------------------------------------------------------ */
/* X-H5a-1 (Integrar, 16/11/2026): o teto do GET /orders               */
/* ------------------------------------------------------------------ */

/*
 * Na conta local, o pico a 1920 ("Confirmar os N" a cada lote, 20 prontos em
 * 43 s) fez 100 a 108 GET /orders: cada evento de pedido do tempo real
 * invalida as 4 consultas da tela (uma por status), e o servidor corta em 100
 * por minuto por pessoa. Vieram 16 respostas 429, e quem deu F5 logo depois
 * viu "Dados indisponiveis agora" (X-R2-4 e X-R2-6). As 4 consultas passam
 * por um balde: ate 16 leituras de uma vez e 72 por minuto depois disso.
 */
test("X-H5a-1: as 4 consultas de pedidos da tela passam pelo teto: o balde cheio sai de uma vez, o resto espera a vez", async () => {
  const { TUDO_ORDERS_BURST: burst, TUDO_ORDERS_PER_MINUTE: perMinute } = tudoData;
  assert.ok(burst + perMinute <= 96, `pior minuto ${burst + perMinute}: o servidor corta em 100 por minuto por pessoa`);
  const api = screenStubs["../../lib/api"].api;
  const saidas = [];
  api.orders = async (_token, params) => {
    saidas.push({ at: Date.now(), status: params.status });
    return { data: [], total: 0, page: 1, limit: 60, serverNow: new Date(NOW).toISOString() };
  };
  try {
    await withScreen({}, async () => {
      const fns = palco.queries
        .filter((options) => options.queryKey[0] === "orders" && options.queryKey[1] === "tudo" && options.queryKey[2] !== "landed")
        .slice(-4)
        .map((options) => options.queryFn);
      assert.equal(fns.length, 4, "as 4 consultas de pedidos da tela");
      // O balde cheio e mais 2 pedidas juntas (o tempo real invalidando as 4 consultas, varias vezes).
      const t0 = Date.now();
      const todas = Array.from({ length: burst + 2 }, (_, i) => fns[i % 4]({ signal: new AbortController().signal }));
      await new Promise((done) => setTimeout(done, 60));
      assert.equal(saidas.length, burst, `${saidas.length} leituras sairam de uma vez (o teto e ${burst})`);
      await Promise.all(todas);
      assert.equal(saidas.length, burst + 2, "toda leitura pedida sai, na vez dela");
      const espera = saidas[burst + 1].at - t0;
      assert.ok(espera >= 1_400, `a ultima leitura saiu ${espera} ms depois (com o balde vazio a vez espera a rodada de 4)`);
    });
  } finally {
    delete api.orders;
  }
});

test("X-H5a-1: o balde nunca deixa passar mais que o teto num minuto (relogio do teste)", async () => {
  let agora = 0;
  const despertadores = [];
  const budget = tudoData.createReadBudget({
    burst: 16,
    perMinute: 72,
    now: () => agora,
    wait: (ms) => new Promise((done) => despertadores.push({ at: agora + ms, done })),
  });
  const saidas = [];
  for (let i = 0; i < 200; i += 1) void budget.take().then(() => saidas.push(agora));
  // O relogio anda de 50 em 50 ms por 3 minutos, acordando quem chegou a vez.
  for (let passo = 0; passo < 3_600; passo += 1) {
    agora += 50;
    for (const d of despertadores.splice(0)) {
      if (d.at <= agora) d.done();
      else despertadores.push(d);
    }
    for (let r = 0; r < 4; r += 1) await Promise.resolve();
  }
  assert.equal(saidas.length, 200, "toda leitura saiu");
  let pior = 0;
  for (let i = 0; i < saidas.length; i += 1) {
    const dentro = saidas.filter((at) => at >= saidas[i] && at < saidas[i] + 60_000).length;
    pior = Math.max(pior, dentro);
  }
  assert.ok(pior <= 100 - 12, `pior minuto: ${pior} leituras (o servidor corta em 100)`);
  assert.ok(pior >= 80, `pior minuto: ${pior} leituras (o balde nao pode travar a tela)`);
});
/*
 * Integrar (16/11/2026, X-R2-2 as 23:05 e X-H5a-1 as 00:05 UTC na conta local):
 * a chave das 4 consultas leva o inicio da janela de 24 h, que anda a cada
 * 5 min. Na chave nova o TanStack mostra a resposta anterior (placeholder),
 * buscando e sem hora propria, e o estado remoto chamava isso de "Atualizacao
 * pendente -- dado anterior preservado": a faixa piscava a cada 5 minutos (e a
 * 768 quebrava em 3 linhas). Cinco minutos numa janela de 24 h e a mesma
 * resposta: vale a hora da leitura anterior, e o "desatualizado" segue os 60 s.
 */
test("Integrar: a janela de 24 h que anda nao vira 'Atualizacao pendente' (vale a hora da leitura anterior)", async () => {
  const real = loadComponent("lib/remote-data-state.ts");
  const props = { accessContext: {}, onOpenTable() {}, onGoTo() {}, onOpenBill() {}, focusOrderId: null };
  try {
    await withScreen({ orders: [pedido("a1")] }, async ({ view }) => {
      const lida = palco.remoteInput;
      assert.equal(real.deriveRemoteDataState({ ...lida, now: palco.device + 1_000 }), "ready", "a tela de partida nao estava em dia");
      palco.placeholder = true;
      await view.render(props);
      const sinais = palco.remoteInput.signals.slice(0, 4);
      assert.equal(sinais.length, 4);
      assert.ok(
        sinais.every((sinal) => sinal.isPlaceholderData === false && sinal.dataUpdatedAt === palco.device),
        `a chave nova foi entregue como placeholder: ${JSON.stringify(sinais.map((sinal) => [sinal.isPlaceholderData, sinal.dataUpdatedAt]))}`,
      );
      assert.equal(
        real.deriveRemoteDataState({ ...palco.remoteInput, now: palco.device + 5_000 }),
        "ready",
        "a janela andou e a tela disse Atualizacao pendente",
      );
      // Passados os 60 s da leitura anterior sem a nova, ai sim e desatualizado.
      assert.equal(real.deriveRemoteDataState({ ...palco.remoteInput, now: palco.device + 61_000 }), "stale-refetch");
    });
  } finally {
    palco.placeholder = false;
  }
});
/*
 * Integrar (16/11/2026, E-10 na conta local): com o balde vazio, as 4 consultas
 * saiam uma a cada ~830 ms. O pedido que passou de IN_PREPARATION a READY sumia
 * das duas paginas no meio (a de preparo ja relida, a de prontos ainda nao): o
 * cartao piscava ausente e a folha "1 de 5" do pedido fechava sozinha. Com o
 * balde vazio, a vez espera as 4 leituras e elas saem juntas; o teto e o mesmo.
 */
test("Integrar: com o balde vazio as 4 leituras da rodada saem juntas, e o teto do minuto continua", async () => {
  let agora = 0;
  const despertadores = [];
  const budget = tudoData.createReadBudget({
    burst: 16,
    perMinute: 72,
    group: 4,
    now: () => agora,
    wait: (ms) => new Promise((done) => despertadores.push({ at: agora + ms, done })),
  });
  const saidas = [];
  const andar = async (ms) => {
    for (let passo = 0; passo < ms / 10; passo += 1) {
      agora += 10;
      for (const d of despertadores.splice(0)) {
        if (d.at <= agora) d.done();
        else despertadores.push(d);
      }
      for (let r = 0; r < 80; r += 1) await Promise.resolve();
    }
  };
  // 16 de uma vez esvaziam o balde; a rodada seguinte (4) espera e sai junta.
  for (let i = 0; i < 20; i += 1) void budget.take().then(() => saidas.push(agora));
  await andar(10);
  assert.equal(saidas.length, 16);
  await andar(6_000);
  assert.equal(saidas.length, 20, "a rodada seguinte nao saiu");
  const rodada = saidas.slice(16);
  assert.ok(Math.max(...rodada) - Math.min(...rodada) <= 10, `as 4 leituras sairam espalhadas: ${JSON.stringify(rodada)}`);
  // O teto do minuto continua: 200 leituras em rodadas de 4 por 3 minutos.
  for (let i = 0; i < 180; i += 1) void budget.take().then(() => saidas.push(agora));
  await andar(180_000);
  assert.equal(saidas.length, 200);
  let pior = 0;
  for (let i = 0; i < saidas.length; i += 1) {
    pior = Math.max(pior, saidas.filter((at) => at >= saidas[i] && at < saidas[i] + 60_000).length);
  }
  assert.ok(pior <= 88, `pior minuto: ${pior} leituras (o servidor corta em 100)`);
});
