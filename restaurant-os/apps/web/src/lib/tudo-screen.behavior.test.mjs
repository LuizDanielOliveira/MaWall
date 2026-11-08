import assert from "node:assert/strict";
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
  assert.equal(view.element.querySelector(".tudo-card-actions"), null, "sem Aceitar/Recusar no modo selecao");
  await click(view.element.querySelector(".tudo-card-line"));
  assert.deepEqual(calls, [["toggle", "order:o1"]]);
  await view.unmount();
});

test("cancelado pelo iFood: aviso no cartao e nenhum botao de acao", async () => {
  const gone = card({ stage: "prep", next: null, cancelledByPartner: true, deadlineAt: null });
  const view = await mount(TudoCardView, props({ card: gone }).props);
  assert.match(view.element.textContent, /tudo\.card\.cancelledByPartner/);
  assert.equal(view.element.querySelector(".tudo-card-actions"), null);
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
