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
    // A regra de quem deve (balcao e retirada) e a do modelo de verdade.
    counterOwes: loadComponent("features/tudo/tudo-model.ts").counterOwes,
  },
  "./TudoMenu": { TudoMenu: () => null },
};
const { TudoCardView } = loadComponent("features/tudo/TudoBoard.tsx", stubs);
const { TudoSelectionBar } = loadComponent("features/tudo/TudoTop.tsx", stubs);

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
    cancel: { kind: "ifoodReject" },
    cancelRequested: false,
    cancelledByPartner: false,
    haystack: "ana souza 8812",
    order: null,
    awaiting: null,
    ticket: null,
    tickets: [],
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
  assert.match(view.element.textContent, /tudo\.card\.cancelledByPartner/);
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
