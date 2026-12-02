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

/* ============== E2: a Tela de Tudo inteira montada (pronto pelo tempo) ============== */

/*
 * A TELA INTEIRA (`TudoScreen`) com a API falsa (15/11/2026): as consultas
 * respondem do `palco` abaixo, o gancho do gesto (`useTudoReady`) e falso e
 * grava cada toque, e o modelo e o de verdade -- o quadro, o grupo, o divisor,
 * o "Pronto" segurado no lugar e o Despachar saem das regras reais. Nada aqui
 * chama a rede. Nos do DOM so com `assert.ok(a === b)`.
 */
const palco = {
  orders: [],
  pages: new Map(),
  clock: null,
  clockError: false,
  overview: { couriers: [], deliveries: [], runs: [] },
  hook: null,
  calls: [],
  readyInputs: [],
  queries: [],
  samples: [],
};

/** O texto da tela: a chave e os valores simples, na ordem ("tudo.ready.group.confirmAll:2"). */
const screenT = (key, values) => {
  const shown =
    values && typeof values === "object"
      ? Object.values(values).filter((value) => value !== undefined && value !== null && typeof value !== "object")
      : [];
  return shown.length > 0 ? `${key}:${shown.join("/")}` : key;
};

const SCREEN_AUTH = { token: "tok", user: { id: "u1", tenantId: "t1", branchId: "b1" } };
const SCREEN_HELD = { count: 0, discarded: null, undo() {} };
const PALCO_EMPTY_LIST = [];
const PALCO_EMPTY_AWAITING = { items: [] };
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

/** As paginas por status, como `api.orders` devolve (a mesma identidade a cada render). */
function palcoOrders(list) {
  palco.orders = list;
  palco.pages = new Map(
    ["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY"].map((status) => {
      const data = list.filter((order) => order.status === status);
      return [status, { data, total: data.length, page: 1, limit: 60, serverNow: new Date(NOW).toISOString() }];
    }),
  );
}

/** A `useQuery` falsa: responde do palco pela chave e guarda as opcoes de cada consulta. */
function palcoQuery(options) {
  palco.queries.push(options);
  const key = options.queryKey;
  const answer = (data) => ({
    data,
    isError: false,
    dataUpdatedAt: data === undefined ? 0 : NOW,
    refetch: async () => undefined,
  });
  if (key[0] === "orders" && key[1] === "tudo") return answer(palco.pages.get(key[2]));
  if (key[0] === "ready-clock") {
    // Com erro, a resposta velha continua em `data` (como no TanStack): a tela nao a usa.
    return palco.clockError
      ? { data: palco.clock ?? undefined, isError: true, dataUpdatedAt: NOW, refetch: async () => undefined }
      : answer(palco.clock ?? undefined);
  }
  if (key[0] === "channel-orders") return answer(PALCO_EMPTY_AWAITING);
  if (key[0] === "storefront-inbox" || key[0] === "tables") return answer(PALCO_EMPTY_LIST);
  if (key[0] === "delivery") return answer(palco.overview);
  if (key[0] === "cash-register-current") return answer(null);
  return answer(undefined);
}

/** GET /kitchen/ready-clock. */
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

/** O gancho do gesto, falso: o desenho le os mapas e cada gesto vira uma linha em `palco.calls`. */
function fakeReady({ waits = new Map(), flash = new Map(), batch = null } = {}) {
  return {
    revision: 0,
    waits,
    flash,
    unsnoozeOffers: new Map(),
    snoozing: new Set(),
    batch,
    hints: {},
    progress: (key) => (waits.has(key) ? { secondsLeft: 4, fraction: 0.8 } : null),
    positionArmed: () => true,
    confirm: (target, via) => {
      palco.calls.push(["confirm", target.key, via]);
      return true;
    },
    confirmMany: (targets, via) => {
      palco.calls.push(["confirmMany", targets.map((entry) => entry.key), via]);
      return targets.length;
    },
    undo: (key) => {
      palco.calls.push(["undo", key]);
      return true;
    },
    undoAll: () => {
      palco.calls.push(["undoAll"]);
      return 0;
    },
    snooze: async (target, via) => {
      palco.calls.push(["snooze", target.key, via]);
      return true;
    },
    unsnooze: async (target) => {
      palco.calls.push(["unsnooze", target.key]);
      return true;
    },
    armPosition() {},
    releaseTop() {},
  };
}

const SCREEN_START = NOW - 30 * MIN;

/**
 * Um pedido da loja online (retirada, de fabrica) com uma comanda da cozinha que
 * deve estar pronta `dueIn` min a partir de agora e o prazo 20 min depois. Com
 * `readyAgo` (ms), a comanda ficou pronta ha tanto; com `timed: false`, sem prazo.
 */
function pedido(
  id,
  {
    dueIn = -2,
    status = "IN_PREPARATION",
    channel = "TAKEAWAY",
    origin = "PUBLIC_LINK",
    readyAgo = null,
    delivery = null,
    timed = true,
  } = {},
) {
  const iso = (at) => new Date(at).toISOString();
  const done = readyAgo !== null;
  return {
    id,
    code: id,
    status,
    channel,
    origin,
    customerName: `Cliente ${id.toUpperCase()}`,
    customerPhone: null,
    sentAt: iso(SCREEN_START),
    createdAt: iso(SCREEN_START),
    updatedAt: iso(SCREEN_START),
    totalCents: 3000,
    items: [{ id: `i-${id}`, quantity: 1, status: done ? "READY" : "IN_PREPARATION" }],
    bill: { id: `b-${id}`, totalCents: 3000, paidCents: 0, status: "OPEN" },
    kitchenTickets: [
      {
        id: `k-${id}`,
        status: done ? "READY" : "IN_PREPARATION",
        createdAt: iso(SCREEN_START),
        readyDueAt: timed ? iso(NOW + dueIn * MIN) : null,
        readyDeadlineAt: timed ? iso(NOW + (dueIn + 20) * MIN) : null,
        readyAt: done ? iso(NOW - readyAgo) : null,
        readyHow: done ? "TIME_CONFIRMED" : null,
        kitchenStation: { id: "s-k", name: "Cozinha", type: "KITCHEN" },
      },
    ],
    delivery,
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
  "../../lib/remote-data-state": { deriveRemoteDataState: () => "ready", oldestRemoteUpdate: () => 0 },
  "../../lib/section-access": { sectionAllowsAction: () => true, sectionAllowsQuery: () => true },
  "../../auth/use-auth": { useAuth: () => SCREEN_AUTH },
  "../../realtime/use-realtime": { useRealtimeConnection: () => ({ connected: true }) },
  "../../components/remote-data/RemoteDataBoundary": { RemoteDataBoundary: ({ children }) => children },
  "../../components/remote-data/use-online-status": { useOnlineStatus: () => true },
  "./use-tudo-data": {
    TUDO_ORDERS_LIMIT: 60,
    ordersWindowStart: () => "2026-11-06T21:00:00.000Z",
    useTudoClock: () => ({ now: NOW, resumeEpoch: 0, tick() {} }),
    useServerOffset: (samples) => {
      palco.samples = samples;
      return 0;
    },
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
    useOverflowCount: () => 0,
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
  overview = null,
  hook = null,
  focusOrderId = null,
} = {}) {
  ScreenModule ??= loadComponent("features/tudo/TudoScreen.tsx", screenStubs);
  // O ocioso do navegador (o jsdom nao tem): a pre-carga dos textos e do Novo pedido.
  if (typeof window.requestIdleCallback !== "function") {
    window.requestIdleCallback = (callback) => window.setTimeout(callback, 1);
    window.cancelIdleCallback = (handle) => window.clearTimeout(handle);
  }
  palcoOrders(orders);
  palco.clock = authority ? clockOf(authority, lateAfterMinutes) : null;
  palco.clockError = clockError;
  palco.overview = overview ?? { couriers: [], deliveries: [], runs: [] };
  palco.hook = hook ?? fakeReady();
  palco.calls = [];
  palco.readyInputs = [];
  palco.queries = [];
  palco.samples = [];
  const props = {
    accessContext: {},
    onOpenTable() {},
    onGoTo() {},
    onOpenBill() {},
    focusOrderId,
  };
  const view = await mount(ScreenModule.TudoScreen, props);
  return {
    view,
    root: view.element,
    rerender: async (patch = {}) => {
      Object.assign(props, patch);
      await view.render({ ...props });
    },
  };
}

const columnOf = (root, id) => root.querySelector(`.tudo-col[data-col="${id}"]`);
const cardIn = (scope, id) => scope?.querySelector(`[data-tudo-flip="order:${id}"]`) ?? null;
/** A lista da coluna: os cartoes pela chave; o cabecalho do grupo e o divisor pela classe. */
const listOrder = (column) =>
  [...column.querySelector(".tudo-list").children].map((child) => child.getAttribute("data-tudo-flip") ?? child.className);
const tabOf = (root, label) =>
  [...root.querySelectorAll(".tudo-tab")].find((button) => button.textContent.startsWith(label)) ?? null;
const sheetTitle = () => document.querySelector(".tudo-sheet h2")?.textContent ?? null;

test("E2 tela: o grupo no topo de Preparando, 'Confirmar os 2' pelo gancho, o divisor e o ponto na aba", async () => {
  const screen = await mountScreen({
    orders: [pedido("c", { dueIn: 15 }), pedido("b", { dueIn: -1 }), pedido("a", { dueIn: -3 })],
  });
  const prep = columnOf(screen.root, "prep");
  assert.deepEqual(listOrder(prep), ["tudo-grp", "order:a", "order:b", "tudo-divider", "order:c"]);
  assert.match(prep.querySelector(".tudo-grp").textContent, /tudo\.ready\.group\.due/);
  const all = [...prep.querySelectorAll(".tudo-grp button")].find((button) =>
    button.textContent.includes("tudo.ready.group.confirmAll:2"),
  );
  assert.ok(all, "sem o 'Confirmar os 2'");
  await click(all);
  assert.deepEqual(palco.calls, [["confirmMany", ["order:a", "order:b"], "batch"]]);
  // O primeiro do grupo e o terracota; o fogo nao tem Confirmar.
  assert.equal(cardIn(prep, "a").querySelector(".tudo-confirm").getAttribute("data-variant"), "primary");
  assert.ok(cardIn(prep, "c").querySelector(".tudo-confirm") === null, "o fogo ganhou Confirmar");
  // A aba Preparando: o ponto ambar e o rotulo com quantos devem estar prontos.
  const tab = tabOf(screen.root, "tudo.columns.prep");
  assert.ok(tab.querySelector(".tudo-tab-dot") !== null, "sem o ponto ambar na aba");
  assert.equal(tab.getAttribute("aria-label"), "tudo.ready.tab.dueAria:tudo.columns.prep/3/2");
  // O gancho recebeu os cartoes (as consultas ja responderam), o modo e o escopo.
  const input = palco.readyInputs.at(-1);
  assert.equal(input.mode, "clock");
  assert.ok(input.cards instanceof Map && input.cards.has("order:a"), "o gancho ficou sem os cartoes");
  assert.deepEqual(input.scope, { tenantId: "t1", branchId: "b1", userId: "u1" });
  // A consulta do modo: a chave do KDS e 5 min de validade.
  const clockQuery = palco.queries.find((options) => options.queryKey[0] === "ready-clock");
  assert.deepEqual(clockQuery.queryKey, ["ready-clock"]);
  assert.equal(clockQuery.staleTime, 300_000);
  await screen.view.unmount();
});

test("E2 tela: a espera de 5 s no cartao: Confirmar pelo gancho, 'Confirmando...' e o Desfazer a direita", async () => {
  const screen = await mountScreen({ orders: [pedido("a", { dueIn: -3 }), pedido("b", { dueIn: -1 })] });
  await click(cardIn(columnOf(screen.root, "prep"), "a").querySelector(".tudo-confirm"));
  assert.deepEqual(palco.calls, [["confirm", "order:a", "card"]]);
  // O gancho abriu a espera: o cartao diz o efeito no futuro e o Desfazer e outro botao.
  palco.hook = fakeReady({ waits: new Map([["order:a", waitOf({ orderId: "a" })]]) });
  await screen.rerender();
  const card = cardIn(columnOf(screen.root, "prep"), "a");
  const confirm = card.querySelector(".tudo-confirm");
  assert.match(confirm.textContent, /tudo\.ready\.btn\.confirming/);
  assert.equal(confirm.getAttribute("aria-disabled"), "true");
  const undo = card.querySelector(".tudo-ready-undo");
  assert.ok(undo !== null, "sem o Desfazer");
  assert.ok(undo !== confirm, "o Desfazer ficou no pixel do Confirmar");
  assert.ok(confirm.nextElementSibling === undo, "o Desfazer nao nasceu a direita");
  assert.match(card.querySelector(".tudo-slot").textContent, /tudo\.ready\.wait\.linkTakeaway/);
  await click(undo);
  assert.deepEqual(palco.calls.slice(-1), [["undo", "order:a"]]);
  // Na espera nada vai a Prontos: o servidor ainda nao gravou.
  assert.ok(cardIn(columnOf(screen.root, "ready"), "a") === null, "a espera levou o pedido a Prontos");
  await screen.view.unmount();
});

test("E2 tela: o 'Pronto' segura o cartao ja pronto no lugar dele em Preparando; depois ele vai a Prontos", async () => {
  const screen = await mountScreen({
    orders: [pedido("a", { dueIn: -3, status: "READY", readyAgo: 500 }), pedido("b", { dueIn: -1 })],
    hook: fakeReady({ flash: new Map([["order:a", "done"]]) }),
  });
  const held = cardIn(columnOf(screen.root, "prep"), "a");
  assert.ok(held !== null, "o confirmado saiu de Preparando antes do 'Pronto'");
  const done = held.querySelector(".tudo-confirm");
  assert.equal(done.getAttribute("data-variant"), "done");
  assert.match(done.textContent, /tudo\.ready\.btn\.done/);
  assert.ok(cardIn(columnOf(screen.root, "ready"), "a") === null, "o confirmado apareceu nos dois lugares");
  assert.deepEqual(listOrder(columnOf(screen.root, "prep")), ["tudo-grp", "order:a", "order:b"], "o 'Pronto' saiu do lugar");
  // O "Pronto" acabou: o cartao desliza para Prontos.
  palco.hook = fakeReady();
  await screen.rerender();
  assert.ok(cardIn(columnOf(screen.root, "prep"), "a") === null, "o pronto ficou em Preparando");
  assert.ok(cardIn(columnOf(screen.root, "ready"), "a") !== null, "o confirmado nao chegou a Prontos");
  await screen.view.unmount();
});

test("E2 tela: a folha do grupo '1 de 2' anda com o anterior e o proximo; depois do 'Pronto' passa ao proximo e no ultimo fecha", async () => {
  const screen = await mountScreen({ orders: [pedido("a", { dueIn: -3 }), pedido("b", { dueIn: -1 })] });
  const seq = () => document.querySelector(".tudo-sheet .tudo-seq")?.textContent ?? "";
  await click(cardIn(columnOf(screen.root, "prep"), "a").querySelector(".tudo-card-name"));
  assert.match(seq(), /tudoReady\.sheet\.seqDue:1\/2/);
  assert.equal(sheetTitle(), "tudo.sheet.detail.title:a");
  assert.equal(document.querySelector('.tudo-sheet [aria-label="tudoReady.sheet.prev"]').disabled, true);
  await click(document.querySelector('.tudo-sheet [aria-label="tudoReady.sheet.next"]'));
  assert.match(seq(), /tudoReady\.sheet\.seqDue:2\/2/);
  assert.equal(sheetTitle(), "tudo.sheet.detail.title:b");
  await click(document.querySelector('.tudo-sheet [aria-label="tudoReady.sheet.prev"]'));
  assert.equal(sheetTitle(), "tudo.sheet.detail.title:a");
  // Gravou o primeiro: a folha mostra o "Pronto" no lugar e segura a leitura.
  palcoOrders([pedido("a", { dueIn: -3, status: "READY", readyAgo: 500 }), pedido("b", { dueIn: -1 })]);
  palco.hook = fakeReady({ flash: new Map([["order:a", "done"]]) });
  await screen.rerender();
  assert.equal(sheetTitle(), "tudo.sheet.detail.title:a");
  assert.equal(document.querySelector(".tudo-sheet-foot .tudo-confirm").getAttribute("data-variant"), "done");
  // Acabou o "Pronto": a folha passa ao proximo do grupo ("2 de 2").
  palco.hook = fakeReady();
  await screen.rerender();
  assert.equal(sheetTitle(), "tudo.sheet.detail.title:b", "a folha nao passou ao proximo");
  assert.match(seq(), /tudoReady\.sheet\.seqDue:2\/2/);
  // O ultimo: depois do "Pronto", a folha fecha sozinha.
  palcoOrders([
    pedido("a", { dueIn: -3, status: "READY", readyAgo: 2_000 }),
    pedido("b", { dueIn: -1, status: "READY", readyAgo: 500 }),
  ]);
  palco.hook = fakeReady({ flash: new Map([["order:b", "done"]]) });
  await screen.rerender();
  assert.equal(sheetTitle(), "tudo.sheet.detail.title:b");
  palco.hook = fakeReady();
  await screen.rerender();
  assert.ok(document.querySelector(".tudo-sheet") === null, "a folha nao fechou depois do ultimo");
  await screen.view.unmount();
});

test("E2 tela: a barra do polegar so no modo 'clock' e fora da aba Preparando; confirma o primeiro pelo gancho", async () => {
  const screen = await mountScreen({ orders: [pedido("a", { dueIn: -3 }), pedido("c", { dueIn: 15 })] });
  const thumb = () => screen.root.querySelector(".tudo-thumb");
  assert.ok(thumb() !== null, "sem a barra do polegar na aba Novos");
  assert.match(thumb().textContent, /Cliente A/);
  // O Confirmar que acabou de aparecer so aceita toque depois de 300 ms.
  await new Promise((done) => setTimeout(done, 320));
  await click(thumb().querySelector(".tudo-confirm"));
  assert.deepEqual(palco.calls, [["confirm", "order:a", "thumb"]]);
  // Na aba Preparando ela some: o mesmo pedido ja tem o proprio Confirmar.
  const prepTab = tabOf(screen.root, "tudo.columns.prep");
  await click(prepTab);
  assert.equal(prepTab.getAttribute("aria-pressed"), "true");
  assert.ok(thumb() === null, "a barra do polegar ficou na aba Preparando");
  // De Prontos, o numero ambar leva a Preparando.
  await click(tabOf(screen.root, "tudo.columns.ready"));
  assert.ok(thumb() !== null);
  await click(thumb().querySelector(".tudo-thumb-n"));
  assert.equal(prepTab.getAttribute("aria-pressed"), "true", "o numero do polegar nao levou a Preparando");
  await screen.view.unmount();
});

test("E2 tela: o Despachar diz 'Falta confirmar o pronto (1)' sem botao; a linha leva ao cartao, com o contorno", async () => {
  const delivery = (id) => ({ id, status: "PENDING", courierId: null, addressLine: "Rua do Teste, 10" });
  const row = (id) => ({
    id,
    status: "PENDING",
    courierId: null,
    placedAt: new Date(NOW - 20 * MIN).toISOString(),
    customerName: "Cliente",
    neighborhood: "Centro",
    addressLine: "Rua do Teste, 10",
    totalCents: 3000,
    routeSeq: null,
    runId: null,
  });
  const screen = await mountScreen({
    orders: [
      pedido("d", { dueIn: -2, channel: "DELIVERY", origin: "INTERNAL", delivery: delivery("dl-d") }),
      pedido("r", {
        dueIn: -20,
        channel: "DELIVERY",
        origin: "INTERNAL",
        status: "READY",
        readyAgo: 5 * MIN,
        delivery: delivery("dl-r"),
      }),
    ],
    overview: {
      couriers: [{ id: "m1", name: "Motoboy Teste", isActive: true, status: "AVAILABLE" }],
      deliveries: [row("dl-d"), row("dl-r")],
      runs: [],
    },
  });
  // O motoboy livre diz "Na loja · 1 a confirmar" (ambar).
  const due = [...screen.root.querySelectorAll(".tudo-crew button")].find((button) =>
    button.textContent.includes("tudo.ready.couriers.due:1"),
  );
  assert.ok(due, "o motoboy livre nao disse que ha entrega esperando o pronto");
  assert.equal(due.getAttribute("data-tone"), "warn");
  // O pronto de verdade vai ao Despachar; o que deve estar pronto fica so na secao informativa.
  const dispatch = [...cardIn(columnOf(screen.root, "ready"), "r").querySelectorAll("button")].find((button) =>
    button.textContent.includes("tudo.card.dispatch"),
  );
  await click(dispatch);
  const waiting = document.querySelector(".tudo-sheet .tudo-await");
  assert.ok(waiting, "o Despachar nao mostrou quem falta confirmar");
  assert.match(waiting.querySelector("h3").textContent, /tudoReady\.dispatch\.waiting:1/);
  assert.ok(waiting.querySelector(".tudo-confirm") === null, "o Despachar ganhou Confirmar");
  await click(waiting.querySelector(".tudo-await-row"));
  assert.ok(document.querySelector(".tudo-sheet") === null, "a folha nao fechou");
  assert.equal(cardIn(columnOf(screen.root, "prep"), "d").getAttribute("data-outline"), "warn");
  assert.equal(tabOf(screen.root, "tudo.columns.prep").getAttribute("aria-pressed"), "true");
  assert.deepEqual(palco.calls, [], "o Despachar confirmou o pronto");
  await screen.view.unmount();
});

test("E2 tela: modo 'kitchen' (tela na cozinha): sem polegar, sem ponto na aba, o 'deve estar pronto' sem botao e fora do grupo", async () => {
  const screen = await mountScreen({
    authority: "KITCHEN_SCREEN",
    orders: [pedido("a", { dueIn: -3 }), pedido("c", { dueIn: 15 })],
  });
  assert.ok(screen.root.querySelector(".tudo-thumb") === null, "a barra do polegar apareceu com tela na cozinha");
  assert.ok(screen.root.querySelector(".tudo-tab-dot") === null, "o ponto da aba apareceu com tela na cozinha");
  const prep = columnOf(screen.root, "prep");
  assert.ok(prep.querySelector(".tudo-grp") === null, "o 'deve estar pronto' formou grupo com tela na cozinha");
  assert.ok(prep.querySelector(".tudo-divider") === null);
  const card = cardIn(prep, "a");
  assert.equal(card.getAttribute("data-phase"), "k2");
  assert.ok(card.querySelector(".tudo-confirm") === null, "K2 ganhou Confirmar");
  assert.equal(palco.readyInputs.at(-1).mode, "kitchen");
  await screen.view.unmount();
});

test("E2 tela: erro na consulta do modo ANTES da primeira resposta boa cai no modo 'kitchen' com 20 min e diferenca 0", async () => {
  // Nenhuma resposta boa ainda (o TanStack deixa `data` vazio): vale o comportamento de antes.
  const screen = await mountScreen({
    authority: null,
    clockError: true,
    orders: [pedido("a", { dueIn: -3 }), pedido("x", { timed: false })],
  });
  assert.equal(palco.readyInputs.at(-1).mode, "kitchen");
  assert.ok(screen.root.querySelector(".tudo-thumb") === null);
  const prep = columnOf(screen.root, "prep");
  assert.ok(prep.querySelector(".tudo-grp") === null);
  assert.equal(cardIn(prep, "a").getAttribute("data-phase"), "k2");
  // Fora do relogio, o atraso volta aos 20 min (o pedido entrou ha 30).
  assert.match(cardIn(prep, "x").textContent, /tudo\.card\.late:30/);
  // A diferenca do servidor: sem relogio do pronto, ele fica de fora; as paginas contam.
  assert.equal(palco.samples.length, 5);
  assert.equal(palco.samples[0], null);
  await screen.view.unmount();
});

test("E2 tela: erro numa RELEITURA do modo mantem a ultima resposta boa (nao cai para 'kitchen' no meio do turno, H5b-2)", async () => {
  // A ultima resposta boa dizia "clock" e 40 min e segue em `data` (como no TanStack).
  const screen = await mountScreen({
    clockError: true,
    lateAfterMinutes: 40,
    orders: [pedido("a", { dueIn: -3 }), pedido("x", { timed: false })],
  });
  assert.equal(palco.readyInputs.at(-1).mode, "clock", "a releitura que falhou trocou o modo do turno");
  const prep = columnOf(screen.root, "prep");
  const card = cardIn(prep, "a");
  assert.notEqual(card.getAttribute("data-phase"), "k2", "o 'deve estar pronto' virou o da tela na cozinha");
  assert.ok(card.querySelector(".tudo-confirm") !== null, "o 'deve estar pronto' perdeu o Confirmar");
  // O atraso segue pelos 40 min da resposta boa (o pedido entrou ha 30): nao atrasado.
  assert.doesNotMatch(cardIn(prep, "x").textContent, /tudo\.card\.late/);
  // A diferenca do servidor segue medida pela resposta boa, com a hora em que ela chegou.
  assert.equal(palco.samples.length, 5);
  assert.deepEqual(palco.samples[0], { serverNow: new Date(NOW).toISOString(), receivedAt: NOW });
  await screen.view.unmount();
});

test("E2 tela: focusOrderId abre o detalhe uma vez por pedido de foco; fora do quadro, nada", async () => {
  const screen = await mountScreen({
    orders: [pedido("a", { dueIn: -3 }), pedido("b", { dueIn: -1 })],
    focusOrderId: "a",
  });
  assert.equal(sheetTitle(), "tudo.sheet.detail.title:a");
  assert.equal(tabOf(screen.root, "tudo.columns.prep").getAttribute("aria-pressed"), "true", "o foco nao levou a aba do cartao");
  await click(document.querySelector('.tudo-sheet [aria-label="tudo.sheet.close"]'));
  assert.equal(sheetTitle(), null);
  // O mesmo foco de novo (o painel desenha outra vez): nao reabre.
  await screen.rerender();
  assert.equal(sheetTitle(), null, "o mesmo foco reabriu a folha");
  // Pedido fora do quadro: nada; nem quando ele aparece depois.
  await screen.rerender({ focusOrderId: "zz" });
  assert.equal(sheetTitle(), null);
  palcoOrders([...palco.orders, pedido("zz", { dueIn: -2 })]);
  await screen.rerender();
  assert.equal(sheetTitle(), null, "o foco de fora do quadro abriu depois, de surpresa");
  // Outro pedido em foco: abre o dele.
  await screen.rerender({ focusOrderId: "b" });
  assert.equal(sheetTitle(), "tudo.sheet.detail.title:b");
  await screen.view.unmount();
});

test("E2 tela: Selecionar confirma junto so quem deve estar pronto; o fogo misturado diz por que", async () => {
  const screen = await mountScreen({
    orders: [pedido("a", { dueIn: -3 }), pedido("b", { dueIn: -1 }), pedido("c", { dueIn: 15 })],
  });
  const select = [...screen.root.querySelectorAll(".tudo-top button")].find((button) =>
    button.textContent.includes("tudo.top.select"),
  );
  await click(select);
  const pick = (id) => cardIn(columnOf(screen.root, "prep"), id).querySelector('input[type="checkbox"]');
  const bar = () => screen.root.querySelector(".tudo-selbar");
  const confirmButton = () =>
    [...bar().querySelectorAll("button")].find((button) => button.textContent.includes("tudo.selection.confirmReady"));
  await click(pick("a"));
  await click(pick("c"));
  assert.match(bar().textContent, /tudo\.selection\.whyFire/);
  assert.ok(confirmButton() === undefined, "o fogo misturado ganhou 'Confirmar pronto'");
  await click(pick("c"));
  await click(pick("b"));
  assert.match(confirmButton().textContent, /tudo\.selection\.confirmReady:2/);
  await click(confirmButton());
  assert.deepEqual(palco.calls, [["confirmMany", ["order:a", "order:b"], "selection"]]);
  assert.ok(bar() === null, "o Selecionar nao terminou depois de confirmar");
  await screen.view.unmount();
});

/* ============ E3 acabamento: motoboys e Prontos iguais ao prototipo ============ */

/*
 * O BLOCO DO MOTOBOY E O "+ N" DE PRONTOS COMO NO PROTOTIPO APROVADO
 * (16/11/2026): o motoboy na loja diz "a confirmar" (o link proprio dele),
 * "pode sair", "Na loja" ou "nada pronto"; a fila dele na loja e o "Vai
 * levar", e cada parada diz o estado da cozinha SEM perder o dinheiro; com
 * tela na cozinha, "deve estar pronto" so do que passou do prazo (K3). Em
 * Prontos, o recem-confirmado escondido vira "N acabaram de chegar" (verde) e
 * o "+ N" verde com o nome dele. Nos do DOM so com `assert.ok(a === b)`.
 */

/** A entrega como a visao geral de Entregas a devolve (a linha do motoboy). */
function crewRow(id, { status = "ASSIGNED", courierId = "m1", placedMinAgo = 20 } = {}) {
  return {
    id,
    status,
    courierId,
    placedAt: new Date(NOW - placedMinAgo * MIN).toISOString(),
    customerName: "Cliente",
    neighborhood: "Centro",
    addressLine: "Rua do Teste, 10",
    totalCents: 3000,
    paymentStatus: "PENDING",
    paymentMethod: null,
    amountReceivedCents: null,
    routeSeq: null,
    runId: null,
  };
}

/** A entrega da loja (DELIVERY, INTERNAL) com a corrida `dl-<id>`, com ou sem motoboy. */
const entrega = (id, { courierId = null, ...rest } = {}) =>
  pedido(id, {
    channel: "DELIVERY",
    origin: "INTERNAL",
    delivery: {
      id: `dl-${id}`,
      status: courierId ? "ASSIGNED" : "PENDING",
      courierId,
      addressLine: "Rua do Teste, 10",
    },
    ...rest,
  });

const CREW = [
  { id: "m1", name: "Alfa Teste", isActive: true, status: "AVAILABLE" },
  { id: "m2", name: "Beta Teste", isActive: true, status: "AVAILABLE" },
];

const crewOf = (root, first) =>
  [...root.querySelectorAll(".tudo-crew")].find(
    (crew) => crew.querySelector(".tudo-crew-title b")?.textContent === first,
  ) ?? null;
const crewSub = (crew) => crew.querySelector(".tudo-crew-sub").textContent;
const crewButtons = (crew) =>
  [...crew.querySelectorAll(".tudo-crew-head .tudo-btn")].map((button) => button.textContent);
const stopNamed = (crew, name) =>
  [...crew.querySelectorAll(".tudo-stop")].find((row) =>
    row.querySelector(".tudo-stop-name b")?.textContent.startsWith(name),
  ) ?? null;
const stopText = (row) => row.querySelector(".tudo-stop-name small").textContent;

test("E3 acabamento: na loja com pedido pronto, 'pode sair'; 'Vai levar' com o estado e o dinheiro; o livre sem nada, 'nada pronto'", async () => {
  const screen = await mountScreen({
    orders: [
      entrega("p", { courierId: "m1", status: "READY", readyAgo: 3 * MIN }),
      entrega("q", { courierId: "m1", dueIn: -2 }),
      entrega("f", { courierId: "m1", dueIn: 15 }),
    ],
    overview: {
      couriers: CREW,
      deliveries: [
        crewRow("dl-p", { placedMinAgo: 30 }),
        crewRow("dl-q", { placedMinAgo: 25 }),
        crewRow("dl-f", { placedMinAgo: 20 }),
      ],
      runs: [],
    },
  });
  const alfa = crewOf(screen.root, "Alfa");
  assert.ok(alfa, "sem o bloco do motoboy com fila");
  assert.equal(crewSub(alfa), "tudo.ready.couriers.canGo");
  // So sai o que a cozinha ja deu pronto: o "deve estar pronto" nao conta.
  assert.deepEqual(crewButtons(alfa), ["tudo.couriers.dispatchN:1"]);
  // A fila dele na loja e o "Vai levar" (so visual), nunca o "Na fila · despache na volta".
  const heads = [...alfa.querySelectorAll(".tudo-stops-head")];
  assert.deepEqual(
    heads.map((head) => head.textContent),
    ["tudo.ready.couriers.willTake"],
  );
  assert.equal(heads[0].getAttribute("aria-hidden"), "true");
  // Cada parada: o estado da cozinha e, depois, o dinheiro que o motoboy cobra.
  const ready = stopNamed(alfa, "Cliente P");
  assert.equal(ready.querySelector(".tudo-stop-name b").textContent, "Cliente P · p");
  assert.equal(stopText(ready), "tudo.ready.couriers.stopReady · tudo.couriers.stopCharge:R$ 30.00");
  assert.ok(ready.querySelector(".tudo-stop-mark svg") !== null, "o pronto sem a marca de pronto");
  const due = stopNamed(alfa, "Cliente Q");
  assert.equal(stopText(due), "tudo.ready.couriers.stopDue · tudo.couriers.stopCharge:R$ 30.00");
  // Ate 2 linhas: o estado e o dinheiro quebram em vez de cortar seco.
  assert.equal(due.querySelector(".tudo-stop-name small").getAttribute("data-wrap"), "");
  const fire = stopNamed(alfa, "Cliente F");
  assert.equal(stopText(fire), "tudo.ready.couriers.stopFire · tudo.couriers.stopCharge:R$ 30.00");
  assert.equal(fire.querySelector(".tudo-stop-mark").textContent, "·");
  // O livre sem nada pronto e sem nada a confirmar.
  const beta = crewOf(screen.root, "Beta");
  assert.equal(crewSub(beta), "tudo.couriers.idle");
  assert.ok(beta.querySelector(".tudo-stops") === null, "o livre sem fila ganhou lista");
  assert.deepEqual(crewButtons(beta), []);
  await screen.view.unmount();
});

test("E3 acabamento: com tela na cozinha a parada so diz 'deve estar pronto' do que passou do prazo (K3); o K2 diz 'em preparo'", async () => {
  const screen = await mountScreen({
    authority: "KITCHEN_SCREEN",
    orders: [entrega("k", { courierId: "m1", dueIn: -2 }), entrega("o", { courierId: "m1", dueIn: -25 })],
    overview: {
      couriers: CREW.slice(0, 1),
      deliveries: [crewRow("dl-k"), crewRow("dl-o", { placedMinAgo: 25 })],
      runs: [],
    },
  });
  const alfa = crewOf(screen.root, "Alfa");
  assert.equal(stopText(stopNamed(alfa, "Cliente K")), "tudo.ready.couriers.stopFire · tudo.couriers.stopCharge:R$ 30.00");
  assert.equal(stopText(stopNamed(alfa, "Cliente O")), "tudo.ready.couriers.stopDue · tudo.couriers.stopCharge:R$ 30.00");
  // Nada pronto de verdade: nem "pode sair", nem "Despachar".
  assert.equal(crewSub(alfa), "tudo.couriers.idle");
  assert.deepEqual(crewButtons(alfa), []);
  await screen.view.unmount();
});

test("E3 acabamento: 'Na loja · N a confirmar' e o link do motoboy (leva a Preparando); sem nada a confirmar, a entrega pronta sem motoboy diz 'Na loja'", async () => {
  const waiting = crewRow("dl-d", { status: "PENDING", courierId: null });
  const readyRow = crewRow("dl-r", { status: "PENDING", courierId: null, placedMinAgo: 30 });
  const screen = await mountScreen({
    orders: [entrega("d", { dueIn: -2 }), entrega("r", { status: "READY", readyAgo: 5 * MIN })],
    overview: { couriers: CREW.slice(0, 1), deliveries: [waiting, readyRow], runs: [] },
  });
  const alfa = crewOf(screen.root, "Alfa");
  const link = alfa.querySelector(".tudo-crew-sub > .tudo-crew-link");
  assert.ok(link, "o 'a confirmar' nao e o link do motoboy");
  assert.equal(link.tagName, "BUTTON");
  assert.equal(link.textContent, "tudo.ready.couriers.due:1");
  assert.ok(alfa.querySelector(".tudo-crew-sub .tudo-link") === null, "o motoboy ainda usa o link generico");
  // O "a confirmar" vem antes do "Na loja" da entrega pronta sem motoboy.
  assert.deepEqual(crewButtons(alfa), ["tudo.couriers.choose"]);
  await click(link);
  assert.equal(tabOf(screen.root, "tudo.columns.prep").getAttribute("aria-pressed"), "true");
  assert.equal(cardIn(columnOf(screen.root, "prep"), "d").getAttribute("data-outline"), "warn");
  assert.deepEqual(palco.calls, [], "o link do motoboy confirmou o pronto");
  await screen.view.unmount();
  // Sem nada esperando o pronto: so "Na loja", com o "Escolher pedidos".
  const calm = await mountScreen({
    orders: [entrega("r", { status: "READY", readyAgo: 5 * MIN })],
    overview: { couriers: CREW.slice(0, 1), deliveries: [readyRow], runs: [] },
  });
  const free = crewOf(calm.root, "Alfa");
  assert.equal(crewSub(free), "tudo.couriers.readyToGo");
  assert.ok(free.querySelector(".tudo-crew-link") === null, "o link apareceu sem nada a confirmar");
  assert.deepEqual(crewButtons(free), ["tudo.couriers.choose"]);
  await calm.view.unmount();
});

test("T-5 tela: o motoboy escolhido em outro aparelho vem da visao de Entregas: 'Sai com', o gancho ve o motoboy e o livre nao conta 'a confirmar'", async () => {
  // A lista de pedidos ainda diz "sem motoboy" (relida a cada 30 s); a visao
  // de Entregas, a mesma do bloco, ja diz Alfa.
  const screen = await mountScreen({
    orders: [entrega("z", { dueIn: -2 })],
    overview: { couriers: CREW, deliveries: [crewRow("dl-z", { status: "ASSIGNED", courierId: "m1" })], runs: [] },
  });
  const card = cardIn(columnOf(screen.root, "prep"), "z");
  assert.ok(card !== null, "o pedido saiu de Preparando");
  assert.match(
    card.querySelector(".tudo-slot").textContent,
    /tudo\.ready\.line\.assigned:Alfa/,
    "o cartao nao disse 'Sai com Alfa'",
  );
  const seen = palco.readyInputs.at(-1).cards.get("order:z");
  assert.equal(seen.courierId, "m1", "o gancho do pronto (o retorno 'Alfa ja pode sair') ficou sem o motoboy");
  const beta = crewOf(screen.root, "Beta");
  assert.ok(beta, "sem o bloco do motoboy livre");
  assert.ok(
    ![...beta.querySelectorAll("button")].some((button) => button.textContent.includes("tudo.ready.couriers.due")),
    "o livre contou o pedido ja escolhido como 'a confirmar'",
  );
  await screen.view.unmount();
});

test("E3 acabamento: Prontos com recem-confirmado escondido diz 'N acabaram de chegar' em verde e o '+ N' verde nomeia o primeiro", async () => {
  const board = loadComponent("features/tudo/TudoBoard.tsx", {
    ...stubs,
    "react-i18next": { useTranslation: () => ({ t: screenT }) },
    "./tudo-view": { ...stubs["./tudo-view"], useOverflowCount: () => 2 },
  });
  const done = (key) =>
    card({ key, orderId: key, name: `Cliente ${key.toUpperCase()}`, stage: "ready", next: "dispatch" });
  const base = {
    id: "ready",
    title: "Prontos",
    hint: "tudo.columns.readyHint",
    empty: "",
    cards: [done("r1"), done("r2"), done("r3"), done("r4")],
    revision: "r",
    partial: null,
    onShowAll() {},
    renderCard: (entry) => React.createElement("article", { key: entry.key, "data-key": entry.key }),
  };
  // Tres acabaram de chegar e so dois couberam: o terceiro (R3) esta no "+ N".
  const fresh = await mount(board.TudoColumn, { ...base, fresh: ["r1", "r2", "r3"] });
  const hint = fresh.element.querySelector(".tudo-hint");
  assert.equal(hint.textContent, "tudo.ready.more.freshHint:3");
  assert.equal(hint.getAttribute("data-tone"), "ok");
  const more = fresh.element.querySelector(".tudo-more");
  assert.equal(more.getAttribute("data-tone"), "ok");
  assert.equal(more.textContent, "tudo.ready.more.seeAll:tudo.ready.more.freshMany:Cliente R3/1");
  await fresh.unmount();
  // Todos os recem-chegados a vista: a coluna de sempre, sem verde.
  const calm = await mount(board.TudoColumn, { ...base, fresh: ["r1", "r2"] });
  const calmHint = calm.element.querySelector(".tudo-hint");
  assert.equal(calmHint.textContent, "tudo.columns.readyHint");
  assert.equal(calmHint.getAttribute("data-tone"), null);
  const plain = calm.element.querySelector(".tudo-more");
  assert.equal(plain.getAttribute("data-tone"), null);
  assert.equal(plain.textContent, "tudo.columns.more:2");
  await calm.unmount();
});

test("E3 acabamento: a tela passa os recem-confirmados (readyTop) a Prontos: escondido, 'acabaram de chegar' e '+ Nome' verdes", async () => {
  // Um cartao de cada coluna nao cabe: em Prontos, o ultimo recem-confirmado.
  const hiddenScreen = loadComponent("features/tudo/TudoScreen.tsx", {
    ...screenStubs,
    "./tudo-view": { ...screenStubs["./tudo-view"], useOverflowCount: () => 1 },
  });
  const saved = ScreenModule;
  ScreenModule = hiddenScreen;
  try {
    const screen = await mountScreen({
      orders: [pedido("x", { status: "READY", readyAgo: MIN }), pedido("y", { status: "READY", readyAgo: MIN })],
      hook: { ...fakeReady(), hints: { readyTop: ["order:y", "order:x"] } },
    });
    const column = columnOf(screen.root, "ready");
    // Na ordem do toque, no topo de Prontos.
    assert.deepEqual(listOrder(column), ["order:y", "order:x", "tudo-more"]);
    const hint = column.querySelector(".tudo-hint");
    assert.equal(hint.textContent, "tudo.ready.more.freshHint:2");
    assert.equal(hint.getAttribute("data-tone"), "ok");
    const more = column.querySelector(".tudo-more");
    assert.equal(more.getAttribute("data-tone"), "ok");
    assert.equal(more.textContent, "tudo.ready.more.seeAll:tudo.ready.more.fresh:Cliente X");
    await screen.view.unmount();
  } finally {
    ScreenModule = saved;
  }
});

test("estatico E3 acabamento: o link do motoboy, o verde de Prontos e os 44 px no celular, so com tokens", () => {
  const css = readFileSync(new URL("../features/tudo/tudo.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const rule = (selector) => {
    const at = css.indexOf(`\n${selector} {`);
    assert.ok(at >= 0, `sem regra para ${selector}`);
    return css.slice(at, css.indexOf("\n}", at));
  };
  const link = rule(".tudo-crew-link");
  assert.match(link, /color: var\(--ros-warning-strong\);/);
  assert.match(link, /text-decoration-style: dotted;/);
  assert.doesNotMatch(link, /#[0-9a-f]{3,8}\b|rgba?\(/i, "o link do motoboy com cor fora dos tokens");
  // O foco nunca cortado pela linha do motoboy, e com o anel da casa.
  assert.match(rule(".tudo-crew-sub:has(> .tudo-crew-link)"), /overflow: visible;/);
  assert.match(css, /\.tudo-crew-link:focus-visible \{\s*outline: none;\s*box-shadow: var\(--ros-focus-ring\);/);
  assert.match(rule('.tudo-hint[data-tone="ok"]'), /color: var\(--ros-success-strong, var\(--ros-success\)\);/);
  const more = rule('.tudo-more[data-tone="ok"]');
  assert.match(more, /border-color: var\(--ros-success\);/);
  assert.match(more, /background: var\(--ros-success-soft\);/);
  assert.match(rule('.tudo-stop-name small[data-wrap]'), /-webkit-line-clamp: 2;/);
  // No celular: o link, o "+ N" e o botao do motoboy com 44 px de alvo.
  const phone = css.slice(css.lastIndexOf("@media (max-width: 900px)"));
  assert.match(phone, /\.tudo-crew-link \{\s*min-height: 44px;/);
  assert.match(phone, /\.tudo-crews > \.tudo-more \{\s*min-height: 44px;/);
  assert.match(phone, /\.tudo-crew-head > \.tudo-btn \{\s*--tudo-btn-h: 44px;/);
});
