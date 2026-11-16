import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { React, act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";
import { createVirtualTimers, loadCjs } from "./testing/load-cjs.mjs";

/*
 * O GESTO DO PRONTO PELO TEMPO NA TELA DE TUDO (15/11/2026), montado de
 * verdade (React + jsdom), com a API falsa e o relogio do teste.
 *
 * O que nao pode quebrar: o relogio nunca grava pronto (so o toque); a espera
 * de 5 s manda 0 chamadas antes e exatamente 1 no fim; o Desfazer manda 0;
 * sair da tela no meio envia; o F5 volta a contar, envia ou descarta com
 * aviso; sem rede guarda e envia com a MESMA chave por ate 2 min; o pedido
 * cancelado na espera nao e enviado; o lote vai um por um e diz quantos nao
 * foram; cada recusa tem a frase dela (a parte preguicosa e aguardada); o +5
 * vai na hora e se desfaz; e o tempo real do modo nao rele os pedidos.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider, QueryObserver } = require("@tanstack/react-query");

const BASE = Date.parse("2026-11-15T22:00:00.000Z");
const MINUTE = 60_000;
const SCOPE = { tenantId: "tenant-a", branchId: "branch-a", userId: "user-a" };

/** O texto do teste: a chave e os valores, sempre diferente da chave crua. */
function t(key, values) {
  const entries = Object.entries(values ?? {});
  return `T:${key}${entries.length ? `|${entries.map(([name, value]) => `${name}=${value}`).join(",")}` : ""}`;
}
const translation = { t };

/** A API falsa: grava cada chamada e responde pelo que o teste mandou. */
const server = { current: null };
function fakeServer() {
  const calls = { confirm: [], snooze: [], undo: [] };
  const replies = { confirm: new Map(), snooze: [], undo: [] };
  return {
    calls,
    replies,
    api: {
      async clock() {
        throw new Error("o gancho nao le o relogio");
      },
      async confirm(token, orderId, input, idempotencyKey) {
        calls.confirm.push({ token, orderId, input, idempotencyKey });
        const queue = replies.confirm.get(orderId);
        const reply = queue?.shift();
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
        const reply = replies.undo.shift();
        if (reply) return reply(orderId);
        return { orderId, outcome: "UNDONE", dueAt: null, serverNow: new Date(BASE).toISOString() };
      },
    },
  };
}
const tudoReadyApi = {
  clock: (...args) => server.current.api.clock(...args),
  confirm: (...args) => server.current.api.confirm(...args),
  snooze: (...args) => server.current.api.snooze(...args),
  undoSnooze: (...args) => server.current.api.undoSnooze(...args),
};

function confirmed(orderId, extra = {}) {
  return {
    orderId,
    outcome: "CONFIRMED",
    orderStatus: "READY",
    tickets: [
      {
        id: `t-${orderId}`,
        status: "READY",
        readyAt: new Date(BASE).toISOString(),
        readyHow: "TIME_CONFIRMED",
        readyByName: null,
      },
    ],
    channelNotice: "NONE",
    serverNow: new Date(BASE).toISOString(),
    ...extra,
  };
}

function snoozed(orderId, extra = {}) {
  return {
    orderId,
    outcome: "SNOOZED",
    dueAt: new Date(BASE + 5 * MINUTE).toISOString(),
    deadlineAt: new Date(BASE + 20 * MINUTE).toISOString(),
    snoozeToken: new Date(BASE).toISOString(),
    serverNow: new Date(BASE).toISOString(),
    ...extra,
  };
}

/** A recusa do servidor como o cliente HTTP a entrega (status, kind, corpo). */
function refusal(status, code, extra = {}) {
  const error = new Error(code ?? `http_${status}`);
  error.status = status;
  error.kind =
    status === 403 ? "permission" : status === 409 ? "conflict" : status >= 500 ? "unavailable" : "validation";
  error.payload = code ? { code, ...extra } : { message: "Permissao insuficiente" };
  return error;
}
function offline() {
  const error = new Error("network_failure");
  error.status = 0;
  error.kind = "network";
  error.payload = null;
  return error;
}

/** A parte preguicosa de textos: chega na hora, ou quando o teste mandar. */
const locale = { gate: null };
function ensureTudoReadyLocale() {
  return locale.gate ?? Promise.resolve();
}

// O stub vale para TODO modulo do grafo: o `tudo-model` de verdade chega a
// `ui/formatters` e dali a `i18n/index.ts`, que faz `i18n.use(initReactI18next)`
// ao carregar. So o `useTranslation` e trocado; o resto e o modulo real.
const stubs = {
  "react-i18next": { ...require("react-i18next"), useTranslation: () => translation },
  "./tudo-client": { tudoReadyApi },
  "./tudo-ready-locale": { ensureTudoReadyLocale },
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

/** O mundo do aparelho: relogio virtual, armazenamento, rede e chaves. */
function world({ online = true } = {}) {
  const timers = createVirtualTimers();
  const store = new Map();
  const listeners = new Set();
  let isOnline = online;
  let keys = 0;
  return {
    timers,
    store,
    env: {
      now: () => BASE + timers.now,
      setTimeout: (callback, ms) => timers.setTimeout(callback, ms),
      clearTimeout: (id) => timers.clearTimeout(id),
      storage: () => ({
        getItem: (name) => (store.has(name) ? store.get(name) : null),
        setItem: (name, value) => store.set(name, String(value)),
        removeItem: (name) => store.delete(name),
      }),
      online: () => isOnline,
      onOnline: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      newKey: () => `key-${++keys}`,
    },
    async setOnline(value) {
      isOnline = value;
      if (!value) return;
      await act(async () => {
        for (const listener of [...listeners]) listener();
      });
      await settle();
    },
  };
}

async function settle() {
  for (let round = 0; round < 4; round += 1) await flush();
}

async function advance(w, ms) {
  await act(async () => {
    w.timers.advance(ms);
  });
  await settle();
}

/** Um cartao de Preparando no relogio (`TudoCard` com o que o gancho le). */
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

/** Monta o gancho; `ui.ready` e o retorno do ultimo render. */
async function open(options = {}) {
  const w = options.world ?? world();
  server.current = options.server ?? fakeServer();
  const said = [];
  let refreshes = 0;
  const ui = { ready: null, said, world: w, server: server.current, refreshes: () => refreshes };
  function Probe(props) {
    ui.ready = useTudoReady(props);
    return null;
  }
  const base = {
    token: "tok",
    scope: SCOPE,
    cards: boardOf(card("o1")),
    mode: "clock",
    offsetMs: 0,
    say: (key, tone, text, ms) => said.push({ key, tone, text, ms }),
    clearFeedback: () => undefined,
    refresh: async () => {
      refreshes += 1;
    },
    env: w.env,
    ...options.props,
  };
  ui.props = base;
  ui.view = await mount(Probe, base);
  ui.render = async (patch) => {
    ui.props = { ...ui.props, ...patch };
    await ui.view.render(ui.props);
    await settle();
  };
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

const texts = (ui, key) => ui.said.filter((entry) => entry.key === key).map((entry) => entry.text);

/* ------------------------------------------------------------------------ */

test("o relogio nunca grava pronto: 15 tiques pelo deve-estar-pronto e o prazo, mais o F5 vazio, 0 chamadas", async () => {
  const ui = await open();
  const dues = ["fire", "fire", "near", "near", "due", "due", "due", "due", "overdue", "overdue"];
  for (let tick = 0; tick < 15; tick += 1) {
    await advance(ui.world, 2 * MINUTE);
    const due = dues[Math.min(tick, dues.length - 1)];
    await ui.render({
      cards: boardOf(card("o1", { due, inGroup: due === "due" || due === "overdue" }), card("o2", { due })),
    });
  }
  assert.equal(ui.server.calls.confirm.length, 0, "o relogio gravou pronto");
  assert.equal(ui.server.calls.snooze.length, 0);
  assert.equal(ui.ready.waits.size, 0);
  assert.equal(ui.world.store.size, 0, "o F5 vazio escreveu no armazenamento");
  await ui.view.unmount();
  assert.equal(ui.server.calls.confirm.length, 0, "desmontar sem espera enviou");
});

test("um toque: 0 chamadas na espera, exatamente 1 no fim, com as comandas, o motivo e a chave do gesto", async () => {
  const ui = await open();
  const c1 = card("o1");
  assert.equal(await ui.act((ready) => ready.confirm(c1)), true);
  assert.equal(await ui.act((ready) => ready.confirm(c1)), false, "o segundo toque abriu outra espera");
  const wait = ui.ready.waits.get("order:o1");
  assert.equal(wait.commitAt, BASE + 5_000, "a hora do envio e absoluta");
  assert.equal(wait.sending, false);
  const stored = JSON.parse(ui.world.store.get(model.readyPendingKey(model.readyPendingScope("tenant-a", "branch-a", "user-a"))));
  assert.equal(stored.entries.length, 1, "a espera nao foi guardada para o F5");
  assert.equal(ui.ready.progress("order:o1").secondsLeft, 5);

  await advance(ui.world, 4_999);
  assert.equal(ui.server.calls.confirm.length, 0, "enviou antes dos 5 s");
  await advance(ui.world, 1);
  assert.equal(ui.server.calls.confirm.length, 1);
  assert.deepEqual(ui.server.calls.confirm[0], {
    token: "tok",
    orderId: "o1",
    input: { ticketIds: ["t-o1"], intent: "DUE", via: "card" },
    idempotencyKey: "key-1",
  });
  assert.equal(ui.ready.waits.size, 0);
  assert.equal(ui.world.store.size, 0, "a espera enviada ficou guardada");
  assert.deepEqual(texts(ui, "order:o1"), ["T:tudo.ready.ret.houseTakeaway"]);
  assert.equal(ui.ready.flash.get("order:o1"), "done", "sem o Pronto no botao por 1,4 s");
  assert.deepEqual(ui.ready.hints.readyTop, ["order:o1"], "o confirmado nao pousou no topo de Prontos");
  assert.equal(ui.refreshes() > 0, true, "nao releu o quadro depois de gravar");
  await advance(ui.world, 1_400);
  assert.equal(ui.ready.flash.has("order:o1"), false);
  await advance(ui.world, 2 * MINUTE);
  assert.deepEqual(ui.ready.hints.readyTop, [], "o topo de Prontos passou dos 2 min");
  await ui.view.unmount();
});

test("antes do deve-estar-pronto o toque vai como EARLY e o retorno diz quantos minutos antes", async () => {
  const early = card("o1", {
    due: "fire",
    inGroup: false,
    clock: { ...card("o1").clock, dueAt: BASE + 8 * MINUTE },
  });
  const ui = await open({ props: { cards: boardOf(early) } });
  ui.server.replies.confirm.set("o1", [
    (orderId) =>
      confirmed(orderId, {
        tickets: [{ id: "t-o1", status: "READY", readyAt: null, readyHow: "EARLY", readyByName: null }],
      }),
  ]);
  await ui.act((ready) => ready.confirm(early, "sheet"));
  await advance(ui.world, 5_000);
  assert.equal(ui.server.calls.confirm[0].input.intent, "EARLY");
  assert.equal(ui.server.calls.confirm[0].input.via, "sheet");
  assert.deepEqual(texts(ui, "order:o1"), ["T:tudo.ready.feedback.early|minutes=8"]);
  await ui.view.unmount();
});

test("Desfazer: so depois de 300 ms, e 0 chamadas", async () => {
  const ui = await open();
  await ui.act((ready) => ready.confirm(card("o1")));
  await advance(ui.world, 100);
  assert.equal(await ui.act((ready) => ready.undo("order:o1")), false, "desfez antes de armar");
  await advance(ui.world, 200);
  assert.equal(await ui.act((ready) => ready.undo("order:o1")), true);
  await advance(ui.world, 30_000);
  assert.equal(ui.server.calls.confirm.length, 0, "o desfeito foi enviado");
  assert.deepEqual(texts(ui, "order:o1"), ["T:tudo.ready.feedback.undone"]);
  assert.equal(ui.world.store.size, 0);
  // Um gesto novo depois do desfazer: chave nova.
  await ui.act((ready) => ready.confirm(card("o1")));
  await advance(ui.world, 5_000);
  assert.equal(ui.server.calls.confirm[0].idempotencyKey, "key-2");
  await ui.view.unmount();
});

test("sair da tela no meio da espera envia na hora: 1 chamada", async () => {
  const ui = await open();
  await ui.act((ready) => ready.confirm(card("o1")));
  await advance(ui.world, 2_000);
  assert.equal(ui.server.calls.confirm.length, 0);
  await ui.view.unmount();
  await settle();
  assert.equal(ui.server.calls.confirm.length, 1, "sair da tela perdeu o toque");
  assert.equal(ui.server.calls.confirm[0].idempotencyKey, "key-1");
  assert.equal(ui.world.store.size, 0, "o enviado ao sair ficou guardado");
});

test("F5: volta a contar, envia o que venceu na carencia, descarta com aviso o que passou e esquece o que mudou", async () => {
  const w = world();
  const scope = model.readyPendingScope("tenant-a", "branch-a", "user-a");
  const entry = (orderId, commitAt) => ({
    orderId,
    ticketIds: [`t-${orderId}`],
    intent: "DUE",
    via: "card",
    commitAt,
    idempotencyKey: `k-${orderId}`,
  });
  w.store.set(
    model.readyPendingKey(scope),
    model.serializeReadyPending(scope, [
      entry("o1", BASE + 3_000),
      entry("o2", BASE - 30_000),
      entry("o3", BASE - 5 * MINUTE),
      entry("o4", BASE + 1_000),
    ]),
  );
  const ui = await open({
    world: w,
    props: { cards: boardOf(card("o1"), card("o2"), card("o3")) },
  });
  assert.equal(ui.ready.waits.has("order:o1"), true, "a espera aberta nao voltou");
  assert.equal(ui.ready.waits.has("order:o3"), false, "a vencida fora da carencia voltou");
  assert.equal(ui.ready.waits.has("order:o4"), false, "o pedido que saiu do quadro voltou");
  await advance(w, 0);
  assert.deepEqual(
    ui.server.calls.confirm.map((call) => [call.orderId, call.idempotencyKey]),
    [["o2", "k-o2"]],
    "a vencida dentro da carencia nao foi enviada com a chave guardada",
  );
  await advance(w, 2_999);
  assert.equal(ui.server.calls.confirm.length, 1, "contou 5 s novos em vez do que faltava");
  await advance(w, 1);
  assert.deepEqual(
    ui.server.calls.confirm.map((call) => call.orderId),
    ["o2", "o1"],
  );
  assert.deepEqual(texts(ui, "order:o3"), ["T:tudo.ready.feedback.discarded|time=21:54"]);
  assert.equal(ui.ready.hints.failTop.has("order:o3"), true);
  assert.equal(w.store.size, 0);
  await ui.view.unmount();
  assert.equal(ui.server.calls.confirm.length, 2, "o4 (fora do quadro) foi enviado");
});

test("outro usuario no mesmo aparelho: a espera guardada nao e dele", async () => {
  const w = world();
  const mine = model.readyPendingScope("tenant-a", "branch-a", "user-a");
  const other = model.readyPendingScope("tenant-a", "branch-a", "user-b");
  const envelope = model.serializeReadyPending(mine, [
    {
      orderId: "o1",
      ticketIds: ["t-o1"],
      intent: "DUE",
      via: "card",
      commitAt: BASE + 1_000,
      idempotencyKey: "k-a",
    },
  ]);
  w.store.set(model.readyPendingKey(mine), envelope);
  // A mesma espera copiada para a chave de outra pessoa: o envelope diz de quem e.
  w.store.set(model.readyPendingKey(other), envelope);
  const ui = await open({
    world: w,
    props: { scope: { tenantId: "tenant-a", branchId: "branch-a", userId: "user-b" } },
  });
  assert.equal(ui.ready.waits.size, 0, "restaurou a espera de outra pessoa");
  await advance(w, 10_000);
  assert.equal(ui.server.calls.confirm.length, 0);
  assert.equal(w.store.get(model.readyPendingKey(mine)), envelope, "apagou a espera de quem nao esta aqui");
  await ui.view.unmount();
});

test("sem rede no fim da espera: guarda e envia com a mesma chave quando a rede volta; passou de 2 min, descarta", async () => {
  const ui = await open();
  await ui.act((ready) => ready.confirm(card("o1")));
  await ui.world.setOnline(false);
  await advance(ui.world, 5_000);
  assert.equal(ui.server.calls.confirm.length, 0);
  assert.equal(ui.ready.waits.get("order:o1").queued, true, "sem 'Sem internet. Envia quando a rede voltar.'");
  await advance(ui.world, 60_000);
  assert.equal(ui.server.calls.confirm.length, 0, "enviou sem rede");
  await ui.world.setOnline(true);
  assert.equal(ui.server.calls.confirm.length, 1, "a rede voltou e nada foi enviado");
  assert.equal(ui.server.calls.confirm[0].idempotencyKey, "key-1");
  await ui.view.unmount();

  const lost = await open();
  await lost.act((ready) => ready.confirm(card("o1")));
  await lost.world.setOnline(false);
  await advance(lost.world, 5_000 + 2 * MINUTE + 1);
  assert.equal(lost.server.calls.confirm.length, 0);
  assert.equal(lost.ready.waits.size, 0);
  assert.deepEqual(texts(lost, "order:o1"), ["T:tudo.ready.feedback.discarded|time=22:00"]);
  assert.equal(lost.world.store.size, 0);
  await lost.world.setOnline(true);
  assert.equal(lost.server.calls.confirm.length, 0, "o descartado foi enviado na volta da rede");
  await lost.view.unmount();
});

test("a rede cai no envio: reenvia o mesmo gesto com a mesma chave", async () => {
  const ui = await open();
  ui.server.replies.confirm.set("o1", [
    () => {
      throw offline();
    },
  ]);
  await ui.act((ready) => ready.confirm(card("o1")));
  await advance(ui.world, 5_000);
  assert.equal(ui.server.calls.confirm.length, 1);
  assert.equal(ui.ready.waits.get("order:o1").queued, true);
  await advance(ui.world, 10_000);
  assert.deepEqual(
    ui.server.calls.confirm.map((call) => call.idempotencyKey),
    ["key-1", "key-1"],
    "o reenvio trocou a chave (o servidor gravaria duas vezes)",
  );
  assert.deepEqual(texts(ui, "order:o1"), ["T:tudo.ready.ret.houseTakeaway"]);
  await ui.view.unmount();
});

test("cancelado na espera: 0 chamadas (pelo parceiro, ou sumido do quadro de vez)", async () => {
  const ui = await open({ props: { cards: boardOf(card("o1"), card("o2"), card("o3")) } });
  await ui.act((ready) => ready.confirm(card("o1")));
  await ui.render({
    cards: boardOf(
      card("o1", { cancelledByPartner: true, clock: null, due: "off", inGroup: false, confirmable: false }),
      card("o2"),
      card("o3"),
    ),
  });
  assert.equal(ui.ready.waits.has("order:o1"), false, "a espera do cancelado continuou");
  assert.deepEqual(texts(ui, "order:o1"), ["T:tudoReady.refuse.ORDER_READY_CANCELLED"]);

  // Sumiu do quadro: espera a proxima chegada antes de desistir.
  await ui.act((ready) => ready.confirm(card("o2")));
  await ui.render({ cards: boardOf(card("o3")) });
  await advance(ui.world, 5_000);
  assert.equal(ui.ready.waits.has("order:o2"), true, "desistiu no primeiro quadro sem o pedido");
  await advance(ui.world, 1_500);
  assert.equal(ui.ready.waits.has("order:o2"), false);

  // Sumiu por instantes (as consultas por status chegam uma a uma) e voltou: envia.
  await ui.act((ready) => ready.confirm(card("o3")));
  await ui.render({ cards: boardOf() });
  await advance(ui.world, 5_000);
  await ui.render({ cards: boardOf(card("o3")) });
  await advance(ui.world, 1_500);
  assert.deepEqual(ui.server.calls.confirm.map((call) => call.orderId), ["o3"]);
  await advance(ui.world, 30_000);
  assert.deepEqual(ui.server.calls.confirm.map((call) => call.orderId), ["o3"], "o cancelado foi enviado");
  await ui.view.unmount();
});

test("a cozinha marcou durante a espera: nada e enviado, e o cartao diz isso", async () => {
  const ui = await open();
  await ui.act((ready) => ready.confirm(card("o1")));
  await ui.render({
    cards: boardOf(card("o1", { stage: "ready", clock: null, due: "off", readyHow: "KITCHEN", readyAt: BASE })),
  });
  assert.equal(ui.ready.flash.get("order:o1"), "kitchen");
  await advance(ui.world, 10_000);
  assert.equal(ui.server.calls.confirm.length, 0);
  await ui.view.unmount();
});

test("Confirmar os N: um por um, em fila; '2 confirmados, 1 nao foi', e o recusado no topo do grupo", async () => {
  const ui = await open({ props: { cards: boardOf(card("o1"), card("o2"), card("o3")) } });
  ui.server.replies.confirm.set("o2", [
    () => {
      throw refusal(409, "ORDER_READY_TICKETS_CHANGED");
    },
  ]);
  const count = await ui.act((ready) => ready.confirmMany([card("o1"), card("o2"), card("o3")]));
  assert.equal(count, 3);
  assert.equal(ui.ready.batch.state, "pending");
  assert.equal(ui.ready.waits.get("order:o3").commitAt, BASE + 5_000 + 72, "sem os 36 ms entre vizinhos");
  await advance(ui.world, 5_000);
  assert.deepEqual(ui.server.calls.confirm.map((call) => call.orderId), ["o1"]);
  await advance(ui.world, 72);
  assert.deepEqual(ui.server.calls.confirm.map((call) => call.orderId), ["o1", "o2", "o3"]);
  assert.deepEqual(
    ui.server.calls.confirm.map((call) => call.input.via),
    ["batch", "batch", "batch"],
  );
  assert.equal(ui.ready.batch.state, "done");
  assert.equal(ui.ready.batch.tone, "warn");
  assert.equal(
    ui.ready.batch.text,
    "T:tudoReady.batch.mixed|confirmed=T:tudoReady.batch.confirmed|count=2,failed=T:tudoReady.batch.failed|count=1",
  );
  assert.deepEqual(texts(ui, "order:o2"), ["T:tudoReady.refuse.ORDER_READY_TICKETS_CHANGED"]);
  assert.equal(ui.ready.hints.failTop.has("order:o2"), true);
  assert.deepEqual(ui.ready.hints.readyTop, ["order:o1", "order:o3"], "os confirmados nao pousaram na ordem do toque");
  await advance(ui.world, 8_000);
  assert.equal(ui.ready.batch, null);
  assert.equal(ui.ready.hints.failTop.has("order:o2"), false);
  await ui.view.unmount();
});

test("Desfazer todos: so depois de 300 ms, e 0 chamadas", async () => {
  const ui = await open({ props: { cards: boardOf(card("o1"), card("o2")) } });
  await ui.act((ready) => ready.confirmMany([card("o1"), card("o2")]));
  assert.equal(await ui.act((ready) => ready.undoAll()), 0, "desfez antes de armar");
  await advance(ui.world, 300);
  assert.equal(await ui.act((ready) => ready.undoAll()), 2);
  await advance(ui.world, 30_000);
  assert.equal(ui.server.calls.confirm.length, 0);
  assert.equal(ui.ready.batch, null, "o lote todo desfeito deixou o cabecalho");
  await ui.view.unmount();
});

test("as recusas: a frase pelo codigo, a praca do bar, o 403 do guarda, o 200 que nao grava e o generico", async () => {
  const cases = [
    [refusal(409, "ORDER_READY_CANCELLED"), "T:tudoReady.refuse.ORDER_READY_CANCELLED"],
    [refusal(409, "ORDER_READY_CONCURRENT"), "T:tudoReady.refuse.ORDER_READY_CONCURRENT"],
    [refusal(403, "ORDER_READY_STATION_FORBIDDEN", { station: "BAR" }), "T:tudoReady.refuse.ORDER_READY_STATION_FORBIDDEN.bar"],
    [refusal(403, null), "T:tudoReady.refuse.ORDER_READY_STATION_FORBIDDEN.kitchen"],
    [refusal(500, null), "T:tudo.sheet.failedGeneric"],
  ];
  for (const [error, expected] of cases) {
    const ui = await open();
    ui.server.replies.confirm.set("o1", [
      () => {
        throw error;
      },
    ]);
    await ui.act((ready) => ready.confirm(card("o1")));
    await advance(ui.world, 5_000);
    assert.deepEqual(texts(ui, "order:o1"), [expected], expected);
    assert.equal(ui.said[0].tone, "error");
    assert.equal(ui.said[0].ms, 8_000, "a recusa nao ficou 8 s");
    assert.equal(ui.ready.hints.failTop.has("order:o1"), true);
    await advance(ui.world, 60_000);
    assert.equal(ui.server.calls.confirm.length, 1, "a recusa foi reenviada");
    await ui.view.unmount();
  }

  const already = await open();
  already.server.replies.confirm.set("o1", [(orderId) => confirmed(orderId, { outcome: "ALREADY_READY" })]);
  await already.act((ready) => ready.confirm(card("o1")));
  await advance(already.world, 5_000);
  assert.deepEqual(texts(already, "order:o1"), ["T:tudoReady.outcome.ALREADY_READY"]);
  assert.equal(already.said[0].tone, "ok");
  await already.view.unmount();
});

test("a recusa espera a parte preguicosa de textos; se ela nao chega, o generico (nunca chave crua)", async () => {
  let release;
  locale.gate = new Promise((resolve) => {
    release = resolve;
  });
  try {
    const ui = await open();
    ui.server.replies.confirm.set("o1", [
      () => {
        throw refusal(409, "ORDER_READY_TICKETS_CHANGED");
      },
    ]);
    await ui.act((ready) => ready.confirm(card("o1")));
    await advance(ui.world, 5_000);
    assert.equal(ui.said.length, 0, "a frase saiu antes da parte de textos chegar");
    await act(async () => release());
    await settle();
    assert.deepEqual(texts(ui, "order:o1"), ["T:tudoReady.refuse.ORDER_READY_TICKETS_CHANGED"]);
    await ui.view.unmount();

    locale.gate = Promise.reject(new Error("chunk"));
    locale.gate.catch(() => undefined);
    const failed = await open();
    failed.server.replies.confirm.set("o1", [
      () => {
        throw refusal(409, "ORDER_READY_TICKETS_CHANGED");
      },
    ]);
    await failed.act((ready) => ready.confirm(card("o1")));
    await advance(failed.world, 5_000);
    assert.deepEqual(texts(failed, "order:o1"), ["T:tudo.sheet.failedGeneric"]);
    await failed.view.unmount();
  } finally {
    locale.gate = null;
  }
});

test("HELD: 'Pronto. Ha pedido de cancelamento: nada foi avisado.' em alerta", async () => {
  const ui = await open({ props: { cards: boardOf(card("o1", { flow: "ifoodTakeaway" })) } });
  ui.server.replies.confirm.set("o1", [(orderId) => confirmed(orderId, { channelNotice: "HELD" })]);
  await ui.act((ready) => ready.confirm(card("o1", { flow: "ifoodTakeaway" })));
  await advance(ui.world, 5_000);
  assert.deepEqual(texts(ui, "order:o1"), ["T:tudo.ready.ret.held"]);
  assert.equal(ui.said[0].tone, "warn");
  await ui.view.unmount();
});

test("os retornos do canal: entregador do iFood manual e motoboy ja escolhido", async () => {
  const courier = card("o1", { flow: "ifoodCourier" });
  const ui = await open({ props: { cards: boardOf(courier) } });
  ui.server.replies.confirm.set("o1", [(orderId) => confirmed(orderId, { channelNotice: "MANUAL" })]);
  await ui.act((ready) => ready.confirm(courier));
  await advance(ui.world, 5_000);
  assert.deepEqual(texts(ui, "order:o1"), ["T:tudo.ready.ret.ifoodCourierManual"]);
  await ui.view.unmount();

  const own = card("o2", { flow: "houseDelivery", deliveryId: "d2", courierId: "c9" });
  const assigned = await open({
    props: { cards: boardOf(own), courierName: (id) => (id === "c9" ? "Motoboy Teste" : null) },
  });
  await assigned.act((ready) => ready.confirm(own));
  await advance(assigned.world, 5_000);
  assert.deepEqual(texts(assigned, "courier:c9"), ["T:tudo.ready.ret.assigned|name=Motoboy Teste"]);
  await assigned.view.unmount();
});

test("o iFood nao respondeu ao chamado do entregador: ambar por 30 s, uma vez; com a resposta, nada", async () => {
  const courier = card("o1", { flow: "ifoodCourier" });
  const ui = await open({ props: { cards: boardOf(courier) } });
  ui.server.replies.confirm.set("o1", [
    (orderId) => confirmed(orderId, { channelNotice: "IFOOD_COURIER_QUEUED" }),
  ]);
  await ui.act((ready) => ready.confirm(courier));
  await advance(ui.world, 5_000);
  assert.deepEqual(texts(ui, "order:o1"), ["T:tudo.ready.ret.ifoodCourier"]);
  const waiting = card("o1", {
    flow: "ifoodCourier",
    stage: "ready",
    clock: null,
    due: "off",
    inGroup: false,
    confirmable: false,
    next: "notifyIfood",
    readyAt: BASE + 5_000,
    readyHow: "TIME_CONFIRMED",
    notifyUntil: BASE + 65_000,
  });
  await ui.render({ cards: boardOf(waiting) });
  await advance(ui.world, 59_000);
  assert.equal(texts(ui, "order:o1").length, 1, "avisou antes do fim do 'Avisando o iFood...'");
  await advance(ui.world, 1_000);
  assert.deepEqual(texts(ui, "order:o1").at(-1), "T:tudo.ready.ret.ifoodCourierFailed");
  assert.equal(ui.said.at(-1).tone, "warn");
  assert.equal(ui.said.at(-1).ms, 30_000);
  await ui.render({ cards: boardOf({ ...waiting, notifyFailed: true }) });
  assert.equal(texts(ui, "order:o1").length, 2, "o ambar se repetiu");
  await ui.view.unmount();

  const answered = await open({ props: { cards: boardOf(courier) } });
  answered.server.replies.confirm.set("o1", [
    (orderId) => confirmed(orderId, { channelNotice: "IFOOD_COURIER_QUEUED" }),
  ]);
  await answered.act((ready) => ready.confirm(courier));
  await advance(answered.world, 5_000);
  await answered.render({ cards: boardOf(waiting) });
  await answered.render({ cards: boardOf({ ...waiting, next: "awaitIfoodCourier", notifyUntil: null }) });
  await advance(answered.world, 2 * MINUTE);
  assert.deepEqual(texts(answered, "order:o1"), ["T:tudo.ready.ret.ifoodCourier"], "o iFood respondeu e o ambar apareceu");
  await answered.view.unmount();
});

test("+5: vai na hora, segura o lugar 1,4 s, oferece o Desfazer depois de 300 ms, e o desfazer volta", async () => {
  const ui = await open();
  const c1 = card("o1");
  assert.equal(await ui.act((ready) => ready.snooze(c1)), true);
  assert.deepEqual(ui.server.calls.snooze, [{ token: "tok", orderId: "o1", ticketIds: ["t-o1"], idempotencyKey: "key-1" }]);
  assert.equal(ui.ready.hints.holdPrep.get("order:o1").due, "due", "o +5 nao segurou o lugar de antes");
  assert.equal(ui.ready.hints.snoozedFirst.has("order:o1"), true);
  assert.deepEqual(ui.said.at(-1), {
    key: "order:o1",
    tone: "ok",
    text: "T:tudo.ready.feedback.snoozed|time=22:05",
    ms: 3_800,
  });
  assert.equal(await ui.act((ready) => ready.confirm(c1)), false, "confirmou enquanto segurava o lugar");
  assert.equal(await ui.act((ready) => ready.unsnooze(c1)), false, "desfez antes de armar");
  await advance(ui.world, 300);
  assert.equal(await ui.act((ready) => ready.unsnooze(c1)), true);
  assert.deepEqual(ui.server.calls.undo, [
    { token: "tok", orderId: "o1", snoozeToken: new Date(BASE).toISOString() },
  ]);
  assert.equal(ui.ready.hints.holdPrep.has("order:o1"), false);
  assert.equal(ui.ready.hints.snoozedFirst.has("order:o1"), false);
  assert.equal(ui.said.at(-1).text, "T:tudo.ready.feedback.unsnoozed");
  assert.equal(ui.server.calls.confirm.length, 0, "o +5 gravou pronto");
  await ui.view.unmount();
});

test("+5 ja dado em outro aparelho: a frase dele, sem Desfazer; e o Desfazer some depois de 2,4 s", async () => {
  const ui = await open({ props: { cards: boardOf(card("o1"), card("o2")) } });
  ui.server.replies.snooze.push((orderId) => snoozed(orderId, { outcome: "ALREADY_SNOOZED", snoozeToken: null }));
  await ui.act((ready) => ready.snooze(card("o1")));
  assert.equal(ui.said.at(-1).text, "T:tudoReady.outcome.ALREADY_SNOOZED|time=22:05");
  // O mapa do Desfazer e o gesto tem nomes diferentes: com o mesmo nome, o
  // gesto apagava o mapa no retorno do gancho (o cartao nao achava o Desfazer).
  assert.equal(typeof ui.ready.unsnooze, "function", "o gesto do desfazer do +5 sumiu");
  assert.ok(ui.ready.unsnoozeOffers instanceof Map, "o mapa do Desfazer do +5 nao chegou ao cartao");
  assert.equal(ui.ready.unsnoozeOffers.has("order:o1"), false);

  await ui.act((ready) => ready.snooze(card("o2"), "sheet"));
  assert.equal(ui.ready.hints.holdPrep.has("order:o2"), false, "da folha o +5 segurou o lugar");
  assert.equal(ui.ready.unsnoozeOffers.has("order:o2"), true);
  await advance(ui.world, 2_400);
  assert.equal(ui.ready.unsnoozeOffers.has("order:o2"), false);
  assert.equal(await ui.act((ready) => ready.unsnooze(card("o2"))), false);
  assert.equal(ui.server.calls.undo.length, 0);
  await ui.view.unmount();
});

test("o cartao que acabou de mudar de lugar nao aceita toque ate armar (o FLIP chama armPosition)", async () => {
  const ui = await open();
  await ui.act((ready) => ready.armPosition(["order:o1"], 680));
  assert.equal(ui.ready.positionArmed("order:o1"), false);
  assert.equal(await ui.act((ready) => ready.confirm(card("o1"))), false, "o toque no vizinho caiu no cartao que chegou");
  await advance(ui.world, 700);
  assert.equal(ui.ready.positionArmed("order:o1"), true);
  assert.equal(await ui.act((ready) => ready.confirm(card("o1"))), true);
  await ui.view.unmount();
});

test("sem rede antes do toque, sem sessao ou fora do relogio: o toque nao abre espera", async () => {
  const offlineWorld = world({ online: false });
  const ui = await open({ world: offlineWorld });
  assert.equal(await ui.act((ready) => ready.confirm(card("o1"))), false);
  assert.equal(await ui.act((ready) => ready.snooze(card("o1"))), false);
  await ui.view.unmount();

  const off = await open();
  assert.equal(await off.act((ready) => ready.confirm(card("o1", { clock: null, confirmable: false, due: "off" }))), false);
  assert.equal(await off.act((ready) => ready.confirm(card("o1", { stage: "ready" }))), false);
  await off.render({ token: null });
  assert.equal(await off.act((ready) => ready.confirm(card("o1"))), false);
  await off.view.unmount();
  assert.equal(off.server.calls.confirm.length + ui.server.calls.confirm.length, 0);
});

test("o confirmar tem um chamador so (use-tudo-ready.ts), e o gancho nao importa nada do KDS", () => {
  const src = fileURLToPath(new URL("..", import.meta.url));
  const callers = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "node_modules" && name !== "i18n") walk(path);
      } else if (/\.tsx?$/.test(name) && /tudoReadyApi\.confirm\(/.test(readFileSync(path, "utf8"))) {
        callers.push(path.slice(src.length).replace(/\\/g, "/"));
      }
    }
  };
  walk(src);
  assert.deepEqual(callers, ["features/tudo/use-tudo-ready.ts"]);
  const hook = readFileSync(new URL("../features/tudo/use-tudo-ready.ts", import.meta.url), "utf8");
  assert.doesNotMatch(hook, /from\s+["'][^"']*kds\//, "o gancho puxou o modulo do KDS para o pedaco da Tela de Tudo");
});

/* ----------------------------- relogio da tela ----------------------------- */

test("a diferenca do servidor: a resposta mais recente vale; amostra invalida nao conta", () => {
  const { serverOffsetOf } = loadComponent("features/tudo/use-tudo-data.ts");
  assert.equal(serverOffsetOf([]), 0);
  assert.equal(
    serverOffsetOf([
      { serverNow: new Date(BASE + 90_000).toISOString(), receivedAt: BASE },
      { serverNow: new Date(BASE + 130_000).toISOString(), receivedAt: BASE + 10_000 },
      { serverNow: "nao e hora", receivedAt: BASE + 20_000 },
      { serverNow: new Date(BASE).toISOString(), receivedAt: null },
      null,
    ]),
    120_000,
  );
});

test("o relogio soma a diferenca do servidor e sobe a epoca ao voltar de aba oculta", async () => {
  const { useTudoClock } = loadComponent("features/tudo/use-tudo-data.ts");
  let clock = null;
  function Probe({ offsetMs }) {
    clock = useTudoClock(true, offsetMs);
    return null;
  }
  const before = Date.now();
  const view = await mount(Probe, { offsetMs: 3_600_000 });
  assert.ok(clock.now >= before + 3_600_000 && clock.now <= Date.now() + 3_600_000);
  assert.equal(clock.resumeEpoch, 0);
  await act(async () => {
    document.dispatchEvent(new window.Event("visibilitychange"));
  });
  await flush();
  assert.equal(clock.resumeEpoch, 1, "a volta da aba oculta nao virou epoca nova");
  await view.unmount();
});

/* ------------------------------ tempo real -------------------------------- */

const router = loadCjs("realtime/realtime-query-router.ts");

async function fetchedAfter(events) {
  const calls = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 600_000 } },
  });
  const keys = [
    ["ready-clock"],
    ["orders", "tudo", "IN_PREPARATION"],
    ["kitchen", "tickets"],
    ["bar", "tickets"],
    ["branch-settings"],
  ];
  const unsubscribers = keys.map((queryKey) =>
    new QueryObserver(client, {
      queryKey,
      queryFn: async () => {
        calls.push(queryKey[0]);
        return { ok: true };
      },
    }).subscribe(() => {}),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  calls.length = 0;
  router.invalidateOperationalQueries(events, client);
  await new Promise((resolve) => setTimeout(resolve, 0));
  unsubscribers.forEach((unsubscribe) => unsubscribe());
  client.clear();
  return [...new Set(calls)].sort();
}

test("tempo real: o modo do pronto mudou rele so o ready-clock, nunca os pedidos", async () => {
  assert.deepEqual(await fetchedAfter(["kitchen.ready_clock.updated"]), ["ready-clock"]);
});

test("tempo real: Configuracoes salvas releem o ready-clock; as comandas continuam relendo pedidos e filas", async () => {
  const settings = await fetchedAfter(["settings.updated"]);
  assert.ok(settings.includes("ready-clock"), "settings.updated nao releu o ready-clock");
  assert.ok(settings.includes("branch-settings"));
  assert.ok(!settings.includes("orders"));
  assert.deepEqual(await fetchedAfter(["kitchen.ticket.ready"]), ["bar", "kitchen", "orders"]);
  assert.deepEqual(await fetchedAfter(["kitchen.ticket.ready", "kitchen.ready_clock.updated"]), [
    "bar",
    "kitchen",
    "orders",
    "ready-clock",
  ]);
});

/* ------------------------- cancelar pelo parceiro ------------------------- */

function loadActions(api) {
  return loadComponent("features/tudo/use-tudo-actions.ts", {
    "react-i18next": { useTranslation: () => translation },
    "../../lib/api": { api },
    "../../lib/order-amend-client": { orderAmendApi: {} },
    "../../lib/operator-error": stubs["../../lib/operator-error"],
    "../../realtime/delivery-query-invalidation": { invalidateDeliveryQueries: async () => undefined },
    "./tudo-client": { tudoDeliveryApi: {} },
    "./tudo-model": { ticketLane: () => null },
    "./tudo-ready-locale": { ensureTudoReadyLocale: () => Promise.resolve() },
  });
}

async function mountActions(api) {
  const { useTudoActions } = loadActions(api);
  let actions = null;
  function Probe() {
    actions = useTudoActions({ token: "tok", branchId: "branch-a" });
    return null;
  }
  const client = new QueryClient();
  const view = await mount(Probe, {}, (child) => React.createElement(QueryClientProvider, { client }, child));
  return {
    get actions() {
      return actions;
    },
    async done() {
      await view.unmount();
      client.clear();
    },
  };
}

test("a recusa da 99Food em Novos manda o motivo da lista dela; sem o codigo, a frase da 99Food", async () => {
  const calls = [];
  const api = {
    rejectChannelOrder: async (token, id, body) => {
      calls.push(["reject", token, id, body]);
      if (!body.cancellationCode) throw refusal(400, "CHANNEL_CANCELLATION_CODE_REQUIRED");
      return {};
    },
    cancelChannelOrder: async (token, id, body) => {
      calls.push(["cancel", token, id, body]);
      return {};
    },
  };
  const ui = await mountActions(api);
  const novo = card("n99", {
    stage: "new",
    key: "awaiting:n99",
    cancel: { kind: "partnerReject", partner: "NINETYNINE_FOOD" },
  });
  let result;
  await act(async () => {
    result = await ui.actions.cancel([novo], "Loja fechada", "1001");
  });
  assert.deepEqual(result, { ok: 1, failures: [] });
  assert.deepEqual(calls[0], ["reject", "tok", "n99", { reason: "Loja fechada", cancellationCode: "1001" }]);

  const aceito = card("a99", { cancel: { kind: "partnerCancel", partner: "NINETYNINE_FOOD" } });
  await act(async () => {
    result = await ui.actions.cancel([aceito], "Cliente desistiu", "2002");
  });
  assert.deepEqual(calls[1], ["cancel", "tok", "a99", { reason: "Cliente desistiu", cancellationCode: "2002" }]);

  await act(async () => {
    result = await ui.actions.cancel([novo], "Loja fechada", null);
  });
  assert.equal(result.ok, 0);
  assert.equal(
    result.failures[0].reason,
    "T:tudoReady.refuse.CHANNEL_CANCELLATION_CODE_REQUIRED.NINETYNINE_FOOD",
  );
  await ui.done();
});
