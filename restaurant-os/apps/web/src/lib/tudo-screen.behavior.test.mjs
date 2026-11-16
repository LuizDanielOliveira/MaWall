import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { React, click, loadComponent, mount } from "./test-support/component-harness.mjs";

/**
 * TELA DE TUDO MONTADA DE VERDADE (jsdom, 07/11/2026): o cartao mostra o
 * botao certo de cada etapa, com nome acessivel; no modo Selecionar o
 * controle e uma caixa de marcar real e as acoes somem; o aviso de erro fica
 * no proprio cartao (role=alert); a barra da selecao so oferece o que vale
 * para todos e diz por que o cancelar em lote nao vale.
 */

const t = (key, options) =>
  options && typeof options === "object" && options.count !== undefined
    ? `${key}:${options.count}`
    : options && typeof options === "object" && options.name !== undefined
      ? `${key}:${options.name}`
      : key;
// O modelo e a formatacao tem testes proprios (tudo-model.test.mjs); aqui eles
// sao substituidos para o cartao ser montado sem o catalogo nem a filial.
const model = loadComponent("features/tudo/tudo-model.ts");
/**
 * O que o cartao e as pecas do pronto (`TudoBoard.tsx`, `TudoReady.tsx`,
 * `tudo-ready-view.ts`) importam do modelo: as regras puras de verdade, como a
 * de quem deve. O teste "estatico" no fim confere que esta lista cobre todas
 * as importacoes.
 */
const MODEL_FOR_CARD = [
  "counterOwes",
  "readyUndoProgress",
  "visibleBatch",
  "hiddenSplit",
  "isOwnDeliveryFlow",
  "confirmWhyOf",
];
const stubs = {
  "react-i18next": { useTranslation: () => ({ t }) },
  "./tudo-view": {
    money: (cents) => `R$ ${(cents / 100).toFixed(2)}`,
    clock: () => "20:00",
    useOverflowCount: () => 0,
  },
  "./tudo-model": {
    minutesSince: (at, now) => Math.max(0, Math.floor((now - at) / 60_000)),
    minutesUntil: (at, now) => Math.max(0, Math.ceil((at - now) / 60_000)),
    ...Object.fromEntries(MODEL_FOR_CARD.map((name) => [name, model[name]])),
  },
  // A parte preguicosa ja chegou (a espera dela tem teste proprio).
  "./tudo-ready-locale": {
    ensureTudoReadyLocale: () => Promise.resolve(),
    tudoReadyLocaleLoaded: () => true,
  },
  "./TudoMenu": { TudoMenu: () => null },
};
const { TudoCardView, TudoColumn } = loadComponent("features/tudo/TudoBoard.tsx", stubs);
const { TudoSelectionBar } = loadComponent("features/tudo/TudoTop.tsx", stubs);
const ready = loadComponent("features/tudo/TudoReady.tsx", stubs);

const NOW = Date.parse("2026-11-07T21:00:00.000Z");

function card(overrides = {}) {
  return {
    key: "order:o1",
    stage: "new",
    orderId: "o1",
    ticketId: null,
    deliveryId: null,
    deliveryStatus: null,
    deliveryVersion: null,
    courierId: null,
    source: "ifood",
    kind: "delivery",
    code: "8812",
    name: "Ana Souza",
    phone: null,
    brand: null,
    totalCents: 5690,
    paidCents: 0,
    remainingCents: null,
    prepaid: false,
    tableCode: null,
    tableId: null,
    place: "Centro",
    itemsCount: 2,
    itemsReady: 0,
    at: NOW - 2 * 60_000,
    deadlineAt: NOW + 6 * 60_000,
    scheduledFor: null,
    late: false,
    next: "accept",
    cancel: { kind: "partnerReject", partner: "IFOOD" },
    cancelRequested: false,
    cancelledByPartner: false,
    haystack: "ana souza 8812",
    order: null,
    awaiting: null,
    ticket: null,
    tickets: [],
    // Pronto pelo tempo (15/11/2026): fora do relogio, como em Novos.
    due: "off",
    clock: null,
    inGroup: false,
    confirmable: false,
    flow: "ifoodCourier",
    readyAt: null,
    readyHow: null,
    readyByName: null,
    notifyUntil: null,
    notifyFailed: false,
    leftEarly: false,
    ...overrides,
  };
}

function recorder() {
  const calls = [];
  const handler = (name) => (value) => calls.push([name, value?.key]);
  return {
    calls,
    handlers: {
      open: handler("open"),
      toggle: handler("toggle"),
      accept: handler("accept"),
      reject: handler("reject"),
      dispatch: handler("dispatch"),
      handOff: handler("handOff"),
      notifyIfood: handler("notifyIfood"),
    },
  };
}

const ALL = { accept: true, reject: true, dispatch: true, handOff: true, notify: true };

function props(overrides = {}) {
  const { handlers, calls } = recorder();
  return {
    calls,
    props: {
      card: card(),
      now: NOW,
      lead: true,
      picking: false,
      picked: false,
      busy: false,
      feedback: undefined,
      dimmed: false,
      abilities: ALL,
      handlers,
      ...overrides,
    },
  };
}

const buttons = (root) => [...root.querySelectorAll("button")].map((button) => button.textContent.trim());

test("novo do iFood: Aceitar e Recusar no cartao, nome abre o pedido", async () => {
  const { props: p, calls } = props();
  const view = await mount(TudoCardView, p);
  assert.deepEqual(buttons(view.element).slice(1), ["tudo.card.accept", "tudo.card.reject"]);
  const name = view.element.querySelector(".tudo-card-name");
  assert.equal(name.getAttribute("aria-label"), "tudo.card.open:Ana Souza");
  await click([...view.element.querySelectorAll("button")].find((b) => b.textContent === "tudo.card.accept"));
  await click(name);
  assert.deepEqual(calls, [["accept", "order:o1"], ["open", "order:o1"]]);
  await view.unmount();
});

test("pronto: o botao do proximo passo, e nenhum sem a permissao", async () => {
  const ready = card({ stage: "ready", next: "dispatch", at: NOW - 60_000 });
  const allowed = await mount(TudoCardView, props({ card: ready }).props);
  assert.ok(buttons(allowed.element).some((label) => label.includes("tudo.card.dispatch")));
  await allowed.unmount();
  const denied = await mount(TudoCardView, props({ card: ready, abilities: { ...ALL, dispatch: false } }).props);
  assert.ok(!buttons(denied.element).some((label) => label.includes("tudo.card.dispatch")));
  await denied.unmount();
});

test("Selecionar: caixa de marcar real, o cartao inteiro marca, acoes somem", async () => {
  const { props: p, calls } = props({ picking: true });
  const view = await mount(TudoCardView, p);
  const box = view.element.querySelector('input[type="checkbox"]');
  assert.ok(box, "caixa de marcar existe");
  assert.equal(box.getAttribute("aria-label"), "tudo.card.pick:Ana Souza");
  assert.ok(view.element.querySelector(".tudo-card-actions") === null, "sem Aceitar/Recusar no modo selecao");
  await click(view.element.querySelector(".tudo-card-line"));
  assert.deepEqual(calls, [["toggle", "order:o1"]]);
  await view.unmount();
});

test("cancelado pelo iFood: aviso no cartao e nenhum botao de acao", async () => {
  const gone = card({ stage: "prep", next: null, cancelledByPartner: true, deadlineAt: null });
  const view = await mount(TudoCardView, props({ card: gone }).props);
  // O texto do parceiro (15/11/2026): "Cancelado pelo iFood" ou "pela 99Food".
  assert.match(view.element.textContent, /tudo\.ready\.partner\.cancelledBy\.IFOOD/);
  assert.ok(view.element.querySelector(".tudo-card-actions") === null, "o cartao do cancelado pelo iFood ganhou acao");
  await view.unmount();
});

test("erro fica no proprio cartao, anunciado como alerta", async () => {
  const view = await mount(
    TudoCardView,
    props({ feedback: { tone: "error", text: "Pedido do iFood: altere ou cancele pelo iFood.", at: NOW } }).props,
  );
  const alert = view.element.querySelector('[role="alert"]');
  assert.ok(alert);
  assert.match(alert.textContent, /cancele pelo iFood/);
  await view.unmount();
});

test("barra da selecao: so o que vale para todos, e o porque do cancelar travado", async () => {
  const noop = () => {};
  const view = await mount(TudoSelectionBar, {
    count: 2,
    actions: { accept: true, dispatch: false, swap: false, remove: false, cancel: false, cancelWhy: "ifoodMany" },
    onAccept: noop,
    onDispatch: noop,
    onSwap: noop,
    onRemove: noop,
    onCancel: noop,
    onDone: noop,
  });
  const labels = buttons(view.element);
  assert.ok(labels.includes("tudo.selection.accept:2"));
  assert.ok(!labels.includes("tudo.selection.dispatch"));
  const cancel = [...view.element.querySelectorAll("button")].find((b) => b.textContent.includes("tudo.selection.cancel"));
  assert.equal(cancel.disabled, true);
  const why = view.element.querySelector(`#${cancel.getAttribute("aria-describedby")}`);
  assert.equal(why?.textContent, "tudo.selection.whyIfoodMany");
  assert.equal(view.element.querySelector('[role="toolbar"]')?.getAttribute("aria-label"), "tudo.selection.toolbar");
  await view.unmount();
});

void React;

/* --------------------- 21: o balcao que ficou a receber --------------------- */

const owing = (overrides = {}) =>
  card({
    source: "house",
    kind: "counter",
    stage: "prep",
    next: null,
    code: "B-4F21A",
    name: "Rita",
    totalCents: 2890,
    paidCents: 0,
    remainingCents: 2890,
    deadlineAt: null,
    cancel: { kind: "void" },
    ...overrides,
  });

test("21: balcao e retirada com a conta aberta: o cartao diz 'falta' em alerta, sem pagamento parcial", async () => {
  const cases = [
    { kind: "counter", stage: "prep" },
    { kind: "takeaway", stage: "prep" },
    { kind: "counter", stage: "ready", next: "handOff" },
  ];
  for (const { kind, ...rest } of cases) {
    const { props: p } = props({ card: owing({ kind, ...rest }) });
    const view = await mount(TudoCardView, p);
    const tone = [...view.element.querySelectorAll(".tudo-tone")].find((element) => element.textContent.includes("tudo.card.toReceive"));
    assert.ok(tone, `${kind}: o cartao disse 'paga na retirada' com a conta aberta`);
    assert.equal(tone.getAttribute("data-tone"), "warn");
    await view.unmount();
  }
  // Entrega cobra na porta: nao e alerta.
  const { props: door } = props({ card: owing({ kind: "delivery", stage: "ready", next: "dispatch" }) });
  const view = await mount(TudoCardView, door);
  assert.match(view.element.textContent, /tudo\.card\.payOnDelivery/);
  await view.unmount();
});

test("21: a folha do pedido a receber oferece 'Receber', que abre a conta", async () => {
  const sheetStubs = {
    "react-i18next": { useTranslation: () => ({ t: (key, options) => (options?.amount ? `${key}:${options.amount}` : key) }) },
    "./tudo-view": { money: (cents) => `R$ ${(cents / 100).toFixed(2)}`, clock: () => "20:00" },
    "./tudo-model": { ticketLane: () => "kitchen" },
    "../../ui/dialog-lifecycle": { useDialogLifecycle() {} },
    "../../ui/press-origin": { applyPressOrigin() {} },
    "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
  };
  const { TudoDetailSheet } = loadComponent("features/tudo/TudoSheet.tsx", sheetStubs);
  const abilities = { accept: false, reject: false, dispatch: false, handOff: true, cancel: false, kitchenReady: false, barReady: false };
  const actions = { busy: new Set(), feedback: new Map() };
  const base = { courierName: null, abilities, actions, onClose() {}, onAccept() {}, onReject() {}, onDispatch() {}, onHandOff() {}, onCancel() {}, onOpenOrders() {}, onOpenTable: null };
  const opened = [];
  const view = await mount(TudoDetailSheet, { ...base, card: owing(), onOpenBill: () => opened.push("bill") });
  const receive = document.querySelector("#tudo-detail-receive");
  assert.ok(receive, "a folha nao ofereceu Receber");
  assert.equal(receive.textContent, "tudo.sheet.detail.receive:R$ 28.90");
  await click(receive);
  assert.deepEqual(opened, ["bill"]);
  await view.unmount();
  // Sem a permissao (a tela nao passa a acao), nada de Receber.
  const plain = await mount(TudoDetailSheet, { ...base, card: owing() });
  assert.ok(document.querySelector("#tudo-detail-receive") === null, "sem a permissao, a folha ofereceu Receber");
  await plain.unmount();
});

/* ---------------- 14/11: o dinheiro do link no cartao e na folha ---------------- */

test("14/11: pago no link nunca diz 'cobrar'; o Pix sem o dinheiro diz 'pagamento pendente' em alerta", async () => {
  // Pago no link com a conta sem o registro: o modelo marca `prepaid` (T18).
  const paid = props({
    card: card({ source: "link", stage: "ready", next: "dispatch", prepaid: true, remainingCents: 5690, deadlineAt: null, cancel: { kind: "void" } }),
  });
  let view = await mount(TudoCardView, paid.props);
  assert.match(view.element.textContent, /tudo\.card\.paid/);
  assert.doesNotMatch(view.element.textContent, /tudo\.card\.payOnDelivery|tudo\.card\.toReceive/);
  await view.unmount();
  // Com a conta sem o registro: "ja pago no link", em alerta, em cada etapa.
  for (const stage of ["new", "ready"]) {
    const extra = stage === "new" ? { next: "accept", cancel: { kind: "linkReject" } } : { next: "dispatch", deadlineAt: null, cancel: { kind: "void" } };
    const unsettled = props({ card: card({ source: "link", stage, prepaid: true, paidUnsettled: true, remainingCents: 5690, ...extra }) });
    view = await mount(TudoCardView, unsettled.props);
    const tone = [...view.element.querySelectorAll(".tudo-tone")].find((element) => element.textContent.includes("tudo.card.paidLink"));
    assert.ok(tone, `${stage}: o pago sem registro nao disse 'ja pago no link'`);
    assert.ok(tone.getAttribute("data-tone") === "warn", `${stage}: o pago sem registro nao ficou em alerta`);
    assert.doesNotMatch(view.element.textContent, /tudo\.card\.payOnDelivery|tudo\.card\.toReceive/);
    await view.unmount();
  }
  const stages = {
    new: { next: "accept", cancel: { kind: "linkReject" } },
    prep: { next: null, deadlineAt: null, cancel: { kind: "void" } },
    ready: { next: "dispatch", deadlineAt: null, cancel: { kind: "void" } },
  };
  for (const [stage, extra] of Object.entries(stages)) {
    for (const kind of ["delivery", "takeaway"]) {
      const pending = props({
        card: card({ source: "link", kind, stage, payPending: true, remainingCents: stage === "new" ? null : 5690, ...extra }),
      });
      view = await mount(TudoCardView, pending.props);
      const tone = [...view.element.querySelectorAll(".tudo-tone")].find((element) =>
        element.textContent.includes("tudo.card.payPending"),
      );
      assert.ok(tone, `${stage}/${kind}: o Pix sem o dinheiro nao disse 'pagamento pendente'`);
      assert.equal(tone.getAttribute("data-tone"), "warn");
      assert.doesNotMatch(view.element.textContent, /tudo\.card\.paid|tudo\.card\.payOnDelivery|tudo\.card\.payOnPickup/);
      await view.unmount();
    }
  }
});

test("14/11: a folha do pago no link nao oferece 'Receber' nem avisa saldo ao entregar", async () => {
  const sheetStubs = {
    "react-i18next": { useTranslation: () => ({ t: (key, options) => (options?.amount ? `${key}:${options.amount}` : key) }) },
    "./tudo-view": { money: (cents) => `R$ ${(cents / 100).toFixed(2)}`, clock: () => "20:00" },
    "./tudo-model": { ticketLane: () => "kitchen" },
    "../../ui/dialog-lifecycle": { useDialogLifecycle() {} },
    "../../ui/press-origin": { applyPressOrigin() {} },
    "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
  };
  const { TudoDetailSheet, TudoHandOffSheet } = loadComponent("features/tudo/TudoSheet.tsx", sheetStubs);
  const abilities = { accept: false, reject: false, dispatch: false, handOff: true, cancel: false, kitchenReady: false, barReady: false };
  const actions = { busy: new Set(), feedback: new Map(), handOff: async () => true };
  const base = { courierName: null, abilities, actions, onClose() {}, onAccept() {}, onReject() {}, onDispatch() {}, onHandOff() {}, onCancel() {}, onOpenOrders() {}, onOpenTable: null };
  const paidLink = owing({ source: "link", kind: "takeaway", stage: "ready", next: "handOff", prepaid: true });
  let view = await mount(TudoDetailSheet, { ...base, card: paidLink, onOpenBill: () => {} });
  assert.ok(document.querySelector("#tudo-detail-receive") === null, "a folha ofereceu Receber num pedido pago no link");
  assert.match(document.body.textContent, /tudo\.card\.paid/);
  await view.unmount();
  // Com a conta sem o registro: "ja pago no link", em alerta.
  view = await mount(TudoDetailSheet, { ...base, card: { ...paidLink, paidUnsettled: true }, onOpenBill: () => {} });
  const unsettledNote = [...document.querySelectorAll(".tudo-tone")].find((element) => element.textContent.includes("tudo.card.paidLink"));
  assert.ok(unsettledNote, "a folha do pago sem registro nao disse 'ja pago no link'");
  assert.ok(unsettledNote.getAttribute("data-tone") === "warn", "o pago sem registro nao ficou em alerta");
  assert.ok(document.querySelector("#tudo-detail-receive") === null, "a folha ofereceu Receber num pago sem registro");
  await view.unmount();
  view = await mount(TudoHandOffSheet, { card: paidLink, actions, onClose() {}, onOpenBilling() {} });
  assert.doesNotMatch(document.body.textContent, /tudo\.sheet\.handOff\.owes/, "a entrega avisou saldo de um pedido pago no link");
  await view.unmount();
  // O pendente: a folha diz, e o saldo continua recebivel no caixa.
  const pendingLink = owing({ source: "link", kind: "takeaway", stage: "ready", next: "handOff", payPending: true });
  view = await mount(TudoDetailSheet, { ...base, card: pendingLink, onOpenBill: () => {} });
  assert.match(document.body.textContent, /tudo\.card\.payPending/);
  assert.ok(document.querySelector("#tudo-detail-receive"), "o pendente perdeu o Receber");
  await view.unmount();
});

test("14/11: o bloco do motoboy le o mesmo dinheiro do link que Prontos", () => {
  const { stopLabel } = loadComponent("features/tudo/tudo-stop-label.ts", { "./tudo-view": stubs["./tudo-view"] });
  // O bloco usa este rotulo (e nao outro).
  const side = readFileSync(new URL("../features/tudo/TudoSide.tsx", import.meta.url), "utf8");
  assert.match(side, /import \{ stopLabel \} from "\.\/tudo-stop-label";/);
  assert.match(side, /stopLabel\(stop, t\)/);
  const tt = (key, values) => (values?.amount ? `${key}:${values.amount}` : key);
  // Saiu com o motoboy: a entrega nasce "PENDING" e a conta ainda deve.
  const delivery = { paymentStatus: "PENDING", paymentMethod: null, amountReceivedCents: null, totalCents: 5690, bill: { remainingCents: 5690, paidCents: 0 } };
  const stop = (stopCard) => ({ delivery, card: stopCard, done: false });
  assert.equal(stopLabel(stop(card({ source: "link", prepaid: true, paidUnsettled: true })), tt), "tudo.couriers.stopPaid:R$ 56.90");
  assert.equal(stopLabel(stop(card({ source: "link", payPending: true })), tt), "tudo.couriers.stopPending:R$ 56.90");
  // Como antes: forma da porta (o cartao nao e pago nem pendente) e sem cartao.
  assert.equal(stopLabel(stop(card({ source: "link" })), tt), "tudo.couriers.stopCharge:R$ 56.90");
  assert.equal(stopLabel(stop(null), tt), "tudo.couriers.stopCharge:R$ 56.90");
  assert.equal(
    stopLabel({ delivery: { ...delivery, paymentStatus: "PREPAID" }, card: null, done: false }, tt),
    "tudo.couriers.stopPaid:R$ 56.90",
  );
});

/* ===================== Pronto pelo tempo (15/11/2026) ===================== */

/*
 * O CARTAO NO RELOGIO, ESTADO POR ESTADO (espec. 2.3 e 2.4, prototipo
 * aprovado): o canto, a linha do proximo passo, a linha do tempo e os botoes.
 * O gancho do gesto (`useTudoReady`) e falso aqui: o cartao so desenha o que
 * ele diz e devolve os toques. Nos do DOM so com `assert.ok(a === b)`.
 */
const MIN = 60_000;
const TIMES = {
  fire: { startAt: NOW - 10 * MIN, dueAt: NOW + 30 * MIN, deadlineAt: NOW + 50 * MIN },
  near: { startAt: NOW - 37 * MIN, dueAt: NOW + 3 * MIN, deadlineAt: NOW + 23 * MIN },
  due: { startAt: NOW - 41 * MIN, dueAt: NOW - MIN, deadlineAt: NOW + 19 * MIN },
  overdue: { startAt: NOW - 65 * MIN, dueAt: NOW - 25 * MIN, deadlineAt: NOW - 5 * MIN },
  recheck: { startAt: NOW - 61 * MIN, dueAt: NOW + 4 * MIN, deadlineAt: NOW - MIN },
};
const GROUPED_IN_CLOCK = { fire: false, near: false, due: true, overdue: true, recheck: false };

/** Um pedido da loja online, retirada, no relogio, no ponto `due` do tempo. */
function clocked(due, overrides = {}) {
  return card({
    stage: "prep",
    next: null,
    source: "link",
    kind: "takeaway",
    place: null,
    deadlineAt: null,
    cancel: { kind: "void" },
    due,
    clock: { ...TIMES[due], nearMs: 5 * MIN, addedAt: null, noPrep: false },
    inGroup: GROUPED_IN_CLOCK[due],
    confirmable: true,
    flow: "linkTakeaway",
    tickets: [
      {
        id: "k1",
        status: "IN_PREPARATION",
        createdAt: new Date(TIMES[due].startAt).toISOString(),
        kitchenStation: { id: "s", name: "Cozinha", type: "KITCHEN" },
      },
    ],
    ...overrides,
  });
}

function readyView({ waits = new Map(), flash = new Map(), offers = new Map(), snoozing = new Set(), batch = null } = {}) {
  return {
    waits,
    flash,
    unsnoozeOffers: offers,
    snoozing,
    batch,
    progress: (key) => (waits.has(key) ? { secondsLeft: 4, fraction: 0.8 } : null),
    positionArmed: () => true,
  };
}

function readyCtx(view = readyView(), extra = {}) {
  return { view, mode: "clock", online: true, freeCouriers: ["Zeca"], courierName: () => "Zeca", ...extra };
}

function waitOf(overrides = {}) {
  return {
    orderId: "o1",
    commitAt: Date.now() + 4_000,
    armAt: Date.now() - 1,
    sending: false,
    queued: false,
    batch: false,
    via: "card",
    ...overrides,
  };
}

/** Os gestos do pronto, gravados como [gesto, chave, via]. */
function readyRecorder() {
  const { calls, handlers } = recorder();
  const gesture = (name) => (value, via) => calls.push(via ? [name, value?.key, via] : [name, value?.key]);
  return {
    calls,
    handlers: {
      ...handlers,
      confirm: gesture("confirm"),
      undo: gesture("undo"),
      snooze: gesture("snooze"),
      unsnooze: gesture("unsnooze"),
      markAll: gesture("markAll"),
    },
  };
}

const CAN = { ...ALL, confirm: true, confirmWhy: null };

async function mountClocked(target, { ctx = readyCtx(), abilities = CAN, lead = true, feedback } = {}) {
  const { calls, handlers } = readyRecorder();
  const view = await mount(TudoCardView, {
    card: target,
    now: NOW,
    lead,
    picking: false,
    picked: false,
    busy: false,
    feedback,
    dimmed: false,
    abilities,
    handlers,
    ready: ctx,
  });
  const article = view.element.querySelector("article");
  return { view, calls, article, text: () => view.element.textContent };
}

test("E1 e E2 no fogo e chegando: 'pronto em N min', linha do tempo, sem botao e sem a barra de 5 px", async () => {
  for (const due of ["fire", "near"]) {
    const { view, article, text } = await mountClocked(clocked(due));
    assert.equal(article.getAttribute("data-phase"), due);
    assert.match(text(), new RegExp(`tudo\\.ready\\.seal\\.${due}`));
    assert.ok(article.querySelector(".tudo-tl") !== null, `${due}: sem a linha do tempo`);
    assert.ok(article.querySelector(".tudo-tl-notch") !== null, `${due}: sem o entalhe`);
    assert.ok(article.querySelector(".tudo-progress") === null, `${due}: a barra de 5 px continuou`);
    assert.ok(article.querySelector(".tudo-confirm") === null, `${due}: o fogo ganhou Confirmar (T1)`);
    assert.ok(article.querySelector(".tudo-card-actions") === null, `${due}: o fogo ganhou acoes`);
    // A linha de hoje continua: o tipo e os itens.
    assert.match(text(), /tudo\.card\.takeaway/);
    assert.match(text(), /tudo\.card\.items:2/);
    // O leitor de tela ouve a faixa inteira.
    assert.match(text(), /tudo\.ready\.sr\.clock/);
    await view.unmount();
  }
});

test("E3 deve estar pronto: selo, linha do proximo passo com 'ate', Confirmar terracota so no primeiro e +5", async () => {
  const { view, calls, article, text } = await mountClocked(clocked("due"));
  assert.equal(article.getAttribute("data-phase"), "due");
  const seal = article.querySelector(".tudo-seal");
  assert.ok(seal !== null, "sem o selo");
  assert.match(seal.textContent, /tudo\.ready\.seal\.due/);
  assert.ok(seal.querySelector(".tudo-halo") !== null, "o sino sem o halo");
  const slot = article.querySelector(".tudo-slot");
  assert.ok(slot !== null, "sem a linha do proximo passo");
  assert.match(slot.textContent, /tudo\.ready\.before\.linkTakeaway/);
  assert.match(slot.querySelector(".tudo-right").textContent, /tudo\.ready\.line\.until/);
  assert.doesNotMatch(text(), /tudo\.card\.items/, "o grupo troca a linha do endereco pela do proximo passo");
  const confirm = article.querySelector(".tudo-confirm");
  assert.equal(confirm.getAttribute("data-variant"), "primary");
  assert.equal(confirm.getAttribute("aria-label"), "tudo.ready.btn.confirmAria:Ana Souza");
  assert.equal(confirm.getAttribute("aria-disabled"), null);
  const snooze = article.querySelector(".tudo-snooze");
  assert.equal(snooze.getAttribute("aria-label"), "tudo.ready.btn.snoozeAria");
  assert.ok(confirm.nextElementSibling === snooze, "o +5 mora a direita do Confirmar");
  await click(confirm);
  await click(snooze);
  assert.deepEqual(calls, [
    ["confirm", "order:o1", "card"],
    ["snooze", "order:o1", "card"],
  ]);
  await view.unmount();
  // Os outros do grupo: tonal.
  const second = await mountClocked(clocked("due"), { lead: false });
  assert.equal(second.article.querySelector(".tudo-confirm").getAttribute("data-variant"), "tonal");
  await second.view.unmount();
});

test("E4 confirmando: o botao vira 'Confirmando...' sem toque, a linha diz o efeito e o Desfazer e OUTRO elemento", async () => {
  const waits = new Map([["order:o1", waitOf({ armAt: Date.now() + 300 })]]);
  const { view, calls, article, text } = await mountClocked(clocked("due"), { ctx: readyCtx(readyView({ waits })) });
  const confirm = article.querySelector(".tudo-confirm");
  assert.match(confirm.textContent, /tudo\.ready\.btn\.confirming/);
  assert.equal(confirm.getAttribute("aria-disabled"), "true");
  assert.equal(confirm.getAttribute("data-variant"), "wait");
  assert.ok(confirm.querySelector(".tudo-fuse") !== null, "sem o pavio");
  assert.match(article.querySelector(".tudo-slot").textContent, /tudo\.ready\.wait\.linkTakeaway/);
  const undo = article.querySelector(".tudo-ready-undo");
  assert.ok(undo !== null, "sem o Desfazer");
  assert.ok(undo !== confirm, "o Desfazer ficou no pixel do Confirmar");
  assert.ok(confirm.nextElementSibling === undo, "o Desfazer nasce na vaga do +5, a direita");
  assert.ok(article.querySelector(".tudo-snooze") === null, "o +5 continuou na espera");
  assert.ok(article.querySelector(".tudo-undo") === null, "a classe do Desfazer do topo (tudo-undo) voltou");
  assert.equal(undo.getAttribute("aria-label"), "tudo.ready.btn.undoAria:Ana Souza");
  assert.match(undo.textContent, /tudo\.ready\.btn\.undo/);
  // Armado so depois de 300 ms.
  assert.equal(undo.getAttribute("aria-disabled"), "true");
  assert.match(text(), /tudo\.ready\.sr\.waiting/);
  // Tocar de novo no mesmo lugar nao desfaz nem acelera.
  await click(confirm);
  assert.deepEqual(calls, []);
  await view.unmount();

  const armed = new Map([["order:o1", waitOf()]]);
  const later = await mountClocked(clocked("due"), { ctx: readyCtx(readyView({ waits: armed })) });
  const armedUndo = later.article.querySelector(".tudo-ready-undo");
  assert.equal(armedUndo.getAttribute("aria-disabled"), null);
  await click(armedUndo);
  assert.deepEqual(later.calls, [["undo", "order:o1"]]);
  await later.view.unmount();

  // Sem rede no fim da espera: guardado, sem pavio e sem contagem.
  const queued = new Map([["order:o1", waitOf({ queued: true })]]);
  const offline = await mountClocked(clocked("due"), { ctx: readyCtx(readyView({ waits: queued })) });
  assert.match(offline.article.querySelector(".tudo-slot").textContent, /tudo\.ready\.line\.offlineQueued/);
  assert.ok(offline.article.querySelector(".tudo-fuse") === null);
  assert.match(offline.article.querySelector(".tudo-ready-undo").textContent, /tudo\.ready\.btn\.undoPlain/);
  await offline.view.unmount();
});

test("E5 gravou: 'Pronto' no botao, faixa verde, a vaga da direita guarda o lugar e o leitor ouve", async () => {
  const flash = new Map([["order:o1", "done"]]);
  const { view, article, text } = await mountClocked(clocked("due", { confirmable: false }), {
    ctx: readyCtx(readyView({ flash })),
    feedback: { tone: "ok", text: "Pronto. O cliente ja ve.", at: NOW },
  });
  const confirm = article.querySelector(".tudo-confirm");
  assert.match(confirm.textContent, /tudo\.ready\.btn\.done/);
  assert.equal(confirm.getAttribute("data-variant"), "done");
  assert.equal(confirm.getAttribute("aria-disabled"), "true");
  assert.ok(article.querySelector(".tudo-slot-keep") !== null, "o Confirmar mudou de largura");
  assert.equal(article.getAttribute("data-flash"), "");
  assert.match(text(), /tudo\.ready\.sr\.saved/);
  // O retorno do canal aparece em Prontos, depois do "Pronto".
  assert.ok(article.querySelector(".tudo-feedback") === null);
  await view.unmount();
});

test("E6 passou do prazo: selo em negrito, 'prazo era', ambar e nunca vermelho", async () => {
  const { view, article, text } = await mountClocked(clocked("overdue"));
  assert.equal(article.getAttribute("data-phase"), "overdue");
  const seal = article.querySelector(".tudo-seal");
  assert.equal(seal.getAttribute("data-bold"), "");
  // Rotulo inteiro e o do cartao estreito ("passou 5 min").
  assert.match(seal.textContent, /tudo\.ready\.seal\.overdue/);
  assert.match(seal.textContent, /tudo\.ready\.seal\.overdueShort/);
  assert.match(article.querySelector(".tudo-slot .tudo-right").textContent, /tudo\.ready\.line\.deadlineWas/);
  // A hora tambem mora na linha do nome (so o cartao estreito a mostra).
  assert.match(article.querySelector(".tudo-card-row .tudo-right").textContent, /tudo\.ready\.line\.deadlineWas/);
  assert.ok(article.querySelector(".tudo-confirm") !== null);
  assert.ok(article.querySelector('[data-tone="danger"], [data-tone="error"]') === null, "atrasado nao e erro");
  assert.doesNotMatch(text(), /tudo\.card\.late/);
  await view.unmount();
  const css = readFileSync(new URL("../features/tudo/tudo.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const late = [...css.matchAll(/\.tudo-card\[data-phase="(?:overdue|k3)"\][^{]*\{[^}]*\}/g)].map((match) => match[0]);
  assert.ok(late.length >= 3, "sem as regras do passou do prazo");
  for (const rule of late) assert.doesNotMatch(rule, /danger/, `vermelho no atrasado: ${rule}`);
});

test("E7 +5: segura o lugar sem botao; depois o Desfazer a esquerda; 'confere em N min' no ambar", async () => {
  // Em voo: a linha de acoes vira fantasma (mesma altura, nada a tocar).
  const flying = await mountClocked(clocked("due", { confirmable: false }), {
    ctx: readyCtx(readyView({ snoozing: new Set(["order:o1"]) })),
  });
  const ghost = flying.article.querySelector(".tudo-card-actions[data-ghost]");
  assert.ok(ghost !== null, "sem a linha fantasma");
  assert.equal(ghost.getAttribute("aria-hidden"), "true");
  assert.ok(ghost.hasAttribute("inert"), "a linha fantasma aceita toque");
  assert.ok(ghost.querySelector("button") === null);
  await flying.view.unmount();
  // Voltou ao fogo com a oferta do Desfazer (2,4 s).
  const offers = new Map([["order:o1", { token: "t", until: Date.now() + 2_000, armAt: Date.now() - 1 }]]);
  const back = await mountClocked(clocked("fire"), {
    ctx: readyCtx(readyView({ offers })),
    feedback: { tone: "ok", text: "Mais 5 min.", at: NOW },
  });
  const unsnooze = back.article.querySelector(".tudo-unsnooze");
  assert.ok(unsnooze !== null, "sem o Desfazer do +5");
  assert.equal(unsnooze.getAttribute("aria-label"), "tudo.ready.btn.unsnoozeAria:Ana Souza");
  await click(unsnooze);
  assert.deepEqual(back.calls, [["unsnooze", "order:o1"]]);
  await back.view.unmount();
  // Depois do prazo: "confere em N min", em ambar, com "prazo era".
  const recheck = await mountClocked(clocked("recheck"));
  assert.equal(recheck.article.getAttribute("data-phase"), "recheck");
  const corner = recheck.article.querySelector(".tudo-card-top .tudo-when");
  assert.equal(corner.getAttribute("data-tone"), "warn");
  assert.match(corner.textContent, /tudo\.ready\.seal\.recheck/);
  assert.match(recheck.text(), /tudo\.ready\.line\.deadlineWas/);
  assert.ok(recheck.article.querySelector(".tudo-confirm") === null, "o +5 depois do prazo volta ao fogo, sem botao");
  await recheck.view.unmount();
});

test("E8 a cozinha marcou: selo verde no lugar, sem botao para tocar", async () => {
  const flash = new Map([["order:o1", "kitchen"]]);
  const { view, article } = await mountClocked(clocked("due", { confirmable: false }), {
    ctx: readyCtx(readyView({ flash })),
  });
  const seal = article.querySelector(".tudo-seal");
  assert.equal(seal.getAttribute("data-tone"), "ok");
  assert.match(seal.textContent, /tudo\.ready\.seal\.kitchenMarked/);
  assert.ok(article.querySelector(".tudo-card-actions[data-ghost]") !== null);
  assert.ok(article.querySelector("button.tudo-confirm") === null);
  await view.unmount();
});

test("E10 recusa: a linha vermelha no proprio cartao (alerta) e os botoes de volta", async () => {
  const { view, article } = await mountClocked(clocked("due"), {
    feedback: { tone: "error", text: "Este pedido mudou em outro aparelho. Confira de novo.", at: NOW },
  });
  const line = article.querySelector('.tudo-slot [role="alert"]');
  assert.ok(line !== null, "a recusa nao ficou na linha do cartao");
  assert.equal(line.getAttribute("data-tone"), "error");
  assert.match(line.textContent, /mudou em outro aparelho/);
  assert.ok(article.querySelector(".tudo-feedback") === null, "a recusa saiu duas vezes");
  assert.ok(article.querySelector(".tudo-confirm") !== null, "os botoes nao voltaram");
  await view.unmount();
});

test("E11 sem permissao: so a frase de quem confirma, sem botao", async () => {
  for (const [why, key] of [
    ["kitchen", "noPermKitchen"],
    ["bar", "noPermBar"],
  ]) {
    const { view, article } = await mountClocked(clocked("due"), {
      abilities: { ...ALL, confirm: false, confirmWhy: why },
    });
    assert.match(article.querySelector(".tudo-slot").textContent, new RegExp(`tudo\\.ready\\.line\\.${key}`));
    assert.ok(article.querySelector(".tudo-confirm") === null, `${why}: Confirmar sem permissao`);
    assert.ok(article.querySelector(".tudo-snooze") === null, `${why}: +5 sem permissao`);
    await view.unmount();
  }
});

test("E12 fora do relogio: como hoje ('ha N min', a barra de itens, sem linha do tempo)", async () => {
  const off = clocked("fire", { clock: null, due: "off", inGroup: false, confirmable: false, at: NOW - 12 * MIN });
  const { view, article, text } = await mountClocked(off);
  assert.equal(article.getAttribute("data-phase"), null);
  assert.match(text(), /tudo\.card\.since/);
  assert.ok(article.querySelector(".tudo-tl") === null);
  assert.ok(article.querySelector(".tudo-progress") !== null, "a barra de itens de hoje sumiu fora do relogio");
  assert.ok(article.querySelector(".tudo-confirm") === null);
  await view.unmount();
});

test("K2 e K3 com tela na cozinha: o 'deve estar pronto' fica sem botao; o passou do prazo confirma em tonal", async () => {
  const kitchen = (view) => readyCtx(view, { mode: "kitchen" });
  const k2 = await mountClocked(clocked("due", { inGroup: false }), { ctx: kitchen(readyView()) });
  assert.equal(k2.article.getAttribute("data-phase"), "k2");
  assert.match(k2.article.querySelector(".tudo-seal").textContent, /tudo\.ready\.seal\.due/);
  assert.ok(k2.article.querySelector(".tudo-confirm") === null, "K2 ganhou botao");
  await k2.view.unmount();
  const k3 = await mountClocked(clocked("overdue"), { ctx: kitchen(readyView()), lead: true });
  assert.equal(k3.article.getAttribute("data-phase"), "k3");
  assert.match(k3.article.querySelector(".tudo-slot").textContent, /tudo\.ready\.line\.kitchenPending/);
  assert.equal(k3.article.querySelector(".tudo-confirm").getAttribute("data-variant"), "tonal", "K3 nunca e terracota");
  await k3.view.unmount();
});

test("sem internet antes do toque: o Confirmar apagado diz 'Sem internet' e a linha diz quando", async () => {
  const { view, article } = await mountClocked(clocked("due"), { ctx: readyCtx(readyView(), { online: false }) });
  const confirm = article.querySelector(".tudo-confirm");
  assert.equal(confirm.disabled, true);
  assert.match(confirm.textContent, /tudo\.ready\.btn\.offline/);
  assert.match(article.querySelector(".tudo-slot").textContent, /tudo\.ready\.line\.offline/);
  await view.unmount();
});

test("entrega da loja: 'Despachar · Zeca livre' (so o nome corta), sem corrida, ninguem livre e 'Sai com'", async () => {
  const own = (overrides) =>
    clocked("due", { kind: "delivery", flow: "houseDelivery", source: "house", deliveryId: "d1", ...overrides });
  let mounted = await mountClocked(own());
  assert.equal(mounted.article.querySelector(".tudo-slot-name").textContent, "Zeca");
  assert.match(mounted.article.querySelector(".tudo-slot").textContent, /tudo\.ready\.line\.dispatchFree:Zeca/);
  await mounted.view.unmount();
  mounted = await mountClocked(own({ deliveryId: null }));
  const noRun = mounted.article.querySelector(".tudo-slot-in");
  assert.equal(noRun.getAttribute("data-tone"), "warn");
  assert.match(noRun.textContent, /tudo\.ready\.line\.noRun/);
  assert.ok(mounted.article.querySelector(".tudo-confirm") !== null, "sem corrida o Confirmar continua");
  await mounted.view.unmount();
  mounted = await mountClocked(own(), { ctx: readyCtx(readyView(), { freeCouriers: [] }) });
  assert.match(mounted.article.querySelector(".tudo-slot").textContent, /tudo\.ready\.line\.dispatchNoneFree/);
  await mounted.view.unmount();
  mounted = await mountClocked(own({ courierId: "c1" }));
  assert.match(mounted.article.querySelector(".tudo-slot").textContent, /tudo\.ready\.line\.assigned:Zeca/);
  await mounted.view.unmount();
  // Acrescimo e agendado sem tempo de preparo: as linhas extras.
  mounted = await mountClocked(
    clocked("fire", { clock: { ...TIMES.fire, nearMs: 5 * MIN, addedAt: NOW - 5 * MIN, noPrep: true } }),
  );
  assert.match(mounted.text(), /tudo\.ready\.line\.added/);
  assert.match(mounted.text(), /tudo\.ready\.line\.noPrep/);
  await mounted.view.unmount();
});

test("leftEarly: o entregador ja levou com a cozinha aberta: o cartao diz e pede o Confirmar", async () => {
  const left = clocked("due", { source: "ifood", flow: "ifoodCourier", leftEarly: true });
  const inGroup = await mountClocked(left);
  assert.match(inGroup.article.querySelector(".tudo-slot").textContent, /tudo\.ready\.line\.leftEarly/);
  assert.ok(inGroup.article.querySelector(".tudo-confirm") !== null);
  await inGroup.view.unmount();
  const outside = await mountClocked({ ...left, inGroup: false, due: "fire", clock: { ...left.clock, ...TIMES.fire } });
  assert.match(outside.text(), /tudo\.ready\.line\.leftEarly/);
  await outside.view.unmount();
});

test("Prontos: 'Avisando o iFood...' sem botao; a 99Food com o texto dela; a falha volta o botao em alerta", async () => {
  const readyCard = (overrides) =>
    card({
      stage: "ready",
      next: "notifyIfood",
      deadlineAt: null,
      cancel: { kind: "partnerCancel", partner: "IFOOD" },
      at: NOW - MIN,
      ...overrides,
    });
  let mounted = await mount(TudoCardView, props({ card: readyCard({ notifyUntil: NOW + 30_000 }) }).props);
  const waiting = mounted.element.querySelector('.tudo-btn[data-variant="wait"]');
  assert.ok(waiting !== null, "sem o 'Avisando...'");
  assert.equal(waiting.getAttribute("role"), "status");
  assert.match(waiting.textContent, /tudo\.ready\.partner\.notifying\.IFOOD/);
  assert.ok(mounted.element.querySelector(".tudo-card-actions button") === null, "o Avisar apareceu durante o aviso");
  await mounted.unmount();
  mounted = await mount(TudoCardView, props({ card: readyCard({ notifyFailed: true }) }).props);
  assert.equal(mounted.element.querySelector("article").getAttribute("data-tone"), "warn");
  assert.ok(buttons(mounted.element).includes("tudo.ready.partner.notify.IFOOD"));
  await mounted.unmount();
  // A 99Food: "Avisar a 99Food", "Entregador da 99Food vem buscar", "Cancelado pela 99Food".
  const ninety = { source: "ninetynine", cancel: { kind: "partnerCancel", partner: "NINETYNINE_FOOD" } };
  mounted = await mount(TudoCardView, props({ card: readyCard(ninety) }).props);
  assert.ok(buttons(mounted.element).includes("tudo.ready.partner.notify.NINETYNINE_FOOD"));
  await mounted.unmount();
  mounted = await mount(TudoCardView, props({ card: readyCard({ ...ninety, next: "awaitIfoodCourier" }) }).props);
  assert.match(mounted.element.textContent, /tudo\.ready\.partner\.courierComing\.NINETYNINE_FOOD/);
  await mounted.unmount();
  mounted = await mount(
    TudoCardView,
    props({ card: readyCard({ ...ninety, stage: "prep", next: null, cancelledByPartner: true }) }).props,
  );
  assert.match(mounted.element.textContent, /tudo\.ready\.partner\.cancelledBy\.NINETYNINE_FOOD/);
  assert.doesNotMatch(mounted.element.textContent, /IFOOD|cancelledByPartner/);
  await mounted.unmount();
});

test("Prontos no cartao estreito: o retorno do canal marca o cartao para ocupar a linha do endereco", async () => {
  const done = card({ stage: "ready", next: "dispatch", deadlineAt: null, at: NOW - MIN, cancel: { kind: "void" } });
  const mounted = await mount(
    TudoCardView,
    props({ card: done, feedback: { tone: "ok", text: "Pronto. Escolha o motoboy em Despachar.", at: NOW } }).props,
  );
  const article = mounted.element.querySelector("article");
  assert.equal(article.getAttribute("data-fb-ok"), "");
  assert.ok(article.querySelector(".tudo-card-line[data-where]") !== null, "sem a linha do endereco marcada");
  await mounted.unmount();
  const css = readFileSync(new URL("../features/tudo/tudo.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const narrow = css.slice(css.indexOf("@container lista (max-width: 287.98px)"));
  assert.match(narrow, /\.tudo-card\[data-fb-ok\] \.tudo-card-line\[data-where\] \{\s*display: none;/);
});

/* ------------------- Preparando: grupo, divisor, "+ N" ------------------- */

const groupCard = (key, extra = {}) => clocked("due", { key, orderId: key, name: key, ...extra });
const fireCard = (key) => clocked("fire", { key, orderId: key, name: key });

async function mountHead(overrides = {}) {
  const confirmed = [];
  const undone = [];
  const head = await mount(ready.ReadyGroupHead, {
    cards: [groupCard("g1"), groupCard("g2"), fireCard("f1")],
    hidden: new Set(),
    can: { kitchen: true, bar: true },
    ready: readyCtx(),
    picking: false,
    onConfirmAll: (cards) => confirmed.push(cards.map((entry) => entry.key)),
    onUndoAll: () => undone.push(true),
    ...overrides,
  });
  return { head, confirmed, undone };
}

test("'Confirmar os N' so com 2 ou mais A VISTA que esta pessoa confirma", async () => {
  let { head, confirmed } = await mountHead();
  assert.match(head.element.textContent, /tudo\.ready\.group\.due/);
  const all = [...head.element.querySelectorAll("button")].find((button) =>
    button.textContent.includes("tudo.ready.group.confirmAll:2"),
  );
  assert.ok(all, "sem o 'Confirmar os 2'");
  await click(all);
  assert.deepEqual(confirmed, [["g1", "g2"]]);
  await head.unmount();
  // Um deles escondido no "+ N": sobra 1 a vista, sem botao.
  ({ head } = await mountHead({ hidden: new Set(["g2"]) }));
  assert.ok(!buttons(head.element).some((label) => label.includes("confirmAll")), "o lote contou o escondido");
  await head.unmount();
  // Sem a permissao do bar num deles: sobra 1.
  const bar = { tickets: [{ id: "kb", status: "IN_PREPARATION", kitchenStation: { id: "b", name: "Bar", type: "BAR" } }] };
  ({ head } = await mountHead({ cards: [groupCard("g1"), groupCard("g2", bar)], can: { kitchen: true, bar: false } }));
  assert.ok(!buttons(head.element).some((label) => label.includes("confirmAll")), "o lote contou quem nao pode");
  await head.unmount();
  // No Selecionar, nao.
  ({ head } = await mountHead({ picking: true }));
  assert.ok(!buttons(head.element).some((label) => label.includes("confirmAll")));
  await head.unmount();
  // Com tela na cozinha: "Passou do prazo".
  ({ head } = await mountHead({ ready: readyCtx(readyView(), { mode: "kitchen" }) }));
  assert.match(head.element.textContent, /tudo\.ready\.group\.overdue/);
  await head.unmount();
  // Sem ninguem no grupo e sem lote: nada.
  ({ head } = await mountHead({ cards: [fireCard("f1")] }));
  assert.ok(head.element.querySelector(".tudo-grp") === null);
  await head.unmount();
});

test("o lote: 'Confirmando N...' com [Desfazer todos]; no fim, o resultado no proprio cabecalho", async () => {
  const waits = new Map([
    ["g1", waitOf({ batch: true })],
    ["g2", waitOf({ batch: true })],
  ]);
  const pending = {
    keys: ["g1", "g2"],
    state: "pending",
    ok: 0,
    fail: 0,
    undone: 0,
    text: null,
    tone: "ok",
    armAt: Date.now() - 1,
  };
  let { head, undone } = await mountHead({ ready: readyCtx(readyView({ waits, batch: pending })) });
  assert.match(head.element.querySelector('[role="status"]').textContent, /tudo\.ready\.group\.confirming:2/);
  const undoAll = [...head.element.querySelectorAll("button")].find((button) =>
    button.textContent.includes("tudo.ready.group.undoAll"),
  );
  assert.ok(undoAll, "sem o Desfazer todos");
  await click(undoAll);
  assert.deepEqual(undone, [true]);
  await head.unmount();
  const done = { ...pending, state: "done", ok: 2, fail: 1, text: "2 confirmados, 1 nao foi", tone: "warn" };
  ({ head } = await mountHead({ ready: readyCtx(readyView({ batch: done })) }));
  const status = head.element.querySelector('[role="status"]');
  assert.equal(status.getAttribute("data-tone"), "warn");
  assert.match(status.textContent, /2 confirmados, 1 nao foi/);
  await head.unmount();
});

test("a coluna: o cabecalho fora da medicao, o divisor 'no fogo' entre o grupo e o resto, e o '+ N' ambar", async () => {
  const cards = [groupCard("g1"), groupCard("g2"), fireCard("f1")];
  const seen = [];
  const column = await mount(TudoColumn, {
    id: "prep",
    title: "Preparando",
    hint: "",
    empty: "",
    cards,
    revision: "r",
    partial: null,
    onShowAll() {},
    renderCard: (entry) => React.createElement("article", { key: entry.key, "data-tudo-card": "", "data-key": entry.key }),
    lead: (hidden) => {
      seen.push(hidden.size);
      return React.createElement("div", { className: "tudo-grp" }, "cabecalho");
    },
    dividerAt: 2,
  });
  const list = column.element.querySelector(".tudo-list");
  const children = [...list.children].map((child) => child.getAttribute("data-key") ?? child.className);
  assert.deepEqual(children, ["tudo-grp", "g1", "g2", "tudo-divider", "f1"]);
  assert.match(list.querySelector(".tudo-divider").textContent, /tudo\.ready\.group\.divider/);
  assert.deepEqual(seen.slice(-1), [0]);
  await column.unmount();
  // O "+ N" de Preparando: ambar com o grupo escondido.
  const more = await mount(ready.ReadyMore, { cards, hidden: new Set(["g2", "f1"]), onShowAll() {} });
  const button = more.element.querySelector(".tudo-more");
  assert.equal(button.getAttribute("data-tone"), "warn");
  assert.match(button.textContent, /tudo\.ready\.more\.dueFire:1/);
  await more.unmount();
  const plain = await mount(ready.ReadyMore, { cards, hidden: new Set(["f1"]), onShowAll() {} });
  assert.equal(plain.element.querySelector(".tudo-more").getAttribute("data-tone"), null);
  assert.match(plain.element.textContent, /tudo\.columns\.more:1/);
  await plain.unmount();
});

test("a barra do polegar: o primeiro que esta pessoa confirma, armado em 300 ms; sem permissao, so a frase", async () => {
  const confirmed = [];
  const handlers = { confirm: (entry, via) => confirmed.push([entry.key, via]), undo() {} };
  const cards = [groupCard("g1"), fireCard("f1")];
  const thumb = await mount(ready.TudoThumb, {
    cards,
    now: NOW,
    can: { kitchen: true, bar: true },
    ready: readyCtx(),
    handlers,
    onShowPrep() {},
  });
  assert.match(thumb.element.querySelector(".tudo-thumb-n").textContent, /1/);
  assert.match(thumb.element.textContent, /g1/);
  const confirm = thumb.element.querySelector(".tudo-confirm");
  await click(confirm);
  assert.deepEqual(confirmed, [], "o Confirmar recem trocado aceitou toque antes de 300 ms");
  await new Promise((done) => setTimeout(done, 320));
  await click(confirm);
  assert.deepEqual(confirmed, [["g1", "thumb"]]);
  await thumb.unmount();
  const denied = await mount(ready.TudoThumb, {
    cards,
    now: NOW,
    can: { kitchen: false, bar: false },
    ready: readyCtx(),
    handlers,
    onShowPrep() {},
  });
  assert.match(denied.element.textContent, /tudo\.ready\.thumb\.noPerm:1/);
  assert.ok(denied.element.querySelector(".tudo-confirm") === null);
  await denied.unmount();
});

test("o Despachar: 'Falta confirmar o pronto (N)' so informa, sem botao de confirmar", async () => {
  const shown = [];
  const own = clocked("due", {
    key: "w1",
    orderId: "w1",
    name: "Cliente A",
    kind: "delivery",
    flow: "houseDelivery",
    deliveryId: "d1",
  });
  const section = await mount(ready.ReadyAwaitSection, { cards: [own], onShow: (entry) => shown.push(entry.key) });
  assert.match(section.element.querySelector("h3").textContent, /tudoReady\.dispatch\.waiting:1/);
  assert.ok(section.element.querySelector(".tudo-confirm") === null, "o Despachar ganhou Confirmar");
  await click(section.element.querySelector(".tudo-await-row"));
  assert.deepEqual(shown, ["w1"]);
  await section.unmount();
  const nothing = await mount(ready.ReadyAwaitNothing, { count: 2, fallback: "nada" });
  assert.match(nothing.element.textContent, /tudoReady\.dispatch\.nothing:2/);
  await nothing.unmount();
});

/* ------------------------------ A folha ------------------------------ */

const readySheetStubs = {
  ...stubs,
  "./tudo-model": { ...stubs["./tudo-model"], ticketLane: () => "kitchen" },
  "../../ui/dialog-lifecycle": { useDialogLifecycle() {} },
  "../../ui/press-origin": { applyPressOrigin() {} },
  "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
};

test("a folha do grupo: '1 de 3', o fato Tempo, 'Ao confirmar:' e Confirmar/+5 com a mesma espera", async () => {
  const { TudoDetailSheet } = loadComponent("features/tudo/TudoSheet.tsx", readySheetStubs);
  const { calls, handlers } = readyRecorder();
  const moved = [];
  const base = {
    courierName: null,
    abilities: {
      accept: false,
      reject: false,
      dispatch: false,
      handOff: false,
      cancel: false,
      kitchenReady: true,
      barReady: true,
      confirm: true,
      confirmWhy: null,
    },
    actions: { busy: new Set(), feedback: new Map(), markTicketReady() {} },
    onClose() {},
    onAccept() {},
    onReject() {},
    onDispatch() {},
    onHandOff() {},
    onCancel() {},
    onOpenOrders() {},
    onOpenTable: null,
    ready: readyCtx(),
    readyHandlers: handlers,
    now: NOW,
  };
  let sheet = await mount(TudoDetailSheet, {
    ...base,
    card: clocked("due"),
    seq: { index: 0, total: 3, onPrev: null, onNext: () => moved.push("next") },
  });
  const body = () => document.body.textContent;
  assert.match(body(), /tudoReady\.sheet\.seqDue/);
  assert.match(body(), /tudoReady\.sheet\.timeFact/);
  assert.match(body(), /tudoReady\.after\.linkTakeaway/);
  const prev = document.querySelector('[aria-label="tudoReady.sheet.prev"]');
  assert.equal(prev.disabled, true);
  await click(document.querySelector('[aria-label="tudoReady.sheet.next"]'));
  assert.deepEqual(moved, ["next"]);
  // Uma comanda so: o rodape ja confirma o pedido inteiro, o "Marcar pronto" da praca some.
  assert.ok(!buttons(document.body).includes("tudo.sheet.detail.ready"), "o pronto da praca repetiu o do pedido");
  await click(document.querySelector(".tudo-sheet-foot .tudo-confirm"));
  await click(document.querySelector(".tudo-sheet-foot .tudo-snooze"));
  assert.deepEqual(calls, [
    ["confirm", "order:o1", "sheet"],
    ["snooze", "order:o1", "sheet"],
  ]);
  // "1 de 3 -> 2 de 3": o novo Confirmar so aceita toque depois de 300 ms.
  const next = clocked("due", { key: "order:o2", orderId: "o2", name: "Cliente B" });
  await sheet.render({ ...base, card: next, seq: { index: 1, total: 3, onPrev: () => {}, onNext: () => {} } });
  await click(document.querySelector(".tudo-sheet-foot .tudo-confirm"));
  assert.equal(calls.length, 2, "o Confirmar do proximo aceitou o toque antes de 300 ms");
  await new Promise((done) => setTimeout(done, 320));
  await click(document.querySelector(".tudo-sheet-foot .tudo-confirm"));
  assert.deepEqual(calls.slice(-1), [["confirm", "order:o2", "sheet"]]);
  await sheet.unmount();
  // No fogo: "Marcar tudo pronto", sem +5, e o Desfazer nasce a direita na espera.
  const fire = clocked("fire");
  sheet = await mount(TudoDetailSheet, { ...base, card: fire });
  const markAll = document.querySelector(".tudo-sheet-foot .tudo-confirm");
  assert.equal(markAll.getAttribute("aria-label"), "tudoReady.sheet.markAllAria:Ana Souza");
  assert.equal(markAll.getAttribute("data-grow"), null, "o Marcar tudo pronto cresceu por cima do Desfazer");
  assert.ok(document.querySelector(".tudo-sheet-foot .tudo-snooze") === null);
  await click(markAll);
  assert.deepEqual(calls.slice(-1), [["markAll", "order:o1"]]);
  await sheet.unmount();
  const waits = new Map([["order:o1", waitOf()]]);
  sheet = await mount(TudoDetailSheet, { ...base, card: fire, ready: readyCtx(readyView({ waits })) });
  assert.ok(document.querySelector(".tudo-sheet-foot .tudo-ready-undo") !== null, "sem o Desfazer na folha");
  assert.match(document.querySelector(".tudo-after").textContent, /tudo\.ready\.wait\.linkTakeaway/);
  await sheet.unmount();
  // Depois do pronto: quem confirmou e como.
  const done = card({
    stage: "ready",
    next: "handOff",
    deadlineAt: null,
    cancel: { kind: "void" },
    readyAt: NOW - MIN,
    readyHow: "TIME_CONFIRMED",
    readyByName: "Ana",
  });
  sheet = await mount(TudoDetailSheet, { ...base, card: done });
  assert.match(body(), /tudoReady\.sheet\.byTime:Ana/);
  await sheet.unmount();
  // Sem permissao: a frase, sem botao.
  sheet = await mount(TudoDetailSheet, {
    ...base,
    card: clocked("due"),
    abilities: { ...base.abilities, confirm: false, confirmWhy: "bar" },
  });
  assert.match(document.querySelector(".tudo-after").textContent, /tudo\.ready\.line\.noPermBar/);
  assert.ok(document.querySelector(".tudo-sheet-foot .tudo-confirm") === null);
  await sheet.unmount();
});

test("cancelar a 99Food: a folha carrega os motivos DA 99FOOD e manda o codigo escolhido", async () => {
  const fetched = [];
  const queries = [];
  const reasons = [
    { code: "N1", description: "Cliente desistiu" },
    { code: "N2", description: "Sem entregador disponivel" },
  ];
  const cancelStubs = {
    ...readySheetStubs,
    "@tanstack/react-query": {
      useQuery: (options) => {
        queries.push(options);
        if (options.enabled) void options.queryFn();
        return { data: reasons, isLoading: false, isError: false, refetch() {} };
      },
    },
    "../../lib/api": {
      api: {
        fetchChannelCancellationReasons: (token, orderId) => {
          fetched.push([token, orderId]);
          return Promise.resolve(reasons);
        },
      },
    },
  };
  const { TudoCancelSheet } = loadComponent("features/tudo/TudoCancelSheet.tsx", cancelStubs);
  const sent = [];
  const finished = [];
  const target = card({
    key: "order:o99",
    orderId: "o99",
    stage: "prep",
    next: null,
    source: "ninetynine",
    deadlineAt: null,
    cancel: { kind: "partnerCancel", partner: "NINETYNINE_FOOD" },
    order: { origin: "NINETYNINE_FOOD" },
  });
  const sheet = await mount(TudoCancelSheet, {
    token: "tok",
    cards: [target],
    actions: {
      busy: new Set(),
      feedback: new Map(),
      cancel: async (cards, reason, code) => {
        sent.push([cards.map((entry) => entry.key), reason, code]);
        return { ok: 1, failures: [] };
      },
    },
    onDone: (text) => finished.push(text),
    onResult() {},
    onOpenTable: null,
    onOpenBilling() {},
    onRemoveFromCourier: null,
    onClose() {},
  });
  assert.ok(fetched.length > 0, "a folha nao pediu os motivos");
  assert.ok(fetched.every((entry) => entry[0] === "tok" && entry[1] === "o99"), "pediu os motivos de outro pedido");
  assert.ok(queries.every((query) => query.queryKey.includes("o99")));
  assert.match(document.body.textContent, /tudoReady\.cancel\.reasons\.NINETYNINE_FOOD/);
  assert.match(document.body.textContent, /tudoReady\.cancel\.what\.partnerCancel\.NINETYNINE_FOOD/);
  assert.doesNotMatch(document.body.textContent, /ifood/i, "a folha da 99Food falou do iFood");
  const go = () => document.querySelector('.tudo-sheet-foot [data-variant="danger"]');
  assert.equal(go().disabled, true, "cancelou sem o motivo da 99Food");
  const second = [...document.querySelectorAll('input[type="radio"]')][1];
  await click(second);
  assert.equal(go().disabled, false);
  await click(go());
  assert.deepEqual(sent, [[["order:o99"], "Sem entregador disponivel", "N2"]]);
  assert.deepEqual(finished, ["tudo.sheet.cancel.done"]);
  await sheet.unmount();
});

/* ------------------------------ Estatico ------------------------------ */

test("estatico: o CSS do pronto (todas as classes, sem 'tudo-undo', container, guarda de movimento)", () => {
  const css = readFileSync(new URL("../features/tudo/tudo.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const name of [
    "tudo-confirm",
    "tudo-ready-undo",
    "tudo-snooze",
    "tudo-unsnooze",
    "tudo-fuse",
    "tudo-seal",
    "tudo-halo",
    "tudo-tl",
    "tudo-tl-notch",
    "tudo-slot-in",
    "tudo-slot-keep",
    "tudo-grp",
    "tudo-grp-undo",
    "tudo-divider",
    "tudo-after",
    "tudo-seq",
    "tudo-tab-dot",
    "tudo-thumb",
    "tudo-thumb-n",
    "tudo-await-row",
  ]) {
    assert.match(css, new RegExp(`\\.${name}[\\s,{:\\[.]`), `sem regra para .${name}`);
  }
  // O cartao estreito por consulta de largura na lista.
  assert.match(css, /\.tudo-list \{[^}]*container: lista \/ inline-size;/);
  // A entrada do cartao so com deslocamento (nada nasce transparente).
  const from = css.indexOf("@keyframes tudo-card-in");
  const cardIn = css.slice(from, css.indexOf("\n}\n", from));
  assert.ok(from >= 0 && cardIn.length > 0, "sem a entrada do cartao");
  assert.doesNotMatch(cardIn, /opacity/);
  // Todo @keyframes novo e desligado na guarda de movimento reduzido.
  const guard = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const selector of [
    ".tudo-roll[data-roll]",
    ".tudo-seal-roll[data-roll] .tudo-halo",
    ".tudo-roll[data-roll] .tudo-confirm-check",
    ".tudo-card-actions[data-rise]",
    ".tudo-ready-undo[data-in]",
    ".tudo-unsnooze[data-in]",
    ".tudo-grp[data-in]",
    ".tudo-tl-notch[data-pulse]",
  ]) {
    assert.ok(guard.includes(selector), `a guarda de movimento nao desliga ${selector}`);
  }
  assert.match(guard, /\.tudo-fuse \{\s*display: none;/);
  // A barra do polegar so no celular.
  assert.match(css, /\.tudo-thumb \{[^}]*display: none;/);
  const phone = css.slice(css.lastIndexOf("@media (max-width: 900px)"));
  assert.match(phone, /\.tudo-thumb\[data-on\] \{\s*display: grid;/);
  // O Desfazer da espera nunca usa a classe do Desfazer do topo.
  for (const file of ["TudoBoard.tsx", "TudoReady.tsx", "TudoSheet.tsx"]) {
    const source = readFileSync(new URL(`../features/tudo/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /["\s]tudo-undo["\s]/, `${file} usa tudo-undo`);
  }
});

test("estatico: o cartao e as pecas do pronto so importam do modelo o que o stub deste teste cobre", () => {
  const allowed = new Set(["minutesSince", "minutesUntil", ...MODEL_FOR_CARD]);
  for (const file of ["TudoBoard.tsx", "TudoReady.tsx", "tudo-ready-view.ts"]) {
    const source = readFileSync(new URL(`../features/tudo/${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const block = source.match(/import \{([^}]*)\} from "\.\/tudo-model";/);
    assert.ok(block, `${file} sem import do modelo`);
    const names = block[1]
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name && !name.startsWith("type "));
    for (const name of names) assert.ok(allowed.has(name), `${file} importa ${name} do modelo, fora do stub`);
    // Nada de rede no desenho: o unico que chama o confirmar e o gancho.
    assert.doesNotMatch(source, /tudoReadyApi|apiFetch|\bfetch\(/, `${file} chama a rede`);
  }
});
