import assert from "node:assert/strict";
import test from "node:test";
import { reconcilePublicCapabilities } from "./public-capabilities.ts";

test("nenhuma modalidade deixa cardapio legivel sem inventar retirada", () => {
  const result = reconcilePublicCapabilities({
    store: {
      fulfillment: { pickup: false, delivery: false },
      capabilities: { coupon: false, addressMap: false },
    },
    fulfillment: "PICKUP",
  });

  assert.equal(result.orderingEnabled, false);
  assert.equal(result.fulfillmentAvailable, false);
  assert.equal(result.nextFulfillment, null);
});

test("revogacao troca somente para modalidade ainda autorizada", () => {
  const result = reconcilePublicCapabilities({
    store: {
      fulfillment: { pickup: true, delivery: false },
      capabilities: { coupon: true, addressMap: false },
    },
    fulfillment: "DELIVERY",
  });

  assert.equal(result.nextFulfillment, "PICKUP");
  assert.equal(result.fulfillmentAvailable, false);
});

test("cupom automatico e PIN antigo sao revogados pelo snapshot novo", () => {
  const result = reconcilePublicCapabilities({
    store: {
      fulfillment: { pickup: false, delivery: true },
      capabilities: { coupon: false, addressMap: false },
    },
    fulfillment: "DELIVERY",
    quoteCouponApplied: true,
    quotePrecisionSource: "PIN_CONFIRMED",
  });

  assert.equal(result.couponRevoked, true);
  assert.equal(result.mapRevoked, true);
});

test("endereco geocodificado sem cupom continua valido com opcionais off", () => {
  const result = reconcilePublicCapabilities({
    store: {
      fulfillment: { pickup: false, delivery: true },
      capabilities: { coupon: false, addressMap: false },
    },
    fulfillment: "DELIVERY",
    quotePrecisionSource: "GEOCODE",
  });

  assert.equal(result.couponRevoked, false);
  assert.equal(result.mapRevoked, false);
});
