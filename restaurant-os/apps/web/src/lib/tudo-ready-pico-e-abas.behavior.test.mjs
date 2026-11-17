import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, deferred, flush, loadComponent, mount } from "./test-support/component-harness.mjs";
import { createVirtualTimers } from "./testing/load-cjs.mjs";

/*
 * CONSERTOS DA CACA DE 16/11 NO MOTOR DO PRONTO (grupo C4 G4), montados de
 * verdade (React + jsdom), com a API falsa e o relogio do teste.
 *
 *  - H5a-1: no pico, cada confirmacao gravada relia o quadro inteiro (4
 *    consultas de pedidos, mais filas e mesas) e a Tela de Tudo estourava o
 *    teto de 100 leituras por minuto do GET /orders (429). Agora o lote rele
 *    UMA vez, a releitura em voo junta as seguintes, e o 429 faz recuar.
 *  - R2-4: o retorno do +5 contava da hora do TOQUE; com a API lenta, o
 *    "Mais 5 min." e o Desfazer do +5 duravam 0 ms. Agora contam da RESPOSTA,
 *    nunca menos que os 2,4 s do retorno; e o `say` com 0 ms usa o padrao.
 *  - R2-6: duas abas do mesmo navegador gravam o MESMO envelope da espera
 *    guardada; a gravacao de uma apagava a espera da outra, e o F5 nela perdia
 *    o toque sem aviso. Agora cada aba funde as entradas das outras.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider, QueryObserver } = require("@tanstack/react-query");

const BASE = Date.parse("2026-11-15T22:00:00.000Z");
const MINUTE = 60_000;
const SCOPE = { tenantId: "tenant-a", branchId: "branch-a", userId: "user-a" };

function t(key, values) {
  const entries = Object.entries(values ?? {});
  return `T:${key}${entries.length ? `|${entries.map(([name, value]) => `${name}=${value}`).join(",")}` : ""}`;
}
const translation = { t };

/** A API falsa do pronto: grava cada chamada e responde pelo que o teste mandou. */
const server = { current: null };
function fakeServer() {
  const calls = { confirm: [], snooze: [], undo: [] };
  const replies = { confirm: new Map(), snooze: [] };
  return {
    calls,
    replies,
    api: {
      async confirm(token, orderId, input, idempotencyKey) {
        calls.confirm.push({ token, orderId, input, idempotencyKey });
        const reply = replies.confirm.get(orderId)?.shift();
        if (reply) return reply(orderId);
        return confirmed(orderId);
      },
      async snooze(token, orderId, ticketIds, idempotencyKey) {
        calls.snooze.push({ token, orderId, ticketIds, idempotencyKey });
        const reply = replies.snooze.shift();
        if (reply) return reply(orderId);
        return snoozed(orderId);
      },
      async undoSnooze(token, orderId, snoozeToken) {
        calls.undo.push({ token, orderId, snoozeToken });
        return { orderId, outcome: "UNDONE", dueAt: null, serverNow: new Date(BASE).toISOString() };
      },
    },
  };
}
const tudoReadyApi = {
  clock: async () => {
    throw new Error("o gancho nao le o relogio");
  },
  confirm: (...args) => server.current.api.confirm(...args),
  snooze: (...args) => server.current.api.snooze(...args),
  undoSnooze: (...args) => server.current.api.undoSnooze(...args),
};

function confirmed(orderId) {
  return {
    orderId,
    outcome: "CONFIRMED",
    orderStatus: "READY",
    tickets: [{ id: `t-${orderId}`, status: "READY", readyAt: new Date(BASE).toISOString(), readyHow: "TIME_CONFIRMED", readyByName: null }],
    channelNotice: "NONE",
    serverNow: new Date(BASE).toISOString(),
  };
}

function snoozed(orderId) {
  return {
    orderId,
    outcome: "SNOOZED",
    dueAt: new Date(BASE + 5 * MINUTE).toISOString(),
    deadlineAt: new Date(BASE + 20 * MINUTE).toISOString(),
    snoozeToken: new Date(BASE).toISOString(),
    serverNow: new Date(BASE).toISOString(),
  };
}

function refusal(status, code) {
  const error = new Error(code ?? `http_${status}`);
  error.status = status;
  error.kind = status === 409 ? "conflict" : "validation";
  error.payload = { code };
  return error;
}

const stubs = {
  "react-i18next": { ...require("react-i18next"), useTranslation: () => translation },
  "./tudo-client": { tudoReadyApi },
  "./tudo-ready-locale": { ensureTudoReadyLocale: () => Promise.resolve() },
  "./tudo-view": {
    clock: (value) => new Date(typeof value === "number" ? value : Date.parse(value)).toISOString().slice(11, 16),
  },
  "../../lib/operator-error": {
    serverErrorCode: (error) => {
      const code = error?.payload?.code;
      return typeof code === "string" ? code : null;
    },
    operatorErrorMessage: (_error, _t, fallback) => fallback,
  },
};
const { useTudoReady } = loadComponent("features/tudo/use-tudo-ready.ts", stubs);
const model = loadComponent("features/tudo/tudo-model.ts");

/**
 * O aparelho: relogio virtual, armazenamento e rede. `tab()` da uma aba do
 * mesmo navegador (o mesmo localStorage e o mesmo relogio); `kill()` e o F5
 * dela: o JavaScript da aba some (os timers dela nao rodam mais e ela nao
 * grava nada), e so o que estava no armazenamento sobrevive.
 */
function browser() {
  const timers = createVirtualTimers();
  const store = new Map();
  let keys = 0;
  const tab = () => {
    let alive = true;
    return {
      kill() {
        alive = false;
      },
      env: {
        now: () => BASE + timers.now,
        setTimeout: (callback, ms) =>
          timers.setTimeout(() => {
            if (alive) callback();
          }, ms),
        clearTimeout: (id) => timers.clearTimeout(id),
        storage: () =>
          alive
            ? {
                getItem: (name) => (store.has(name) ? store.get(name) : null),
                setItem: (name, value) => store.set(name, String(value)),
                removeItem: (name) => store.delete(name),
              }
            : null,
        online: () => alive,
        onOnline: () => () => undefined,
        onStorage: () => () => undefined,
        newKey: () => `key-${++keys}`,
      },
    };
  };
  return { timers, store, tab };
}

async function settle() {
  for (let round = 0; round < 4; round += 1) await flush();
}

async function advance(b, ms) {
  await act(async () => {
    b.timers.advance(ms);
  });
  await settle();
}

function card(id, overrides = {}) {
  return {
    key: `order:${id}`,
    stage: "prep",
    orderId: id,
    ticketId: null,
    deliveryId: null,
    deliveryStatus: null,
    deliveryVersion: null,
    courierId: null,
    source: "house",
    kind: "takeaway",
    code: id,
    name: `Pedido ${id}`,
    tickets: [{ id: `t-${id}`, status: "IN_PREPARATION", kitchenStation: { type: "KITCHEN" } }],
    clock: {
      startAt: BASE - 41 * MINUTE,
      dueAt: BASE - MINUTE,
      deadlineAt: BASE + 19 * MINUTE,
      nearMs: 5 * MINUTE,
      addedAt: null,
      noPrep: false,
    },
    due: "due",
    inGroup: true,
    confirmable: true,
    flow: "houseTakeaway",
    cancelRequested: false,
    cancelledByPartner: false,
    readyAt: null,
    readyHow: null,
    readyByName: null,
    notifyUntil: null,
    notifyFailed: false,
    leftEarly: false,
    order: null,
    ...overrides,
  };
}

const boardOf = (...cards) => new Map(cards.map((entry) => [entry.key, entry]));

/**
 * Monta o gancho numa aba. `refresh` grava cada releitura (o escopo e a hora)
 * e responde pelo `answer` do teste (o resultado da releitura, ou uma promessa).
 */
async function open({ tab, srv, cards, answer } = {}) {
  server.current = srv;
  const said = [];
  const rereads = [];
  const ui = { ready: null, said, rereads };
  function Probe(props) {
    ui.ready = useTudoReady(props);
    return null;
  }
  ui.props = {
    token: "tok",
    scope: SCOPE,
    cards: cards ?? boardOf(card("o1")),
    mode: "clock",
    offsetMs: 0,
    say: (key, tone, text, ms) => said.push({ key, tone, text, ms }),
    clearFeedback: () => undefined,
    refresh: (scope) => {
      rereads.push({ scope, at: tab.env.now() - BASE });
      return answer ? answer(rereads.length) : Promise.resolve({ throttledMs: 0 });
    },
    env: tab.env,
  };
  ui.view = await mount(Probe, ui.props);
  ui.act = async (run) => {
    let value;
    await act(async () => {
      value = await run(ui.ready);
    });
    await settle();
    return value;
  };
  return ui;
}

const scopeKey = model.readyPendingScope("tenant-a", "branch-a", "user-a");
const stored = (b) => model.parseReadyPending(b.store.get(model.readyPendingKey(scopeKey)) ?? null, scopeKey);

/* --------------------------------- H5a-1 --------------------------------- */

test("H5a-1: 'Confirmar os 4' rele o quadro UMA vez, no fim do lote (com recusa no meio), e nao uma por pedido", async () => {
  const b = browser();
  const srv = fakeServer();
  const cards = ["o1", "o2", "o3", "o4"].map((id) => card(id));
  srv.replies.confirm.set("o3", [
    () => {
      throw refusal(409, "ORDER_READY_CHANGED");
    },
  ]);
  const ui = await open({ tab: b.tab(), srv, cards: boardOf(...cards) });
  assert.equal(await ui.act((ready) => ready.confirmMany(cards)), 4);
  await advance(b, 4_999);
  assert.equal(srv.calls.confirm.length, 0);
  await advance(b, 200);
  assert.equal(srv.calls.confirm.length, 4, "o lote nao foi um por um ate o fim");
  assert.equal(ui.ready.batch?.state, "done");
  assert.equal(ui.rereads.length, 1, `o lote releu o quadro ${ui.rereads.length} vezes (uma por pedido estoura o teto do GET /orders)`);
  assert.deepEqual(ui.rereads[0].scope, { orders: true, delivery: true }, "a releitura do lote perdeu as entregas");
  await advance(b, 5 * MINUTE);
  assert.equal(ui.rereads.length, 1, "uma releitura atrasada a mais depois do lote");
  await ui.view.unmount();
});

test("H5a-1: releitura em voo junta as confirmacoes seguintes numa so, depois dela", async () => {
  const b = browser();
  const srv = fakeServer();
  const cards = ["o1", "o2", "o3"].map((id) => card(id));
  const first = deferred();
  const ui = await open({
    tab: b.tab(),
    srv,
    cards: boardOf(...cards),
    answer: (n) => (n === 1 ? first.promise : Promise.resolve({ throttledMs: 0 })),
  });
  await ui.act((ready) => ready.confirm(cards[0]));
  await advance(b, 5_000);
  assert.equal(ui.rereads.length, 1, "um toque sozinho releu na hora");
  // Mais dois toques, cada um gravado enquanto a primeira leitura nao voltou.
  await ui.act((ready) => ready.confirm(cards[1]));
  await advance(b, 1_000);
  await ui.act((ready) => ready.confirm(cards[2]));
  await advance(b, 4_000);
  await advance(b, 1_000);
  assert.equal(srv.calls.confirm.length, 3);
  assert.equal(ui.rereads.length, 1, "a releitura em voo nao juntou as seguintes");
  await act(async () => first.resolve({ throttledMs: 0 }));
  await settle();
  assert.equal(ui.rereads.length, 2, "as confirmacoes do meio nao releram depois da leitura em voo");
  await advance(b, MINUTE);
  assert.equal(ui.rereads.length, 2);
  await ui.view.unmount();
});

test("H5a-1: o 429 na releitura faz recuar (Retry-After), e o quadro rele uma vez so depois do recuo", async () => {
  const b = browser();
  const srv = fakeServer();
  const cards = ["o1", "o2", "o3"].map((id) => card(id));
  const ui = await open({
    tab: b.tab(),
    srv,
    cards: boardOf(...cards),
    answer: (n) => Promise.resolve({ throttledMs: n === 1 ? 20_000 : 0 }),
  });
  await ui.act((ready) => ready.confirm(cards[0]));
  await advance(b, 5_000);
  assert.equal(ui.rereads.length, 1);
  const throttledAt = ui.rereads[0].at;
  // Outra confirmacao gravada dentro do recuo: nao rele agora.
  await ui.act((ready) => ready.confirm(cards[1]));
  await advance(b, 5_000);
  assert.equal(srv.calls.confirm.length, 2);
  assert.equal(ui.rereads.length, 1, "releu dentro do recuo do 429");
  await advance(b, throttledAt + 20_000 - 10_000 - 1);
  assert.equal(ui.rereads.length, 1, "releu antes do fim do recuo");
  await advance(b, 1);
  assert.equal(ui.rereads.length, 2, "depois do recuo o quadro nao releu");
  assert.deepEqual(ui.rereads[1].scope, { orders: true, delivery: true });
  await advance(b, MINUTE);
  assert.equal(ui.rereads.length, 2, "o recuo virou releitura em laco");
  // Sem 429, a proxima confirmacao rele na hora de novo.
  await ui.act((ready) => ready.confirm(cards[2]));
  await advance(b, 5_000);
  assert.equal(ui.rereads.length, 3, "o recuo ficou depois da leitura boa");
  await ui.view.unmount();
});

/* ------------------------- H5a-1: use-tudo-actions ------------------------- */

function loadActions() {
  return loadComponent("features/tudo/use-tudo-actions.ts", {
    "react-i18next": { useTranslation: () => translation },
    "../../lib/api": { api: {} },
    "../../lib/order-amend-client": { orderAmendApi: {} },
    "../../lib/operator-error": stubs["../../lib/operator-error"],
    "../../realtime/delivery-query-invalidation": { invalidateDeliveryQueries: async () => undefined },
    "./tudo-client": { tudoDeliveryApi: {} },
    "./tudo-model": { ticketLane: () => null },
    "./tudo-ready-locale": { ensureTudoReadyLocale: () => Promise.resolve() },
  });
}

async function mountActions(client) {
  const { useTudoActions } = loadActions();
  let actions = null;
  function Probe() {
    actions = useTudoActions({ token: "tok", branchId: "branch-a" });
    return null;
  }
  const view = await mount(Probe, {}, (child) => React.createElement(QueryClientProvider, { client }, child));
  return {
    get actions() {
      return actions;
    },
    unmount: () => view.unmount(),
  };
}

async function realWait(ms) {
  await act(async () => {
    await new Promise((done) => setTimeout(done, ms));
  });
  await flush();
}

test("H5a-1: refresh deixa a leitura de pedidos em voo terminar e rele UMA vez depois (nao uma por chamada)", async () => {
  const client = new QueryClient();
  const replies = [];
  let calls = 0;
  const observer = new QueryObserver(client, {
    queryKey: ["orders", "tudo", "IN_PREPARATION", "x"],
    queryFn: () => {
      calls += 1;
      const answer = deferred();
      replies.push(answer);
      return answer.promise;
    },
    retry: false,
    staleTime: 0,
  });
  const stop = observer.subscribe(() => undefined);
  await flush();
  replies[0].resolve([]);
  await flush();
  assert.equal(calls, 1);
  const ui = await mountActions(client);
  // Uma leitura em voo (o relogio da consulta), e duas confirmacoes gravadas no meio dela.
  void observer.refetch();
  await flush();
  assert.equal(calls, 2);
  let done = 0;
  void ui.actions.refresh({ orders: true }).then(() => (done += 1));
  void ui.actions.refresh({ orders: true }).then(() => (done += 1));
  await flush();
  assert.equal(calls, 2, "cada releitura cancelou a leitura em voo e pediu outra ao servidor");
  replies[1].resolve([]);
  await flush();
  await flush();
  assert.equal(calls, 3, "a leitura que veio antes das gravacoes nao ganhou a de depois");
  replies[2].resolve([]);
  await flush();
  await flush();
  assert.equal(done, 2);
  assert.equal(calls, 3);
  stop();
  await ui.unmount();
  client.clear();
});

test("H5a-1: refresh diz quanto recuar quando a leitura de pedidos volta 429 (Retry-After, ou o piso)", async () => {
  for (const [retryAfterSeconds, expected] of [
    [30, 30_000],
    [null, 10_000],
  ]) {
    const client = new QueryClient();
    let fail = false;
    const observer = new QueryObserver(client, {
      queryKey: ["orders", "tudo", "SENT", "x"],
      queryFn: async () => {
        if (!fail) return [];
        const error = new Error("http_429");
        error.status = 429;
        error.kind = "rate";
        error.retryAfterSeconds = retryAfterSeconds;
        throw error;
      },
      retry: false,
      staleTime: 0,
    });
    const stop = observer.subscribe(() => undefined);
    await flush();
    const ui = await mountActions(client);
    let result;
    await act(async () => {
      result = await ui.actions.refresh({ orders: true });
    });
    assert.deepEqual(result, { throttledMs: 0 }, "sem 429 a releitura mandou recuar");
    fail = true;
    await act(async () => {
      result = await ui.actions.refresh({ orders: true, delivery: true });
    });
    assert.deepEqual(result, { throttledMs: expected }, `retryAfterSeconds=${retryAfterSeconds}: o 429 nao chegou ao motor do pronto`);
    await act(async () => {
      result = await ui.actions.refresh({ delivery: true });
    });
    assert.deepEqual(result, { throttledMs: 0 }, "a releitura sem pedidos olhou o 429 dos pedidos");
    stop();
    await ui.unmount();
    client.clear();
  }
});

/* --------------------------------- R2-4 ---------------------------------- */

test("R2-4: +5 com a API lenta: o 'Mais 5 min.' e o Desfazer do +5 contam da RESPOSTA (nunca 0 ms) e o Desfazer arma 300 ms depois de aparecer", async () => {
  for (const [via, slowMs, expected] of [
    ["card", 4_000, 2_400],
    ["card", 1_000, 2_800],
    ["sheet", 2_500, 2_400],
  ]) {
    const b = browser();
    const srv = fakeServer();
    srv.replies.snooze.push(
      (orderId) =>
        new Promise((resolve) => {
          b.timers.setTimeout(() => resolve(snoozed(orderId)), slowMs);
        }),
    );
    const ui = await open({ tab: b.tab(), srv });
    let pending;
    await act(async () => {
      pending = ui.ready.snooze(card("o1"), via);
    });
    await advance(b, slowMs);
    assert.equal(await pending, true);
    await settle();
    const back = ui.said.at(-1);
    assert.equal(back.text, "T:tudo.ready.feedback.snoozed|time=22:05");
    assert.equal(back.ms, expected, `${via} ${slowMs} ms: o retorno do +5 durou ${back.ms} ms`);
    assert.equal(ui.ready.unsnoozeOffers.has("order:o1"), true, `${via} ${slowMs} ms: o Desfazer do +5 sumiu na hora`);
    assert.equal(ui.ready.hints.snoozedFirst.has("order:o1"), true, "o primeiro do fogo sumiu na hora");
    assert.equal(await ui.act((ready) => ready.unsnooze(card("o1"))), false, "o Desfazer aceitou toque no instante em que apareceu");
    await advance(b, expected - 1);
    assert.equal(ui.ready.unsnoozeOffers.has("order:o1"), true, `${via} ${slowMs} ms: o Desfazer do +5 nao durou o retorno`);
    await advance(b, 1);
    assert.equal(ui.ready.unsnoozeOffers.has("order:o1"), false, "o Desfazer do +5 ficou depois do retorno");
    await ui.view.unmount();
  }

  // O Desfazer do +5 lento: aceita 300 ms depois de aparecer.
  const b = browser();
  const srv = fakeServer();
  srv.replies.snooze.push(
    (orderId) =>
      new Promise((resolve) => {
        b.timers.setTimeout(() => resolve(snoozed(orderId)), 4_000);
      }),
  );
  const ui = await open({ tab: b.tab(), srv });
  let pending;
  await act(async () => {
    pending = ui.ready.snooze(card("o1"));
  });
  await advance(b, 4_000);
  await pending;
  await settle();
  await advance(b, 299);
  assert.equal(await ui.act((ready) => ready.unsnooze(card("o1"))), false, "armou antes de 300 ms da resposta");
  await advance(b, 1);
  assert.equal(await ui.act((ready) => ready.unsnooze(card("o1"))), true, "o Desfazer do +5 lento nunca armou");
  assert.equal(srv.calls.undo.length, 1);
  await ui.view.unmount();
});

test("R2-4: o say com 0 ms usa a duracao padrao do tom (nunca apaga no ciclo seguinte)", async () => {
  const client = new QueryClient();
  const ui = await mountActions(client);
  await act(async () => ui.actions.say("order:o1", "ok", "Mais 5 min.", 0));
  await act(async () => ui.actions.say("order:o2", "error", "Nao deu certo.", -5));
  await realWait(80);
  assert.equal(ui.actions.feedback.get("order:o1")?.text, "Mais 5 min.", "o retorno de 0 ms sumiu na hora");
  assert.equal(ui.actions.feedback.get("order:o2")?.text, "Nao deu certo.");
  await act(async () => ui.actions.say("order:o3", "ok", "Curto.", 30));
  await realWait(120);
  assert.equal(ui.actions.feedback.has("order:o3"), false, "a duracao pedida (30 ms) deixou de valer");
  await ui.unmount();
  client.clear();
});

/* --------------------------------- R2-6 ---------------------------------- */

test("R2-6: duas abas do mesmo navegador: a gravacao de uma funde a espera da outra, e o F5 na segunda envia o toque dela", async () => {
  const b = browser();
  const srv = fakeServer();
  const board = boardOf(card("x"), card("y"));
  const tabA = b.tab();
  const tabB = b.tab();
  const a = await open({ tab: tabA, srv, cards: board });
  const bb = await open({ tab: tabB, srv, cards: board });
  // B toca Y; logo depois A toca X.
  assert.equal(await bb.act((ready) => ready.confirm(card("y"))), true);
  const keyY = stored(b).find((entry) => entry.orderId === "y")?.idempotencyKey;
  assert.ok(keyY, "a espera de Y nao foi guardada");
  await advance(b, 500);
  assert.equal(await a.act((ready) => ready.confirm(card("x"))), true);
  assert.deepEqual(
    stored(b).map((entry) => entry.orderId).sort(),
    ["x", "y"],
    "a gravacao da aba A apagou a espera guardada da aba B",
  );
  // A espera de X termina em A (aqui pelo Desfazer): o envelope ainda guarda Y.
  await advance(b, 300);
  assert.equal(await a.act((ready) => ready.undo("order:x")), true);
  assert.deepEqual(stored(b).map((entry) => entry.orderId), ["y"], "o fim da espera em A apagou a espera de Y");
  // F5 na aba B dentro do que falta da espera de Y (o JavaScript dela some).
  await advance(b, 200);
  tabB.kill();
  const reloaded = await open({ tab: b.tab(), srv, cards: board });
  assert.equal(reloaded.ready.waits.has("order:y"), true, "depois do F5 a aba B perdeu o toque em Y");
  assert.equal(reloaded.ready.waits.has("order:x"), false, "o F5 restaurou o que A desfez");
  await advance(b, 3 * MINUTE);
  assert.deepEqual(
    srv.calls.confirm.map((call) => [call.orderId, call.idempotencyKey]),
    [["y", keyY]],
    "Y nao foi enviado depois do F5 (ou foi com outra chave), ou X desfeito foi",
  );
  assert.equal(b.store.size, 0, "o envelope ficou com espera enviada ou marca vencida");
  await reloaded.view.unmount();
  await bb.view.unmount();
  await a.view.unmount();
  assert.equal(srv.calls.confirm.length, 1, "sair da tela reenviou");
});

test("R2-6: o que esta aba enviou, desfez ou descartou sai do envelope; o que outra aba guardou fica", async () => {
  const b = browser();
  const srv = fakeServer();
  const board = boardOf(card("x"), card("y"), card("z"));
  const a = await open({ tab: b.tab(), srv, cards: board });
  const other = b.tab();
  const bb = await open({ tab: other, srv, cards: board });
  await bb.act((ready) => ready.confirm(card("y")));
  other.kill();
  // A toca X e desfaz; toca Z e deixa gravar: Y (da aba que fechou) fica guardado.
  await a.act((ready) => ready.confirm(card("x")));
  await advance(b, 300);
  assert.equal(await a.act((ready) => ready.undo("order:x")), true);
  assert.deepEqual(stored(b).map((entry) => entry.orderId), ["y"], "o Desfazer de A apagou a espera da outra aba");
  await a.act((ready) => ready.confirm(card("z")));
  assert.deepEqual(stored(b).map((entry) => entry.orderId).sort(), ["y", "z"]);
  await advance(b, 5_000);
  assert.deepEqual(srv.calls.confirm.map((call) => call.orderId), ["z"], "A enviou a espera da outra aba sem restaurar");
  assert.deepEqual(stored(b).map((entry) => entry.orderId), ["y"], "o enviado ficou guardado (ou a espera da outra aba sumiu)");
  await a.view.unmount();
  await bb.view.unmount();
});
