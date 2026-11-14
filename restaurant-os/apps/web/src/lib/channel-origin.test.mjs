import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptanceSlaSecondsOf,
  isMarketplaceOrigin,
  isPartnerDelivery,
  NINETYNINE_FOOD_ACCEPTANCE_SLA_SECONDS,
  kdsPartnerTranslator,
  originQueryOf,
  partnerTranslator,
} from "./channel-origin.js";

/*
 * Este arquivo e AVALIADO, nao lido: e ele que sustenta os contratos de texto
 * que passaram a dizer `isMarketplaceOrigin(order.origin)` onde diziam
 * `order.origin === "IFOOD"`. Se alguem tirar o iFood daqui, o botao de
 * despacho, o prazo de aceite e a proibicao de cancelar localmente somem para
 * o iFood — e e este teste que precisa cair primeiro.
 */

test("para o iFood, 'e de marketplace?' responde o que `origin === \"IFOOD\"` respondia", () => {
  assert.equal(isMarketplaceOrigin("IFOOD"), true);
  for (const origin of ["INTERNAL", "PUBLIC_LINK", null, undefined, "", "ifood"]) {
    assert.equal(isMarketplaceOrigin(origin), false, String(origin));
  }
});

test("a 99Food entra como marketplace", () => {
  assert.equal(isMarketplaceOrigin("NINETYNINE_FOOD"), true);
});

test("para o iFood, 'a entrega e do parceiro?' responde o que `deliveredBy === \"IFOOD\"` respondia", () => {
  assert.equal(isPartnerDelivery("IFOOD"), true);
  // Ausente e frota da loja continuam sendo entrega PROPRIA.
  for (const deliveredBy of ["MERCHANT", null, undefined, "", "ifood"]) {
    assert.equal(isPartnerDelivery(deliveredBy), false, String(deliveredBy));
  }
  assert.equal(isPartnerDelivery("99FOOD"), true);
});

test("o prazo de aceite do iFood continua o que quem chama passa; so a 99Food troca", () => {
  const ifoodSla = 8 * 60;
  for (const origin of ["IFOOD", "PUBLIC_LINK", "INTERNAL", null, undefined]) {
    assert.equal(acceptanceSlaSecondsOf(origin, ifoodSla), ifoodSla, String(origin));
  }
  // O backend pode mandar outro prazo para o iFood: ele e respeitado.
  assert.equal(acceptanceSlaSecondsOf("IFOOD", 600), 600);
  assert.equal(NINETYNINE_FOOD_ACCEPTANCE_SLA_SECONDS, 5 * 60);
  assert.equal(acceptanceSlaSecondsOf("NINETYNINE_FOOD", ifoodSla), 300);
});

test("fora da 99Food o tradutor e o PROPRIO `t`; na 99Food o texto troca so o nome do parceiro", () => {
  const t = (key, options) =>
    key === "obj" ? { a: 1 } : `iFood avisado — ${key}${options?.n ?? ""}. Taxas do iFood`;
  for (const origin of ["IFOOD", "INTERNAL", "PUBLIC_LINK", null, undefined]) {
    assert.equal(partnerTranslator(t, origin), t, String(origin));
  }
  const ninety = partnerTranslator(t, "NINETYNINE_FOOD");
  assert.equal(ninety("x", { n: 2 }), "99Food avisado — x2. Taxas do 99Food");
  assert.deepEqual(ninety("obj"), { a: 1 });
});

test("o filtro de origem so manda o grupo de apps quando ligado; sem ele, a consulta de sempre", () => {
  assert.deepEqual(originQueryOf("ALL", true), {});
  assert.deepEqual(originQueryOf("IFOOD", false), { origin: "IFOOD" });
  assert.deepEqual(originQueryOf("PUBLIC_LINK", true), { origin: "PUBLIC_LINK" });
  assert.deepEqual(originQueryOf("INTERNAL", true), { origin: "INTERNAL" });
  assert.deepEqual(originQueryOf("IFOOD", true), {
    origin: "IFOOD",
    originGroup: "MARKETPLACE",
  });
});

test("na cozinha, so a fonte 99Food troca o nome do parceiro", () => {
  const t = (key) => `iFood ${key}`;
  for (const source of ["ifood", "internal", "publicLink", undefined]) {
    assert.equal(kdsPartnerTranslator(t, source), t, String(source));
  }
  assert.equal(kdsPartnerTranslator(t, "ninetyNineFood")("x"), "99Food x");
});
