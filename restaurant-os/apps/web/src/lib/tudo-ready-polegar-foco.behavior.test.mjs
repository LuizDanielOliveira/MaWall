import assert from "node:assert/strict";
import test from "node:test";
import { React, act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

/**
 * A BARRA DO POLEGAR, O CABECALHO DO LOTE E O FOCO (16/11/2026, grupo G3 dos
 * consertos do pronto pelo tempo).
 *
 * R2-2: a barra so diz "quem cuida da cozinha confirma" quando falta a
 * permissao da cozinha; se quem trava e o bar, diz o bar; com a espera aberta
 * pelo cartao ou pelo lote, com o +5 segurando ou sem nada a contar, "Nada a
 * confirmar agora" (espec. 8.3, prototipo aprovado pronto.html:2194-2229).
 *
 * R2-5: o "Desfazer todos" deixa de ser anunciado indisponivel quando passa a
 * guarda de 300 ms, sem esperar outro desenho da tela.
 *
 * H5a-5: o +5, o Desfazer, o Desfazer do +5 e o "Confirmar os N" trocam de
 * botao debaixo do foco; o foco volta a um controle do mesmo cartao (ou do
 * mesmo cabecalho) e, quando o cartao gravado pousa em Prontos, ao nome dele
 * la (nunca ao Despachar). Nunca tira o foco de onde a pessoa o pos.
 *
 * Nos do DOM so com `assert.ok(a === b)` (assert.equal com no estoura a
 * memoria quando falha).
 */

const t = (key, options) =>
  options && typeof options === "object" && options.count !== undefined
    ? `${key}:${options.count}`
    : options && typeof options === "object" && options.name !== undefined
      ? `${key}:${options.name}`
      : key;
const model = loadComponent("features/tudo/tudo-model.ts");
const MODEL_FOR_READY = ["readyUndoProgress", "visibleBatch", "hiddenSplit", "isOwnDeliveryFlow", "confirmWhyOf"];
const stubs = {
  "react-i18next": { useTranslation: () => ({ t }) },
  "./tudo-model": {
    minutesSince: (at, now) => Math.max(0, Math.floor((now - at) / 60_000)),
    minutesUntil: (at, now) => Math.max(0, Math.ceil((at - now) / 60_000)),
    ...Object.fromEntries(MODEL_FOR_READY.map((name) => [name, model[name]])),
  },
  "./tudo-ready-locale": {
    ensureTudoReadyLocale: () => Promise.resolve(),
    tudoReadyLocaleLoaded: () => true,
  },
};
const ready = loadComponent("features/tudo/TudoReady.tsx", stubs);
const h = React.createElement;

const NOW = Date.parse("2026-11-16T21:00:00.000Z");
const MIN = 60_000;
const TIMES = {
  fire: { startAt: NOW - 10 * MIN, dueAt: NOW + 3 * MIN, deadlineAt: NOW + 50 * MIN },
  due: { startAt: NOW - 41 * MIN, dueAt: NOW - MIN, deadlineAt: NOW + 19 * MIN },
};
const KITCHEN = { id: "s", name: "Cozinha", type: "KITCHEN" };
const BAR = { id: "b", name: "Bar", type: "BAR" };

function clocked(due, overrides = {}) {
  return {
    key: "order:o1",
    stage: "prep",
    orderId: "o1",
    ticketId: null,
    deliveryId: null,
    source: "link",
    kind: "takeaway",
    code: "8812",
    name: "Ana Souza",
    at: TIMES[due].startAt,
    deadlineAt: null,
    next: null,
    cancel: { kind: "void" },
    due,
    clock: { ...TIMES[due], nearMs: 5 * MIN, addedAt: null, noPrep: false },
    inGroup: due === "due",
    confirmable: true,
    flow: "linkTakeaway",
    tickets: [{ id: "k1", status: "IN_PREPARATION", kitchenStation: KITCHEN }],
    readyAt: null,
    readyHow: null,
    ...overrides,
  };
}
const groupCard = (key, extra = {}) => clocked("due", { key, orderId: key, name: key, ...extra });
const fireCard = (key) => clocked("fire", { key, orderId: key, name: key });

function readyView({ waits = new Map(), flash = new Map(), snoozing = new Set(), batch = null } = {}) {
  return {
    waits,
    flash,
    unsnoozeOffers: new Map(),
    snoozing,
    batch,
    progress: (key) => (waits.has(key) ? { secondsLeft: 4, fraction: 0.8 } : null),
    positionArmed: () => true,
  };
}
const readyCtx = (view = readyView(), extra = {}) => ({
  view,
  mode: "clock",
  online: true,
  freeCouriers: [],
  courierName: () => null,
  ...extra,
});
const waitOf = (overrides = {}) => ({
  orderId: "o1",
  commitAt: Date.now() + 4_000,
  armAt: Date.now() - 1,
  sending: false,
  queued: false,
  batch: false,
  via: "card",
  ...overrides,
});
const ALL = { kitchen: true, bar: true };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/* ------------------------------------------------------------------ */
/* R2-2: a barra do polegar                                             */
/* ------------------------------------------------------------------ */

async function thumbText({ cards, can = ALL, view = readyView() }) {
  const thumb = await mount(ready.TudoThumb, {
    cards,
    now: NOW,
    can,
    ready: readyCtx(view),
    handlers: { confirm() {}, undo() {} },
    onShowPrep() {},
  });
  const text = thumb.element.textContent;
  const button = thumb.element.querySelector(".tudo-confirm") !== null;
  await thumb.unmount();
  return { text, button };
}

test("R2-2: com a espera aberta pelo cartao, a barra diz 'Nada a confirmar agora', nao 'quem cuida da cozinha'", async () => {
  const seen = await thumbText({
    cards: [groupCard("g1"), fireCard("f1")],
    view: readyView({ waits: new Map([["g1", waitOf({ via: "card" })]]) }),
  });
  assert.doesNotMatch(seen.text, /thumb\.noPerm/);
  assert.match(seen.text, /tudo\.ready\.thumb\.nothing/);
  // O proximo que chega (em ate 5 min) continua em letra miuda.
  assert.match(seen.text, /tudo\.ready\.thumb\.next:f1/);
});

test("R2-2: com o lote ('Confirmar os 2') em espera, 'Nada a confirmar agora'", async () => {
  const waits = new Map([
    ["g1", waitOf({ batch: true, via: "batch" })],
    ["g2", waitOf({ batch: true, via: "batch" })],
  ]);
  const seen = await thumbText({ cards: [groupCard("g1"), groupCard("g2")], view: readyView({ waits }) });
  assert.doesNotMatch(seen.text, /thumb\.noPerm/);
  assert.match(seen.text, /tudo\.ready\.thumb\.nothing/);
});

test("R2-2: com o +5 segurando o lugar (no grupo, sem confirmar), 'Nada a confirmar agora'", async () => {
  const seen = await thumbText({ cards: [groupCard("g1", { confirmable: false })] });
  assert.doesNotMatch(seen.text, /thumb\.noPerm/);
  assert.match(seen.text, /tudo\.ready\.thumb\.nothing/);
  assert.ok(!seen.button);
});

test("R2-2: com a contagem 0 (o unico ja gravou pelo cartao), 'Nada a confirmar agora', nunca 'Deve estar pronto: 0'", async () => {
  const seen = await thumbText({
    cards: [groupCard("g1")],
    view: readyView({ flash: new Map([["g1", "done"]]) }),
  });
  assert.doesNotMatch(seen.text, /thumb\.noPerm/);
  assert.match(seen.text, /tudo\.ready\.thumb\.nothing/);
});

test("R2-2: quem trava e o bar: 'Quem cuida do bar confirma a bebida.', sem citar a cozinha", async () => {
  const bar = { tickets: [{ id: "kb", status: "IN_PREPARATION", kitchenStation: BAR }] };
  const seen = await thumbText({ cards: [groupCard("g1", bar)], can: { kitchen: true, bar: false } });
  assert.match(seen.text, /tudo\.ready\.line\.noPermBar/);
  assert.doesNotMatch(seen.text, /thumb\.noPerm/);
  assert.ok(!seen.button);
});

test("R2-2: sem a permissao da cozinha continua 'Deve estar pronto: N · quem cuida da cozinha confirma'", async () => {
  const seen = await thumbText({ cards: [groupCard("g1"), groupCard("g2")], can: { kitchen: false, bar: false } });
  assert.match(seen.text, /tudo\.ready\.thumb\.noPerm:2/);
  assert.ok(!seen.button);
  // A cozinha pesa mais que o bar quando faltam as duas.
  const both = { tickets: [{ id: "kb", status: "IN_PREPARATION", kitchenStation: BAR }] };
  const mixed = await thumbText({
    cards: [groupCard("g1", both), groupCard("g2")],
    can: { kitchen: false, bar: false },
  });
  assert.match(mixed.text, /tudo\.ready\.thumb\.noPerm:2/);
});

/* ------------------------------------------------------------------ */
/* R2-5: o "Desfazer todos" reavaliado quando passa a guarda            */
/* ------------------------------------------------------------------ */

test("R2-5: o 'Desfazer todos' perde o aria-disabled quando passa a guarda, sem outro desenho da tela", async () => {
  const waits = new Map([
    ["g1", waitOf({ batch: true, via: "batch" })],
    ["g2", waitOf({ batch: true, via: "batch" })],
  ]);
  const batch = {
    keys: ["g1", "g2"],
    state: "pending",
    ok: 0,
    fail: 0,
    undone: 0,
    text: null,
    tone: "ok",
    armAt: Date.now() + 150,
  };
  const head = await mount(ready.ReadyGroupHead, {
    cards: [groupCard("g1"), groupCard("g2")],
    hidden: new Set(),
    can: ALL,
    ready: readyCtx(readyView({ waits, batch })),
    picking: false,
    onConfirmAll() {},
    onUndoAll() {},
  });
  const undo = () => head.element.querySelector(".tudo-grp-undo");
  assert.equal(undo().getAttribute("aria-disabled"), "true", "antes da guarda o botao e anunciado indisponivel");
  await act(async () => {
    await pause(260);
  });
  await flush();
  assert.equal(undo().getAttribute("aria-disabled"), null, "passada a guarda, o leitor de tela ainda o anuncia indisponivel");
  await head.unmount();
});

/* ------------------------------------------------------------------ */
/* H5a-5: o foco que o gesto tirou do lugar                             */
/* ------------------------------------------------------------------ */

const gestures = { confirm() {}, undo() {}, snooze() {} };

function actionsRow(card, view = readyView()) {
  return h(ready.ReadyCardActions, {
    card,
    name: card.name,
    ready: readyCtx(view),
    handlers: gestures,
    lead: true,
    live: false,
  });
}
const ghostRow = () => h(ready.ReadyGhostActions);
const unsnoozeRow = (card) =>
  h(ready.ReadyUnsnooze, { name: card.name, armed: true, live: false, onUnsnooze() {} });

/** Um quadro minimo: Preparando e Prontos, com o cartao como o `TudoBoard` monta (`data-tudo-flip`). */
function Board({ prep = [], done = [], outside = false }) {
  return h(
    "div",
    null,
    outside ? h("button", { type: "button", id: "fora" }, "Busca") : null,
    h(
      "div",
      { className: "tudo-list", "data-col": "prep" },
      prep.map(({ key, row }) =>
        h(
          "article",
          { key, className: "tudo-card", "data-tudo-card": "", "data-tudo-flip": key, "data-stage": "prep" },
          h("div", { className: "tudo-card-row" }, h("button", { type: "button", className: "tudo-card-name" }, key)),
          row,
        ),
      ),
    ),
    h(
      "div",
      { className: "tudo-list", "data-col": "ready" },
      done.map((key) =>
        h(
          "article",
          { key, className: "tudo-card", "data-tudo-card": "", "data-tudo-flip": key, "data-stage": "ready" },
          h("div", { className: "tudo-card-row" }, h("button", { type: "button", className: "tudo-card-name" }, key)),
          h(
            "div",
            { className: "tudo-card-actions" },
            h("button", { type: "button", className: "tudo-btn", id: `despachar-${key}` }, "Despachar"),
          ),
        ),
      ),
    ),
  );
}

const inCard = (root, key, selector) =>
  root.querySelector(`[data-col="prep"] [data-tudo-flip="${key}"] ${selector}`);
const focusOn = async (element) => {
  assert.ok(element, "o controle a focar existe");
  await act(async () => {
    element.focus();
  });
  assert.ok(document.activeElement === element, "o foco nao entrou no controle");
};
const settle = async () => {
  await flush();
  await act(async () => {
    await pause(20);
  });
  await flush();
};
const where = () => {
  const active = document.activeElement;
  if (!active || active === document.body) return "BODY";
  return `${active.tagName}.${active.className}#${active.id}`;
};

test("H5a-5 (b): depois do +5, o foco vai ao Desfazer do +5 do mesmo cartao (o cartao segura o lugar no meio)", async () => {
  const g1 = groupCard("g1");
  const board = await mount(Board, { prep: [{ key: "g1", row: actionsRow(g1) }] });
  await focusOn(inCard(board.element, "g1", ".tudo-snooze"));
  // O +5 em voo: o cartao segura o lugar, sem botao.
  await board.render({ prep: [{ key: "g1", row: ghostRow() }] });
  await settle();
  // O retorno: o Desfazer do +5 por 2,4 s.
  await board.render({ prep: [{ key: "g1", row: unsnoozeRow(g1) }] });
  await settle();
  const unsnooze = inCard(board.element, "g1", ".tudo-unsnooze");
  assert.ok(document.activeElement === unsnooze, `o foco ficou em ${where()}, nao no Desfazer do +5`);
  await board.unmount();
});

test("H5a-5 (c): depois do Desfazer, o foco volta ao 'Confirmar pronto' do mesmo cartao", async () => {
  const g1 = groupCard("g1");
  const waiting = readyView({ waits: new Map([["g1", waitOf()]]) });
  const board = await mount(Board, { prep: [{ key: "g1", row: actionsRow(g1, waiting) }] });
  await focusOn(inCard(board.element, "g1", ".tudo-ready-undo"));
  await board.render({ prep: [{ key: "g1", row: actionsRow(g1) }] });
  await settle();
  const confirm = inCard(board.element, "g1", "button.tudo-confirm");
  assert.ok(document.activeElement === confirm, `o foco ficou em ${where()}, nao no Confirmar`);
  await board.unmount();
});

test("H5a-5: o Desfazer que fica desabilitado debaixo do foco (ja enviando) devolve o foco ao Confirmar", async () => {
  const g1 = groupCard("g1");
  const waiting = readyView({ waits: new Map([["g1", waitOf()]]) });
  const board = await mount(Board, { prep: [{ key: "g1", row: actionsRow(g1, waiting) }] });
  await focusOn(inCard(board.element, "g1", ".tudo-ready-undo"));
  const sending = readyView({ waits: new Map([["g1", waitOf({ sending: true })]]) });
  await board.render({ prep: [{ key: "g1", row: actionsRow(g1, sending) }] });
  await settle();
  const confirm = inCard(board.element, "g1", "button.tudo-confirm");
  assert.ok(document.activeElement === confirm, `o foco ficou em ${where()}, nao no Confirmar`);
  await board.unmount();
});

test("H5a-5: depois do Desfazer do +5, o foco volta ao 'Confirmar pronto' do mesmo cartao", async () => {
  const g1 = groupCard("g1");
  const board = await mount(Board, { prep: [{ key: "g1", row: unsnoozeRow(g1) }] });
  await focusOn(inCard(board.element, "g1", ".tudo-unsnooze"));
  await board.render({ prep: [{ key: "g1", row: ghostRow() }] });
  await settle();
  await board.render({ prep: [{ key: "g1", row: actionsRow(g1) }] });
  await settle();
  const confirm = inCard(board.element, "g1", "button.tudo-confirm");
  assert.ok(document.activeElement === confirm, `o foco ficou em ${where()}, nao no Confirmar`);
  await board.unmount();
});

test("H5a-5: o Desfazer do +5 que expira debaixo do foco deixa o foco no nome do mesmo cartao", async () => {
  const g1 = groupCard("g1");
  const board = await mount(Board, { prep: [{ key: "g1", row: unsnoozeRow(g1) }] });
  await focusOn(inCard(board.element, "g1", ".tudo-unsnooze"));
  await board.render({ prep: [{ key: "g1", row: null }] });
  await settle();
  const name = inCard(board.element, "g1", ".tudo-card-name");
  assert.ok(document.activeElement === name, `o foco ficou em ${where()}, nao no nome do cartao`);
  await board.unmount();
});

test("H5a-5 (a): gravado, o cartao pousa em Prontos e o foco vai ao nome dele la (nunca ao Despachar)", async () => {
  const g1 = groupCard("g1");
  const g2 = groupCard("g2");
  const done = readyView({ flash: new Map([["g1", "done"]]) });
  const board = await mount(Board, {
    prep: [
      { key: "g1", row: actionsRow(g1, done) },
      { key: "g2", row: actionsRow(g2, done) },
    ],
  });
  await focusOn(inCard(board.element, "g1", "button.tudo-confirm"));
  await board.render({ prep: [{ key: "g2", row: actionsRow(g2) }], done: ["g1"] });
  await settle();
  const landed = board.element.querySelector('[data-col="ready"] [data-tudo-flip="g1"] .tudo-card-name');
  assert.ok(document.activeElement === landed, `o foco ficou em ${where()}, nao no nome do cartao em Prontos`);
  await board.unmount();
});

test("H5a-5: o foco nunca e tirado de onde a pessoa o pos", async () => {
  const g1 = groupCard("g1");
  const board = await mount(Board, { outside: true, prep: [{ key: "g1", row: actionsRow(g1) }] });
  await focusOn(inCard(board.element, "g1", ".tudo-snooze"));
  await board.render({ outside: true, prep: [{ key: "g1", row: ghostRow() }] });
  await settle();
  // A pessoa foi para a busca enquanto o cartao segurava o lugar.
  const outside = board.element.querySelector("#fora");
  await focusOn(outside);
  await board.render({ outside: true, prep: [{ key: "g1", row: unsnoozeRow(g1) }] });
  await settle();
  assert.ok(document.activeElement === outside, `o foco foi roubado para ${where()}`);
  await board.unmount();
});

test("H5a-5: 'Confirmar os 2' leva o foco ao 'Desfazer todos' do mesmo cabecalho", async () => {
  const cards = [groupCard("g1"), groupCard("g2")];
  const base = {
    cards,
    hidden: new Set(),
    can: ALL,
    picking: false,
    onConfirmAll() {},
    onUndoAll() {},
  };
  const head = await mount(ready.ReadyGroupHead, { ...base, ready: readyCtx() });
  const all = [...head.element.querySelectorAll("button")].find((button) =>
    button.textContent.includes("tudo.ready.group.confirmAll:2"),
  );
  await focusOn(all);
  const waits = new Map([
    ["g1", waitOf({ batch: true, via: "batch" })],
    ["g2", waitOf({ batch: true, via: "batch" })],
  ]);
  const batch = { keys: ["g1", "g2"], state: "pending", ok: 0, fail: 0, undone: 0, text: null, tone: "ok", armAt: Date.now() + 300 };
  await head.render({ ...base, ready: readyCtx(readyView({ waits, batch })) });
  await settle();
  const undoAll = head.element.querySelector(".tudo-grp-undo");
  assert.ok(document.activeElement === undoAll, `o foco ficou em ${where()}, nao no Desfazer todos`);
  await head.unmount();
});
