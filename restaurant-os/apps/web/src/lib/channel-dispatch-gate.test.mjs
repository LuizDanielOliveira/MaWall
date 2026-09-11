import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * "SAIU PARA ENTREGA" NO DETALHE — o portao, avaliado de verdade.
 *
 * Homologacao do iFood, 11/09/2026: os pedidos 6374, 6230 e 7936 (iFood,
 * entrega propria) levaram "Entregue ao salão" no passe e viraram DELIVERED sem
 * despacho nenhum. O detalhe escondia o botao por `order.status !==
 * "DELIVERED"`, e o despacho sumiu — o servidor sempre aceitou. Agora quem diz
 * "ja saiu" e a corrida ou o parceiro, nunca o DELIVERED local.
 */
registerTsxHooks();

const { canOfferChannelDispatch, channelOrderDispatched } = await import(
  "../components/orders/channel-dispatch-gate.ts"
);

const permitido = {
  authorityKnown: true,
  canDispatch: true,
  deliveredBy: "MERCHANT",
  preparationNotDue: false,
};

function pedido(over = {}) {
  return {
    origin: "IFOOD",
    channel: "DELIVERY",
    status: "READY",
    delivery: null,
    channelLink: { externalStatus: "CONFIRMED" },
    ...over,
  };
}

test("o pedido 6374: DELIVERED aqui, sem despacho, ainda mostra 'Saiu para entrega'", () => {
  assert.equal(
    canOfferChannelDispatch({ ...permitido, order: pedido({ status: "DELIVERED" }) }),
    true,
  );
  // Sem corrida e sem logistica lida: `deliveredBy` ausente conta como frota propria.
  assert.equal(
    canOfferChannelDispatch({
      ...permitido,
      deliveredBy: undefined,
      order: pedido({ status: "DELIVERED", channelLink: null }),
    }),
    true,
  );
});

test("ja saiu (corrida em rota ou entregue, parceiro despachou ou concluiu): sem botao", () => {
  const saidos = [
    pedido({ status: "DELIVERED", delivery: { status: "DISPATCHED" } }),
    pedido({ status: "DELIVERED", delivery: { status: "DELIVERED" } }),
    pedido({ status: "DELIVERED", channelLink: { externalStatus: "DISPATCHED" } }),
    pedido({ status: "DELIVERED", channelLink: { externalStatus: "CONCLUDED" } }),
  ];
  for (const order of saidos) {
    assert.equal(channelOrderDispatched(order), true);
    assert.equal(canOfferChannelDispatch({ ...permitido, order }), false);
  }
  assert.equal(channelOrderDispatched(pedido({ status: "DELIVERED" })), false);
});

test("as regras de antes continuam: iFood, entrega, frota propria, aceito, vivo, na hora, com autoridade", () => {
  const negados = [
    { ...permitido, order: pedido({ origin: "PUBLIC_LINK" }) },
    { ...permitido, order: pedido({ origin: "INTERNAL" }) },
    { ...permitido, order: pedido({ channel: "TAKEAWAY" }) },
    { ...permitido, order: pedido({ channel: "DINE_IN" }) },
    { ...permitido, deliveredBy: "IFOOD", order: pedido() },
    { ...permitido, order: pedido({ status: "DRAFT" }) },
    { ...permitido, order: pedido({ status: "CANCELLED" }) },
    { ...permitido, preparationNotDue: true, order: pedido() },
    { ...permitido, canDispatch: false, order: pedido() },
    { ...permitido, authorityKnown: false, order: pedido() },
  ];
  for (const input of negados) {
    assert.equal(canOfferChannelDispatch(input), false, JSON.stringify(input));
  }
  for (const status of ["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY"]) {
    assert.equal(
      canOfferChannelDispatch({ ...permitido, order: pedido({ status }) }),
      true,
      status,
    );
  }
});
