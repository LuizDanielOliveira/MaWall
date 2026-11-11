import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * A ORDEM DENTRO DO GRUPO E A DA URGENCIA (Onda 2, passo 2).
 *
 * A lista chega com `sort=status` (status crescente, o MAIS NOVO primeiro
 * dentro dele) e o agrupador conservava essa ordem: o rascunho do iFood mais
 * perto de vencer era o ULTIMO dos rascunhos. A prova e o array que o
 * agrupador devolve -- a mesma funcao que a Central chama --, nunca o DOM.
 */
registerTsxHooks();

const { buildOrdersGroups, sortWithinGroup } = await import(
  "../components/orders/orders-summary-scope.ts"
);

const AGORA = Date.parse("2026-09-12T20:00:00.000Z");
const ha = (min) => new Date(AGORA - min * 60_000).toISOString();
const daqui = (min) => new Date(AGORA + min * 60_000).toISOString();

function pedido(id, over = {}) {
  return {
    id,
    origin: "INTERNAL",
    channel: "COUNTER",
    status: "IN_PREPARATION",
    createdAt: ha(1),
    sentAt: null,
    delivery: null,
    channelLink: null,
    items: [],
    kitchenTickets: [],
    totalCents: 1000,
    ...over,
  };
}

/** Rascunho do iFood criado ha `min` minutos (aceite: 8 min a partir dai). */
const rascunho = (id, min) =>
  pedido(id, { origin: "IFOOD", channel: "DELIVERY", status: "DRAFT", createdAt: ha(min) });

function agrupar(orders, over = {}) {
  return buildOrdersGroups({
    orders,
    readyOrders: [],
    chip: null,
    now: AGORA,
    disputeDeadlineByOrderId: new Map(),
    summary: undefined,
    coversList: true,
    ...over,
  });
}

const idsDo = (grupos, key) =>
  (grupos.find((grupo) => grupo.key === key)?.orders ?? []).map((order) => order.id);

test("o rascunho mais perto de vencer abre 'Precisa de voce', mesmo chegando por ultimo", () => {
  // Na ordem em que o servidor manda: o mais novo primeiro.
  const grupos = agrupar([rascunho("1min", 1), rascunho("4min", 4), rascunho("7min", 7)]);
  assert.deepEqual(idsDo(grupos, "decidir"), ["7min", "4min", "1min"]);
});

test("prazo mais curto primeiro, seja de que tipo for; os sem prazo depois, o mais antigo antes", () => {
  const disputa = pedido("disputa", { origin: "IFOOD", status: "READY", createdAt: ha(30) });
  const grupos = agrupar(
    [
      // Rascunho da casa: sem prazo, chegou ha 20 min.
      pedido("casa", { status: "DRAFT", createdAt: ha(20) }),
      // Cancelado aqui e o iFood negou: sem prazo, chegou ha 40 min.
      pedido("negado", {
        origin: "IFOOD",
        channel: "DELIVERY",
        status: "CANCELLED",
        createdAt: ha(40),
        channelLink: { cancellation: "REFUSED_BY_PARTNER" },
      }),
      // Aceite com 6 min pela frente.
      rascunho("aceite", 2),
      disputa,
    ],
    // Disputa com 2 min pela frente: vence o aceite de 6.
    { disputeDeadlineByOrderId: new Map([["disputa", daqui(2)]]) },
  );
  assert.deepEqual(idsDo(grupos, "decidir"), ["disputa", "aceite", "negado", "casa"]);
  // O prazo do grupo continua sendo o mais curto.
  const decidir = grupos.find((grupo) => grupo.key === "decidir");
  assert.equal(decidir.deadline, daqui(2));
});

test("o prazo do cancelamento pedido pelo cliente entra na mesma conta", () => {
  const ordem = sortWithinGroup(
    "decidir",
    [rascunho("aceite", 2), pedido("cliente", { origin: "IFOOD", createdAt: ha(50) })],
    {
      consumerCancellationByOrderId: new Map([
        ["cliente", { pending: true, expiresAt: daqui(1) }],
      ]),
    },
  );
  assert.deepEqual(ordem.map((order) => order.id), ["cliente", "aceite"]);
  // Ja respondido nao corre mais: o aceite volta para a frente.
  const respondido = sortWithinGroup(
    "decidir",
    [pedido("cliente", { origin: "IFOOD", createdAt: ha(50) }), rascunho("aceite", 2)],
    {
      consumerCancellationByOrderId: new Map([
        ["cliente", { pending: false, expiresAt: daqui(1) }],
      ]),
    },
  );
  assert.deepEqual(respondido.map((order) => order.id), ["aceite", "cliente"]);
});

test("cozinha, pronto e rota: quem espera ha mais tempo primeiro; concluidos: o recente primeiro", () => {
  const grupos = agrupar([
    pedido("cozinha-novo", { sentAt: ha(3) }),
    pedido("cozinha-velho", { sentAt: ha(25) }),
    pedido("pronto-novo", { status: "READY", sentAt: ha(30), kitchenTickets: [{ readyAt: ha(1) }] }),
    pedido("pronto-velho", { status: "READY", sentAt: ha(10), kitchenTickets: [{ readyAt: ha(9) }] }),
    pedido("rota-novo", {
      status: "READY",
      sentAt: ha(40),
      delivery: { status: "DISPATCHED", dispatchedAt: ha(2) },
    }),
    pedido("rota-velho", {
      status: "READY",
      sentAt: ha(20),
      delivery: { status: "DISPATCHED", dispatchedAt: ha(12) },
    }),
    pedido("feito-velho", { status: "DELIVERED", createdAt: ha(90) }),
    pedido("feito-novo", { status: "DELIVERED", createdAt: ha(5) }),
  ]);
  assert.deepEqual(idsDo(grupos, "producao"), ["cozinha-velho", "cozinha-novo"]);
  assert.deepEqual(idsDo(grupos, "prontos"), ["pronto-velho", "pronto-novo"]);
  assert.deepEqual(idsDo(grupos, "rota"), ["rota-velho", "rota-novo"]);
  assert.deepEqual(idsDo(grupos, "concluidos"), ["feito-novo", "feito-velho"]);
});

test("com outra ordenacao em Filtros, so 'Precisa de voce' e reordenado", () => {
  const entrada = [
    pedido("cozinha-novo", { sentAt: ha(3) }),
    pedido("cozinha-velho", { sentAt: ha(25) }),
    rascunho("1min", 1),
    rascunho("7min", 7),
  ];
  const grupos = agrupar(entrada, { operatorOrder: true });
  // A ordem do operador (a da lista) continua valendo na cozinha...
  assert.deepEqual(idsDo(grupos, "producao"), ["cozinha-novo", "cozinha-velho"]);
  // ...e o prazo de dinheiro nao espera ordem de mesa.
  assert.deepEqual(idsDo(grupos, "decidir"), ["7min", "1min"]);
  // Pura: o array de entrada nao foi reordenado.
  assert.deepEqual(
    entrada.map((order) => order.id),
    ["cozinha-novo", "cozinha-velho", "1min", "7min"],
  );
});
