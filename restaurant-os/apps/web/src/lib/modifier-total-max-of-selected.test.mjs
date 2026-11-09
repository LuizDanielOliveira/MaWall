import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * PIZZA MEIA A MEIA NO PEDIDO MANUAL (07/11/2026).
 *
 * O pedido manual (Mesa, Balcao, Retirada, Entrega) mostrava e punha na sacola
 * a SOMA dos sabores: Alho e Oleo R$ 49 + Calabresa 2 R$ 59 = R$ 108. A casa
 * cobra so o sabor mais caro (R$ 59), como a loja online e o servidor
 * (`resolveModifiers`). Estes casos prendem a mesma regra na tela.
 */
const { getSelectedModifiersTotal } = loadComponent(
  "components/modifiers/modifiers.utils.ts",
  { "../../i18n": { default: { t: (key) => key } } },
);

const option = (id, priceCents, extra = {}) => ({
  id,
  name: id,
  priceCents,
  isActive: true,
  ...extra,
});
const group = (id, modifiers, extra = {}) => ({
  id,
  name: id,
  isActive: true,
  isRequired: true,
  minSelected: 1,
  maxSelected: 2,
  modifiers,
  ...extra,
});
const pick = (...ids) => ids.map((modifierId) => ({ modifierId, quantity: 1 }));

const sabores = group(
  "sabores",
  [option("alho", 4900), option("calabresa2", 5900), option("mussarela", 4990)],
  { pricingMode: "MAX_OF_SELECTED", builderRole: "HALVES" },
);

test("two flavors in a max-of-selected group cost only the priciest", () => {
  assert.equal(
    getSelectedModifiersTotal([sabores], pick("alho", "calabresa2")),
    5900,
  );
  assert.equal(getSelectedModifiersTotal([sabores], pick("alho")), 4900);
});

test("an additive group still sums every choice, next to the max group", () => {
  const borda = group(
    "borda",
    [option("catupiry", 1200), option("cheddar", 1000)],
    { pricingMode: "ADDITIVE", maxSelected: 2, isRequired: false },
  );
  assert.equal(
    getSelectedModifiersTotal(
      [sabores, borda],
      pick("alho", "calabresa2", "catupiry", "cheddar"),
    ),
    5900 + 1200 + 1000,
  );
});

test("a group without pricingMode keeps the old sum, quantity included", () => {
  const extras = group("extras", [option("bacon", 500)]);
  assert.equal(
    getSelectedModifiersTotal([extras], [{ modifierId: "bacon", quantity: 3 }]),
    1500,
  );
});

test("with a size group, the priciest half scales by the chosen size", () => {
  const tamanho = group(
    "tamanho",
    [
      option("grande", 0, { priceMultiplierBps: 10000 }),
      option("broto", 0, { priceMultiplierBps: 5000 }),
    ],
    { pricingMode: "ADDITIVE", builderRole: "SIZE", maxSelected: 1 },
  );
  assert.equal(
    getSelectedModifiersTotal(
      [sabores, tamanho],
      pick("broto", "alho", "calabresa2"),
      "HALF_AND_HALF",
    ),
    2950,
  );
  assert.equal(
    getSelectedModifiersTotal(
      [sabores, tamanho],
      pick("grande", "alho", "calabresa2"),
      "HALF_AND_HALF",
    ),
    5900,
  );
});

/*
 * O TAMANHO SO ESCALA NO MONTADOR EXPLICITO, como `builderConfiguration` do
 * servidor (revisao da Mesa, achado 21). O admin desliga o meio a meio da
 * pizza (builderKind volta a NONE) e deixa os grupos "Sabores" (HALVES) e
 * "Tamanho" (SIZE, 1,25x): o servidor cai no caminho legado e grava so o
 * sabor mais caro (R$ 59), e a tela cobrava o escalado (R$ 73,75).
 */
const tamanhoGrande = group(
  "tamanho",
  [option("media", 0, { priceMultiplierBps: 10000 }), option("gigante", 0, { priceMultiplierBps: 12500 })],
  { pricingMode: "ADDITIVE", builderRole: "SIZE", maxSelected: 1, minSelected: 1 },
);

test("produto NONE com metades e tamanho: o servidor nao escala, e a tela tambem nao", () => {
  const escolha = pick("gigante", "alho", "calabresa2");
  assert.equal(getSelectedModifiersTotal([sabores, tamanhoGrande], escolha, "NONE"), 5900);
  assert.equal(getSelectedModifiersTotal([sabores, tamanhoGrande], escolha, undefined), 5900);
  assert.equal(getSelectedModifiersTotal([sabores, tamanhoGrande], escolha, "HALF_AND_HALF"), 7375);
});

test("HALF_AND_HALF so com grupos sem papel e o caminho legado: sem escala", () => {
  const saboresSemPapel = group("sabores", [option("alho", 4900), option("calabresa2", 5900)], { pricingMode: "MAX_OF_SELECTED" });
  const tamanhoSemPapel = group("tamanho", [option("gigante", 0, { priceMultiplierBps: 12500 })], { pricingMode: "ADDITIVE", maxSelected: 1 });
  assert.equal(
    getSelectedModifiersTotal([saboresSemPapel, tamanhoSemPapel], pick("gigante", "alho", "calabresa2"), "HALF_AND_HALF"),
    5900,
  );
});

test("montador que o servidor nao aceita (dois tamanhos, multiplicador fora da faixa): sem escala", () => {
  const outroTamanho = group("tamanho2", [option("x", 0, { priceMultiplierBps: 15000 })], { pricingMode: "ADDITIVE", builderRole: "SIZE", maxSelected: 1 });
  assert.equal(
    getSelectedModifiersTotal([sabores, tamanhoGrande, outroTamanho], pick("gigante", "alho", "calabresa2"), "HALF_AND_HALF"),
    5900,
  );
  const foraDaFaixa = group("tamanho", [option("enorme", 0, { priceMultiplierBps: 200000 })], { pricingMode: "ADDITIVE", builderRole: "SIZE", maxSelected: 1 });
  assert.equal(
    getSelectedModifiersTotal([sabores, foraDaFaixa], pick("enorme", "alho", "calabresa2"), "HALF_AND_HALF"),
    5900,
  );
});
