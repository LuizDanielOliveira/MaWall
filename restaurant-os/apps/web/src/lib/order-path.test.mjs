import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O CAMINHO DO PEDIDO, avaliado (Onda 1, 11/11/2026).
 *
 * Os passos saem so do que o pedido ja traz, e a hora de cada passo e a que
 * foi registrada: passo sem carimbo fica sem hora, nunca com `updatedAt` nem
 * com um instante inventado.
 */
registerTsxHooks();

const { orderPath } = await import("../components/orders/order-path.ts");

const T0 = "2026-11-11T19:42:00.000Z";
const T1 = "2026-11-11T19:43:00.000Z";
const T2 = "2026-11-11T20:01:00.000Z";
const T3 = "2026-11-11T20:10:00.000Z";

function pedido(extra = {}) {
  return {
    origin: "IFOOD",
    channel: "DELIVERY",
    status: "IN_PREPARATION",
    createdAt: T0,
    sentAt: T1,
    cancelledAt: null,
    kitchenTickets: [],
    delivery: null,
    channelLink: null,
    updatedAt: "2026-11-11T23:59:00.000Z",
    ...extra,
  };
}

const resumo = (steps) => steps.map((s) => `${s.key}:${s.state}:${s.at ?? "-"}`);

test("iFood de entrega: recebido, aceito, pronto, saiu, entregue", () => {
  assert.deepEqual(resumo(orderPath({ order: pedido({ status: "DRAFT", sentAt: null }) })), [
    `received:now:${T0}`,
    "accepted:todo:-",
    "ready:todo:-",
    "dispatched:todo:-",
    "delivered:todo:-",
  ]);
  assert.deepEqual(resumo(orderPath({ order: pedido() })), [
    `received:done:${T0}`,
    `accepted:now:${T1}`,
    "ready:todo:-",
    "dispatched:todo:-",
    "delivered:todo:-",
  ]);
  const pronto = pedido({
    status: "READY",
    kitchenTickets: [{ readyAt: "2026-11-11T19:58:00.000Z" }, { readyAt: T2 }],
  });
  assert.deepEqual(resumo(orderPath({ order: pronto })).slice(2), [
    `ready:now:${T2}`,
    "dispatched:todo:-",
    "delivered:todo:-",
  ]);
});

test("o iFood so da hora ao que chega como evento; o resto fica sem hora", () => {
  const coletado = orderPath({
    order: pedido({ status: "READY", kitchenTickets: [{ readyAt: T2 }] }),
    logistics: { timeline: [{ fullCode: "COLLECTED", at: T3 }], cancellation: null },
  });
  assert.deepEqual(resumo(coletado).slice(3), [`dispatched:now:${T3}`, "delivered:todo:-"]);

  // Despachado pelo parceiro sem evento: o passo acende sem hora.
  const despachado = orderPath({
    order: pedido({ status: "DELIVERED", channelLink: { externalStatus: "DSP" } }),
  });
  assert.deepEqual(resumo(despachado).slice(3), ["dispatched:now:-", "delivered:todo:-"]);

  // Concluido pelo parceiro: o ultimo passo, sem hora (nenhum evento a tem).
  const concluido = orderPath({
    order: pedido({ status: "DELIVERED", channelLink: { externalStatus: "CON" } }),
  });
  assert.equal(concluido.at(-1).state, "now");
  assert.equal(concluido.at(-1).at, null);
  assert.ok(concluido.every((s) => s.at !== "2026-11-11T23:59:00.000Z"), "updatedAt virou hora");
});

test("retirada, balcao e mesa da casa: os passos de cada modo", () => {
  assert.deepEqual(
    orderPath({ order: pedido({ channel: "TAKEAWAY" }) }).map((s) => s.key),
    ["received", "accepted", "ready", "pickedUp"],
  );
  const balcao = orderPath({
    order: pedido({ origin: "INTERNAL", channel: "COUNTER", status: "READY",
      kitchenTickets: [{ readyAt: T2 }] }),
  });
  assert.deepEqual(resumo(balcao), [`received:done:${T0}`, `ready:now:${T2}`, "delivered:todo:-"]);

  const mesa = orderPath({
    order: pedido({ origin: "INTERNAL", channel: "DINE_IN", status: "DELIVERED",
      kitchenTickets: [{ readyAt: T2, deliveredAt: T3 }] }),
  });
  assert.deepEqual(resumo(mesa), [
    `received:done:${T0}`,
    `ready:done:${T2}`,
    `served:now:${T3}`,
  ]);

  const rascunho = orderPath({
    order: pedido({ origin: "INTERNAL", channel: "DELIVERY", status: "DRAFT", sentAt: null }),
  });
  assert.deepEqual(rascunho.map((s) => s.key), ["draft", "sent", "ready", "dispatched", "delivered"]);
  assert.equal(rascunho[0].state, "now");
});

test("cancelado: os passos que aconteceram e o cancelamento por ultimo", () => {
  assert.deepEqual(
    resumo(
      orderPath({
        order: pedido({ origin: "INTERNAL", channel: "COUNTER", status: "CANCELLED", cancelledAt: T3 }),
      }),
    ),
    [`received:done:${T0}`, `cancelled:now:${T3}`],
  );
  assert.deepEqual(
    orderPath({ order: pedido({ status: "CANCELLED", cancelledAt: null }) }).map((s) => s.key),
    ["received", "accepted", "cancelled"],
  );
});

test("cancelamento pedido ao iFood ou recusado por ele vira o passo de agora (A5: o pedido real ja esta CANCELLED aqui)", () => {
  // O servidor poe o pedido em CANCELLED local enquanto o iFood nao responde
  // (`channel-cancellation-state.ts`): e ESSA a situacao real, nao um pedido
  // ainda em preparo.
  const cancelado = pedido({ status: "CANCELLED", cancelledAt: T2 });
  const solicitado = orderPath({
    order: cancelado,
    logistics: { timeline: [], cancellation: { state: "REQUESTED", requestedAt: T2 } },
  });
  assert.deepEqual(resumo(solicitado), [
    `received:done:${T0}`,
    `accepted:done:${T1}`,
    `cancelRequested:now:${T2}`,
  ]);
  const recusado = orderPath({
    order: cancelado,
    logistics: {
      timeline: [{ fullCode: "CANCELLATION_REQUEST_FAILED", at: T3 }],
      cancellation: { state: "REFUSED_BY_PARTNER", requestedAt: T2 },
    },
  });
  assert.equal(recusado.at(-1).key, "cancelRefused");
  assert.equal(recusado.at(-1).at, T3);
  for (const state of ["UNCONFIRMED_BY_PARTNER", "NOT_DELIVERED_TO_PARTNER"]) {
    const semResposta = orderPath({
      order: cancelado,
      logistics: { timeline: [], cancellation: { state, requestedAt: T2 } },
    });
    assert.equal(semResposta.at(-1).key, "cancelRequested", state);
  }
  // Sem a logistica ainda, a anotacao da lista (`channelLink.cancellation`)
  // ja basta para nao afirmar "Cancelado".
  const pelaLista = orderPath({
    order: pedido({ status: "CANCELLED", channelLink: { cancellation: "REQUESTED" } }),
  });
  assert.equal(pelaLista.at(-1).key, "cancelRequested");
  // Confirmado pelo iFood: ai sim, "Cancelado".
  const confirmado = orderPath({
    order: cancelado,
    logistics: { timeline: [], cancellation: { state: "CANCELLED_BY_PARTNER", requestedAt: T2 } },
  });
  assert.equal(confirmado.at(-1).key, "cancelled");
});

test("todo rotulo e uma chave literal do catalogo de pedidos", () => {
  const steps = orderPath({ order: pedido() });
  for (const s of steps) assert.match(s.labelKey, /^orders\.detail\.path\.[a-zA-Z]+$/);
});

test("A10: parcialmente pronto, o passo Pronto ainda por fazer nao leva a hora da primeira praca", () => {
  const parcial = orderPath({
    order: pedido({
      status: "PARTIALLY_READY",
      kitchenTickets: [{ readyAt: T2 }, { readyAt: null }],
    }),
  });
  const pronto = parcial.find((s) => s.key === "ready");
  assert.equal(pronto.state, "todo");
  assert.equal(pronto.at, null);
  const inteiro = orderPath({
    order: pedido({ status: "READY", kitchenTickets: [{ readyAt: T2 }] }),
  });
  assert.equal(inteiro.find((s) => s.key === "ready").at, T2);
});
