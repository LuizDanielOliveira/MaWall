import assert from "node:assert/strict";
import test from "node:test";
import { productIsSellable } from "../components/orders/direct-cart.js";
import { stationBlocksSale } from "./product-station-sale.js";

/**
 * Vender, Pedido novo, garcom e mesa leem esta resposta. Cada caso espelha o que
 * `services/api/src/products/sale-availability.ts` faz com o mesmo produto: o que
 * aparece oferecido nao pode ser recusado depois por praca.
 */
const OWN = { type: "SIMPLE", kitchenStationId: "st-1" };
const FALLBACK = { id: "st-9", name: "Cozinha" };

test("praca propria ativa vende", () => {
  assert.equal(
    stationBlocksSale({ ...OWN, kitchenStation: { isActive: true } }),
    false,
  );
});

test("praca propria inativa trava, inclusive na Rua e no servico", () => {
  const product = { ...OWN, kitchenStation: { isActive: false } };
  assert.equal(stationBlocksSale(product), true);
  assert.equal(stationBlocksSale(product, { streetSale: true }), true);
  assert.equal(stationBlocksSale({ ...product, type: "SERVICE" }), true);
});

test("sem praca vende quando o servidor informa a padrao", () => {
  assert.equal(
    stationBlocksSale({
      type: "SIMPLE",
      kitchenStationId: null,
      fallbackStation: FALLBACK,
    }),
    false,
  );
});

test("sem praca e sem nenhuma ativa na filial trava, menos na Rua e no servico", () => {
  const product = {
    type: "SIMPLE",
    kitchenStationId: null,
    fallbackStation: null,
  };
  assert.equal(stationBlocksSale(product), true);
  assert.equal(stationBlocksSale(product, { streetSale: true }), false);
  assert.equal(stationBlocksSale({ ...product, type: "SERVICE" }), false);
});

test("quem nao informou nada nao e escondido: o servidor decide no envio", () => {
  assert.equal(
    stationBlocksSale({ type: "SIMPLE", kitchenStationId: null }),
    false,
  );
});

test("a venda direta usa a mesma resposta", () => {
  const onSale = { ...OWN, isActive: true, isAvailable: true };
  assert.equal(productIsSellable(onSale), true);
  assert.equal(
    productIsSellable({ ...onSale, kitchenStation: { isActive: false } }),
    false,
  );
  assert.equal(
    productIsSellable(
      { ...onSale, kitchenStationId: null, fallbackStation: null },
      { streetSale: true },
    ),
    true,
  );
  assert.equal(
    productIsSellable({
      ...onSale,
      kitchenStationId: null,
      fallbackStation: null,
    }),
    false,
  );
});
