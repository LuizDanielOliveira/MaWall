import assert from "node:assert/strict";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * ATE ONDE O PASSE LEVA UM PEDIDO — a tabela da tela, linha a linha. Espelho de
 * `services/api/src/kitchen/pass-release-policy.spec.ts`.
 *
 * Origem: homologacao do iFood, 11/09/2026. O pedido 6374 (iFood, entrega
 * propria) levou "Entregue ao salão" no passe, virou DELIVERED e o "Saiu para
 * entrega" sumiu. A regra do dono: pedido do iFood e pedido de entrega da loja
 * publica param em PRONTO; o salao continua como sempre.
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const {
  passReleaseConcludes,
  passReleaseLabelKey,
  passReleaseOf,
  ticketPassRelease,
} = await import("../kds/kds-pass-release.ts");
const { getPrimaryTicketAction } = await import(
  "../components/production/production.utils.ts"
);
await initPtBrI18n();

const casos = [
  ["iFood entrega propria (o pedido 6374)", { origin: "IFOOD", channel: "DELIVERY" }, "awaitDispatch", false],
  ["iFood entrega propria declarada", { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" }, "awaitDispatch", false],
  ["iFood com entrega do iFood", { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" }, "awaitCourier", false],
  ["iFood retirada", { origin: "IFOOD", channel: "TAKEAWAY" }, "awaitPartner", false],
  ["iFood consumo no local", { origin: "IFOOD", channel: "DINE_IN" }, "awaitPartner", false],
  ["loja publica entrega com corrida pendente", { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "PENDING" }, "awaitDispatch", false],
  ["loja publica entrega com corrida em rota", { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "DISPATCHED" }, "awaitDispatch", false],
  ["loja publica entrega sem corrida", { origin: "PUBLIC_LINK", channel: "DELIVERY" }, "customerHandoff", true],
  ["loja publica entrega com corrida CANCELADA", { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "CANCELLED" }, "customerHandoff", true],
  ["loja publica retirada", { origin: "PUBLIC_LINK", channel: "TAKEAWAY" }, "customerPickup", true],
  ["mesa do salao", { origin: "INTERNAL", channel: "DINE_IN" }, "floor", true],
  ["balcao", { origin: "INTERNAL", channel: "COUNTER" }, "floor", true],
  ["entrega interna (fora da regra do dono)", { origin: "INTERNAL", channel: "DELIVERY", deliveryStatus: "PENDING" }, "floor", true],
  ["ticket sem pedido na resposta", {}, "floor", true],
];

test("a tabela do passe, linha a linha", () => {
  for (const [caso, input, esperado, conclui] of casos) {
    assert.equal(passReleaseOf(input), esperado, caso);
    assert.equal(passReleaseConcludes(esperado), conclui, caso);
  }
});

test("o ticket cru decide: corrida e quem entrega vem do pedido na resposta", () => {
  assert.equal(
    ticketPassRelease({
      order: { origin: "IFOOD", channel: "DELIVERY", channelLink: { deliveredBy: "IFOOD" } },
    }),
    "awaitCourier",
  );
  assert.equal(
    ticketPassRelease({
      order: { origin: "PUBLIC_LINK", channel: "DELIVERY", delivery: { status: "ASSIGNED" } },
    }),
    "awaitDispatch",
  );
  assert.equal(ticketPassRelease({ order: undefined }), "floor");
  assert.equal(ticketPassRelease(undefined), "floor");
});

test("rotulos: o salao segue 'Entregue ao salão' no cartao e 'Liberar para o salão' no Passe", () => {
  assert.equal(passReleaseLabelKey("floor"), "kds.card.deliver");
  assert.equal(passReleaseLabelKey("floor", "pass"), "kds.pass.release");
  assert.equal(passReleaseLabelKey("customerPickup", "pass"), "kds.card.pickedUp");
  assert.equal(passReleaseLabelKey("customerHandoff"), "kds.card.handedOff");
  assert.equal(passReleaseLabelKey("awaitDispatch"), "kds.card.awaitDispatch");
  assert.equal(passReleaseLabelKey("awaitCourier"), "kds.card.awaitCourier");
  assert.equal(passReleaseLabelKey("awaitPartner"), "kds.card.awaitPartner");
});

test("o quadro legado de producao tambem nao oferece entrega para pedido de canal", () => {
  const t = (key) => key;
  const pronto = (order) => ({ id: "t-1", status: "READY", order });
  assert.equal(
    getPrimaryTicketAction(t, pronto({ origin: "IFOOD", channel: "DELIVERY" })),
    null,
  );
  assert.equal(
    getPrimaryTicketAction(
      t,
      pronto({ origin: "PUBLIC_LINK", channel: "DELIVERY", delivery: { status: "PENDING" } }),
    ),
    null,
  );
  assert.deepEqual(
    getPrimaryTicketAction(t, pronto({ origin: "INTERNAL", channel: "DINE_IN" })),
    { id: "deliver", label: "kds.actions.deliver" },
  );
});

test("as chaves novas existem nos dois catalogos", () => {
  const ptBR = readCatalogSource("pt-BR");
  const enUS = readCatalogSource("en-US");
  assert.match(ptBR, /pickedUp: "Retirado pelo cliente"/);
  assert.match(ptBR, /handedOff: "Entregue ao cliente"/);
  assert.match(ptBR, /awaitDispatch: "Pronto · aguardando despacho"/);
  assert.match(ptBR, /awaitCourier: "Pronto · o entregador do iFood coleta"/);
  assert.match(ptBR, /awaitPartner: "Pronto · o iFood conclui"/);
  for (const catalog of [ptBR, enUS]) {
    for (const key of ["pickedUp:", "handedOff:", "awaitDispatch:", "awaitCourier:", "awaitPartner:", "channelOrder:"]) {
      assert.ok(catalog.includes(key), `catalogo tem ${key}`);
    }
  }
});
