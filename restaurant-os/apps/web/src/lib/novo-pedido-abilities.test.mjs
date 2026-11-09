import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * NOVO PEDIDO: O QUE CADA PESSOA PODE FAZER (W0, 08/11/2026).
 *
 * As mesmas decisoes dos manifestos (`lib/section-access.js`): entrega exige
 * `delivery.create` E a capacidade DELIVERY_ENABLED; "Cobrar agora" exige
 * `bill.payment.register` na Conta; mesa exige lancar e enviar no salao.
 */
const { novoPedidoAbilities } = loadComponent("features/novo-pedido/model/abilities.ts");

const caixa = [
  "order.view",
  "order.create",
  "product.view",
  "bill.view",
  "bill.payment.register",
];

test("caixa: abre, cobra agora; sem entrega nem mesa", () => {
  const can = novoPedidoAbilities({ permissions: caixa });
  assert.equal(can.open, true);
  assert.equal(can.receive, true);
  assert.equal(can.delivery, false);
  assert.equal(can.table, false);
  assert.equal(can.outOfRange, false);
});

test("atendente sem `bill.payment.register`: o Cobrar agora some", () => {
  const can = novoPedidoAbilities({ permissions: ["order.view", "order.create", "product.view"] });
  assert.equal(can.open, true);
  assert.equal(can.receive, false);
});

test("Cobrar agora exige so o que o servidor cobra: `bill.payment.register` (sem `bill.view`, como o Vender)", () => {
  const can = novoPedidoAbilities({ permissions: ["order.view", "order.create", "product.view", "bill.payment.register"] });
  assert.equal(can.receive, true, "a permissao que o POST /bills/:id/payments cobra nao bastou");
  assert.equal(novoPedidoAbilities({ permissions: ["order.view", "order.create", "product.view", "bill.view"] }).receive, false);
});

test("entrega so com a permissao E a capacidade de entregas ligada", () => {
  const permissions = [...caixa, "delivery.create", "delivery.view"];
  assert.equal(novoPedidoAbilities({ permissions }).delivery, false);
  assert.equal(
    novoPedidoAbilities({ permissions, releaseCapabilities: { DELIVERY_ENABLED: true } }).delivery,
    true,
  );
  assert.equal(
    novoPedidoAbilities({ permissions: caixa, releaseCapabilities: { DELIVERY_ENABLED: true } }).delivery,
    false,
  );
});

test("mesa: lancar, por item e enviar no salao, e ver as mesas", () => {
  const permissions = [
    ...caixa,
    "floor_map.view",
    "table.view",
    "order.item.add",
    "order.send_to_kitchen",
    "table.session.open",
  ];
  const can = novoPedidoAbilities({ permissions });
  assert.equal(can.table, true);
  assert.equal(can.tableOpen, true);
  assert.equal(can.tableReopen, false);
});

test("sem `order.create` nada abre", () => {
  assert.equal(novoPedidoAbilities({ permissions: ["order.view", "product.view"] }).open, false);
});

test("S3: a chave propria de liberar fora do raio e lida a parte da regra de antes", () => {
  const base = ["order.view", "order.create", "product.view"];
  const manager = novoPedidoAbilities({ permissions: [...base, "delivery.config.manage"] });
  assert.equal(manager.outOfRange, true);
  assert.equal(manager.outOfRangeServer, false);
  const keyed = novoPedidoAbilities({ permissions: [...base, "delivery.out_of_range"] });
  assert.equal(keyed.outOfRange, false);
  assert.equal(keyed.outOfRangeServer, true);
});
