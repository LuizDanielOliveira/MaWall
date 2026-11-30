import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, click, loadComponent, mount } from "./test-support/component-harness.mjs";
import { sectionAllowsAction } from "./section-access.js";

/*
 * A TELA DE TUDO FECHA A ENTREGA SEM O CODIGO DA PORTA, COM UM AVISO
 * (pedido do dono, 29/11/2026).
 *
 * O portal do motoboy continua pedindo o codigo, e a Central de Rotas continua
 * pedindo o motivo escrito. Na Tela de Tudo, o "Entregue" de uma entrega que
 * ainda espera o codigo mostra um aviso e o mesmo toque fecha:
 *
 *  - a baixa vai PRIMEIRO; so a recusa `DELIVERY_CODE_REQUIRED` libera (pela
 *    rota auditada `/code/waive`, com o motivo da Tela de Tudo) e baixa de novo;
 *  - motoboy que acertou o codigo no meio: a baixa passa e nada e liberado;
 *  - liberada por outra pessoa no meio (`DELIVERY_CODE_NOT_PENDING`): baixa;
 *  - sem o aviso visto, a recusa nao libera nada: a folha mostra o aviso;
 *  - sem `delivery.code.waive`, o aviso diz que quem fecha e o gerente.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const t = (key) => `T:${key}`;
const translation = { t };

function refusal(status, code) {
  const error = new Error(code);
  error.status = status;
  error.kind = status === 409 ? "conflict" : "validation";
  error.payload = { code };
  return error;
}

const operatorError = {
  serverErrorCode: (error) => {
    const code = error?.payload?.code;
    return typeof code === "string" ? code : null;
  },
  operatorErrorMessage: (error, _t, fallback) => (error?.payload?.code ? `ERR:${error.payload.code}` : fallback),
};

function delivery(overrides = {}) {
  return {
    id: "d1",
    customerName: "Ana",
    addressLine: "Rua A, 10",
    status: "DISPATCHED",
    totalCents: 15_000,
    paymentStatus: "PENDING",
    paymentMethod: "PIX_EXTERNAL",
    bill: { totalCents: 15_000, paidCents: 0, remainingCents: 15_000 },
    requiresCode: false,
    ...overrides,
  };
}

/* ------------------------------ as acoes ------------------------------ */

async function mountActions(api) {
  const { useTudoActions } = loadComponent("features/tudo/use-tudo-actions.ts", {
    "react-i18next": { useTranslation: () => translation },
    "../../lib/api": { api },
    "../../lib/order-amend-client": { orderAmendApi: {} },
    "../../lib/operator-error": operatorError,
    "../../realtime/delivery-query-invalidation": { invalidateDeliveryQueries: async () => undefined },
    "../../realtime/operational-query-refresh": { invalidateOperationalQuery: async () => undefined },
    "./tudo-client": { tudoDeliveryApi: {} },
    "./tudo-model": { ticketLane: () => null },
    "./tudo-ready-locale": { ensureTudoReadyLocale: () => Promise.resolve() },
  });
  let actions = null;
  function Probe() {
    actions = useTudoActions({ token: "tok", branchId: "b1" });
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

/** A API falsa: `deliver` recusa enquanto o codigo estiver pendente. */
function doorApi({ pending = true, waiveRefusal = null } = {}) {
  const state = { pending, calls: [] };
  state.api = {
    deliveryDeliver: async (token, id, body) => {
      state.calls.push(["deliver", token, id, body]);
      if (state.pending) throw refusal(409, "DELIVERY_CODE_REQUIRED");
      return { ok: true, paymentStatus: "PAID", receivedCents: 15_000, changeCents: 0, awaitingCourierReturn: false };
    },
    deliveryCodeWaive: async (token, id, reason) => {
      state.calls.push(["waive", token, id, reason]);
      if (waiveRefusal) {
        state.pending = false;
        throw refusal(409, waiveRefusal);
      }
      state.pending = false;
      return { ok: true, deliveryId: id, waivedAt: "2026-11-29T22:00:00.000Z", reason };
    },
  };
  return state;
}

const BODY = { paymentMethod: "PIX_EXTERNAL", tenderedCents: 15_000 };

test("com o aviso visto, a recusa pelo codigo libera com o motivo da Tela de Tudo e baixa de novo", async () => {
  const door = doorApi();
  const ui = await mountActions(door.api);
  let result;
  await act(async () => {
    result = await ui.actions.settle(delivery({ requiresCode: true }), BODY, { closeWithoutCode: true });
  });
  assert.equal(result, null, "a entrega nao fechou");
  assert.deepEqual(door.calls, [
    ["deliver", "tok", "d1", BODY],
    ["waive", "tok", "d1", "T:tudo.sheet.settle.codeWaiveReason"],
    ["deliver", "tok", "d1", BODY],
  ]);
  await ui.done();
});

test("motoboy acertou o codigo no meio: a baixa passa e nada e liberado", async () => {
  const door = doorApi({ pending: false });
  const ui = await mountActions(door.api);
  let result;
  await act(async () => {
    result = await ui.actions.settle(delivery({ requiresCode: true }), BODY, { closeWithoutCode: true });
  });
  assert.equal(result, null);
  assert.deepEqual(
    door.calls.map(([kind]) => kind),
    ["deliver"],
    "liberou uma entrega que ja tinha o codigo conferido",
  );
  await ui.done();
});

test("ja liberada por outra pessoa (DELIVERY_CODE_NOT_PENDING): segue para a baixa", async () => {
  const door = doorApi({ waiveRefusal: "DELIVERY_CODE_NOT_PENDING" });
  const ui = await mountActions(door.api);
  let result;
  await act(async () => {
    result = await ui.actions.settle(delivery({ requiresCode: true }), BODY, { closeWithoutCode: true });
  });
  assert.equal(result, null);
  assert.deepEqual(
    door.calls.map(([kind]) => kind),
    ["deliver", "waive", "deliver"],
  );
  await ui.done();
});

test("sem o aviso visto, a recusa pelo codigo nao libera nada e volta marcada", async () => {
  const door = doorApi();
  const ui = await mountActions(door.api);
  let result;
  await act(async () => {
    result = await ui.actions.settle(delivery(), BODY);
  });
  assert.deepEqual(result, { text: "ERR:DELIVERY_CODE_REQUIRED", codeRequired: true });
  assert.deepEqual(
    door.calls.map(([kind]) => kind),
    ["deliver"],
  );
  await ui.done();
});

test("outra recusa da liberacao (ex.: sem permissao) para antes da segunda baixa", async () => {
  const door = doorApi({ waiveRefusal: "FORBIDDEN" });
  door.api.deliveryCodeWaive = async (token, id, reason) => {
    door.calls.push(["waive", token, id, reason]);
    throw refusal(403, "FORBIDDEN");
  };
  const ui = await mountActions(door.api);
  let result;
  await act(async () => {
    result = await ui.actions.settle(delivery({ requiresCode: true }), BODY, { closeWithoutCode: true });
  });
  assert.deepEqual(result, { text: "ERR:FORBIDDEN", codeRequired: false });
  assert.deepEqual(
    door.calls.map(([kind]) => kind),
    ["deliver", "waive"],
  );
  await ui.done();
});

/* ------------------------------- a folha ------------------------------- */

const sheets = loadComponent("features/tudo/TudoDeliverySheets.tsx", {
  "react-i18next": { useTranslation: () => translation },
  "../../ui/formatters": {
    moneyInputErrorKey: () => "x",
    parseMoneyInput: () => ({ ok: true, cents: 0 }),
  },
  "./tudo-collect": {
    tudoCollectBody: () => ({}),
    tudoCollectCta: () => null,
    tudoCollectFailure: () => "uncertain",
  },
  "./tudo-model": {
    CHANGE_FUND_CHOICES: [],
    settleStartMethod: (d) => d.paymentMethod ?? "CASH",
  },
  "./tudo-view": {
    money: (cents) => `R$ ${(cents / 100).toFixed(2)}`,
    clock: () => "20:00",
    firstName: (name) => String(name).split(" ")[0],
    initialOf: (name) => String(name).charAt(0),
  },
  "./TudoSheet": {
    TudoSheetFrame: ({ title, footer, children }) =>
      React.createElement("section", { "aria-label": title }, children, footer),
  },
  "./TudoReady": { ReadyAwaitNothing: () => null, ReadyAwaitSection: () => null },
});

function settleSpy(responses) {
  const calls = [];
  return {
    calls,
    actions: {
      settle: async (d, body, options) => {
        calls.push({ id: d.id, body, options });
        return responses.shift() ?? null;
      },
    },
  };
}

async function mountSheet({ d, canCloseWithoutCode, responses = [] }) {
  const spy = settleSpy(responses);
  const done = [];
  const view = await mount(sheets.TudoSettleSheet, {
    delivery: d,
    name: "Ana",
    canCloseWithoutCode,
    actions: spy.actions,
    onDone: (text) => done.push(text),
    onClose: () => {},
  });
  const button = () =>
    [...view.element.querySelectorAll("button")].find((node) => node.textContent.includes("tudo.sheet.settle.go"));
  const warning = () => view.element.querySelector('.tudo-callout[data-tone="warn"]');
  const alert = () => view.element.querySelector('[role="alert"]');
  return { view, spy, done, button, warning, alert };
}

test("folha: entrega que espera o codigo mostra o aviso e UM toque fecha sem o codigo", async () => {
  const ui = await mountSheet({ d: delivery({ requiresCode: true }), canCloseWithoutCode: true });
  assert.ok(ui.warning(), "sem aviso do codigo");
  assert.match(ui.warning().textContent, /codeWarnTitle/);
  assert.match(ui.warning().textContent, /codeWarnBody/);
  assert.equal(ui.button().textContent.includes("tudo.sheet.settle.goWithoutCode"), true);
  assert.equal(ui.button().disabled, false, "o aviso nao pode travar o botao");
  await click(ui.button());
  assert.equal(ui.spy.calls.length, 1);
  assert.deepEqual(ui.spy.calls[0].options, { closeWithoutCode: true });
  assert.deepEqual(ui.done, ["T:tudo.sheet.settle.done"]);
  await ui.view.unmount();
});

test("folha: sem codigo pendente, nada de aviso e a baixa de sempre", async () => {
  const ui = await mountSheet({ d: delivery(), canCloseWithoutCode: true });
  assert.equal(ui.warning(), null);
  assert.equal(ui.button().textContent.includes("goWithoutCode"), false);
  await click(ui.button());
  assert.deepEqual(ui.spy.calls[0].options, { closeWithoutCode: false });
  assert.deepEqual(ui.done, ["T:tudo.sheet.settle.done"]);
  await ui.view.unmount();
});

test("folha: retrato velho, o servidor recusa pelo codigo: vira o aviso (sem erro) e o proximo toque fecha", async () => {
  const ui = await mountSheet({
    d: delivery(),
    canCloseWithoutCode: true,
    responses: [{ text: "ERR:DELIVERY_CODE_REQUIRED", codeRequired: true }, null],
  });
  await click(ui.button());
  assert.ok(ui.warning(), "a recusa pelo codigo nao virou o aviso");
  assert.equal(ui.alert(), null, "a recusa virou erro em vez de aviso");
  assert.deepEqual(ui.done, []);
  await click(ui.button());
  assert.deepEqual(
    ui.spy.calls.map((call) => call.options),
    [{ closeWithoutCode: false }, { closeWithoutCode: true }],
  );
  assert.deepEqual(ui.done, ["T:tudo.sheet.settle.done"]);
  await ui.view.unmount();
});

test("folha: sem delivery.code.waive, o aviso diz que quem fecha e o gerente e nada e liberado", async () => {
  const ui = await mountSheet({
    d: delivery({ requiresCode: true }),
    canCloseWithoutCode: false,
    responses: [{ text: "ERR:DELIVERY_CODE_REQUIRED", codeRequired: true }],
  });
  assert.match(ui.warning().textContent, /codeManager/);
  assert.equal(ui.button().textContent.includes("goWithoutCode"), false);
  await click(ui.button());
  assert.deepEqual(ui.spy.calls[0].options, { closeWithoutCode: false });
  assert.equal(ui.alert()?.textContent, "T:tudo.sheet.settle.codeManagerRefused");
  assert.deepEqual(ui.done, []);
  await ui.view.unmount();
});

/* ----------------------------- a permissao ----------------------------- */

test("fechar sem o codigo na Tela de Tudo pede delivery.code.waive (a chave da liberacao)", () => {
  const context = (permissions) => ({
    permissions,
    featureFlags: {},
    releaseCapabilities: { DELIVERY_ENABLED: true },
  });
  assert.equal(sectionAllowsAction("delivery", "delivery-code-waive", context(["delivery.view"])), false);
  assert.equal(
    sectionAllowsAction("delivery", "delivery-code-waive", context(["delivery.view", "delivery.code.waive"])),
    true,
  );
});
