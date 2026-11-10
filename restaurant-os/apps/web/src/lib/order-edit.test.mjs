import assert from "node:assert/strict";
import test from "node:test";
import {
  cartFromOrder,
  orderIsCancellable,
  orderIsEditable,
  suggestionTermIsUseful,
} from "../components/orders/order-edit.ts";

/**
 * EDITAR O PEDIDO JA FEITO (06/11/2026): a tela so oferece o botao quando o
 * servidor aceitaria (`order-amend.service.ts#assertEditable`).
 */
const order = (overrides = {}) => ({
  id: "o1",
  tenantId: "t",
  branchId: "b",
  tableSessionId: null,
  channel: "TAKEAWAY",
  origin: "INTERNAL",
  status: "IN_PREPARATION",
  sentAt: "2026-11-06T20:00:00Z",
  createdAt: "2026-11-06T20:00:00Z",
  bill: { status: "PAYMENT_REQUESTED", paidCents: 0 },
  delivery: null,
  items: [],
  ...overrides,
});

test("pedido do painel em preparo, conta sem pagamento: editavel", () => {
  assert.equal(orderIsEditable(order()), true);
  assert.equal(orderIsEditable(order({ origin: "PUBLIC_LINK" })), true);
  assert.equal(orderIsEditable(order({ status: "READY" })), true);
  assert.equal(
    orderIsEditable(
      order({ channel: "DELIVERY", delivery: { status: "ASSIGNED" } }),
    ),
    true,
  );
});

test("iFood, mesa, entregue, cancelado, pago ou entrega na rua: nao editavel", () => {
  assert.equal(orderIsEditable(null), false);
  assert.equal(orderIsEditable(order({ origin: "IFOOD" })), false);
  assert.equal(orderIsEditable(order({ tableSessionId: "s1" })), false);
  assert.equal(orderIsEditable(order({ channel: "DINE_IN" })), false);
  assert.equal(orderIsEditable(order({ status: "DELIVERED" })), false);
  assert.equal(orderIsEditable(order({ status: "CANCELLED" })), false);
  assert.equal(orderIsEditable(order({ status: "DRAFT" })), false);
  assert.equal(
    orderIsEditable(
      order({ bill: { status: "PAYMENT_REQUESTED", paidCents: 100 } }),
    ),
    false,
  );
  assert.equal(
    orderIsEditable(order({ bill: { status: "PAID", paidCents: 0 } })),
    false,
  );
  assert.equal(orderIsEditable(order({ bill: null })), false);
  assert.equal(
    orderIsEditable(
      order({ channel: "DELIVERY", delivery: { status: "DISPATCHED" } }),
    ),
    false,
  );
});

test("entrega ja cancelada pela Central de Rotas: nao edita, mas CANCELA", () => {
  // 10/11/2026: a corrida cancelada deixava o pedido em preparo com a conta
  // aberta e sem botao nenhum — preso para sempre.
  const semCorrida = order({
    channel: "DELIVERY",
    delivery: { status: "CANCELLED" },
  });
  assert.equal(orderIsEditable(semCorrida), false);
  assert.equal(orderIsCancellable(semCorrida), true);
  // O resto da regra e a mesma do editar.
  assert.equal(orderIsCancellable(order()), true);
  assert.equal(
    orderIsCancellable(
      order({ channel: "DELIVERY", delivery: { status: "DISPATCHED" } }),
    ),
    false,
  );
  assert.equal(
    orderIsCancellable(
      order({ channel: "DELIVERY", delivery: { status: "DELIVERED" } }),
    ),
    false,
  );
  assert.equal(
    orderIsCancellable(
      order({
        channel: "DELIVERY",
        delivery: { status: "CANCELLED" },
        bill: { status: "PAYMENT_REQUESTED", paidCents: 100 },
      }),
    ),
    false,
  );
  assert.equal(
    orderIsCancellable(
      order({ status: "CANCELLED", delivery: { status: "CANCELLED" } }),
    ),
    false,
  );
  assert.equal(
    orderIsCancellable(
      order({ origin: "IFOOD", delivery: { status: "CANCELLED" } }),
    ),
    false,
  );
});

test("a sacola nasce dos itens ativos, com as escolhas e na assinatura da venda", () => {
  const lines = cartFromOrder(
    order({
      items: [
        {
          id: "i1",
          productId: "pizza",
          quantity: 1,
          unitPriceCents: 5200,
          status: "IN_PREPARATION",
          notes: null,
          product: { name: "Pizza Doce Grande" },
          modifiers: [
            {
              id: "m1",
              modifierId: "banoffee",
              groupNameSnapshot: "Sabores",
              nameSnapshot: "Banoffee",
              priceCents: 0,
              quantity: 1,
            },
            {
              id: "m2",
              modifierId: "abacaxi",
              groupNameSnapshot: "Sabores",
              nameSnapshot: "Abacaxi",
              priceCents: 5200,
              quantity: 1,
            },
          ],
        },
        {
          id: "i2",
          productId: "coca",
          quantity: 2,
          unitPriceCents: 1000,
          status: "IN_PREPARATION",
          notes: null,
          product: { name: "Coca-Cola" },
          modifiers: [],
        },
        {
          id: "i3",
          productId: "coca",
          quantity: 1,
          unitPriceCents: 1000,
          status: "IN_PREPARATION",
          notes: null,
          product: { name: "Coca-Cola" },
          modifiers: [],
        },
        {
          id: "i4",
          productId: "calzone",
          quantity: 1,
          unitPriceCents: 3000,
          status: "CANCELLED",
          notes: null,
          product: { name: "Calzone" },
          modifiers: [],
        },
      ],
    }),
  );
  assert.deepEqual(
    lines.map((line) => [line.id, line.name, line.quantity]),
    [
      // Mesma assinatura do servidor: escolhas ordenadas.
      ["pizza::abacaxix1|banoffeex1", "Pizza Doce Grande", 1],
      // Duas linhas do mesmo produto viram uma so, com a soma.
      ["coca", "Coca-Cola", 3],
    ],
  );
  assert.equal(lines[0].modifierSummary, "Banoffee · Abacaxi");
});

test("sugestao de cliente: 2 letras do nome ou 4 digitos do telefone", () => {
  assert.equal(suggestionTermIsUseful("M"), false);
  assert.equal(suggestionTermIsUseful("Ma"), true);
  assert.equal(suggestionTermIsUseful("159"), false);
  assert.equal(suggestionTermIsUseful("(15) 9"), false);
  assert.equal(suggestionTermIsUseful("(15) 99"), true);
});
