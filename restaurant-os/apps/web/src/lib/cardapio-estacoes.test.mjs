import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * CARDAPIO NOVO, ONDA 7: AS REGRAS PURAS de Producao e Categorias.
 * - a padrao e a primeira COZINHA ativa por (sortOrder, nome em bytes, id),
 *   a mesma conta do servidor (products/sale-availability.ts);
 * - "Tornar padrao" so quando UM PATCH de ordem basta (alvo cozinha ativa;
 *   menor das outras cozinhas ativas - 1, sem ir abaixo de 0);
 * - produto sem estacao (ou com estacao que sumiu) cai na coluna "sem";
 * - categoria: trocar com a vizinha = 2 PATCH; empate renumera; a ultima
 *   loja nao sai; categoria nova nasce na marca ativa.
 */
registerTsxHooks();

const { newCategoryStores, orderPatches, toggleStore } = await import("../features/cardapio/model/categorias.ts");

test("categoria: trocar com a vizinha = 2 PATCH; empate renumera so quem muda", () => {
  const cats = [
    { id: "a", name: "Pizzas", sortOrder: 1 },
    { id: "b", name: "Bebidas", sortOrder: 4 },
    { id: "c", name: "Doces", sortOrder: 9 },
  ];
  assert.deepEqual(orderPatches(cats, cats, 1, -1), [
    { id: "b", before: 4, sortOrder: 1 },
    { id: "a", before: 1, sortOrder: 4 },
  ]);
  assert.deepEqual(orderPatches(cats, cats, 0, -1), [], "a primeira nao sobe");
  const tied = [
    { id: "a", name: "A", sortOrder: 0 },
    { id: "b", name: "B", sortOrder: 0 },
    { id: "c", name: "C", sortOrder: 0 },
  ];
  assert.deepEqual(orderPatches(tied, tied, 0, 1), [
    { id: "b", before: 0, sortOrder: 1 },
    { id: "a", before: 0, sortOrder: 2 },
    { id: "c", before: 0, sortOrder: 3 },
  ]);
});

/** A ordem que o cliente de cada loja ve depois dos PATCH. */
function orderAfter(all, patches, inStore) {
  const next = new Map(patches.map((patch) => [patch.id, patch.sortOrder]));
  return all
    .map((category) => ({ ...category, sortOrder: next.get(category.id) ?? category.sortOrder }))
    .filter(inStore)
    .sort((left, right) => left.sortOrder - right.sortOrder || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .map((category) => category.id);
}

test("categoria: a ordem e calculada sobre a lista CRUA; a outra loja nao muda de ordem (duas lojas, empate em 0)", () => {
  // Principal: m1, s1, m2, s2, m3 (todas em 0, desempate pelo nome). Marca Sabor: s1, s2 (e as compartilhadas).
  const all = [
    { id: "m1", name: "A Lanches", sortOrder: 0, store: "main" },
    { id: "s1", name: "B Pizzas", sortOrder: 0, store: "both" },
    { id: "m2", name: "C Porcoes", sortOrder: 0, store: "main" },
    { id: "s2", name: "D Doces", sortOrder: 0, store: "both" },
    { id: "m3", name: "E Bebidas", sortOrder: 0, store: "main" },
  ];
  const sabor = all.filter((category) => category.store === "both");
  const inMain = () => true;
  const inSabor = (category) => category.store === "both";
  // Na lente da Sabor, subir "D Doces" (posicao 1) acima de "B Pizzas".
  const patches = orderPatches(all, sabor, 1, -1);
  assert.deepEqual(orderAfter(all, patches, inSabor), ["s2", "s1"], "a troca pedida aconteceu na Sabor");
  assert.deepEqual(
    orderAfter(all, patches, inMain),
    ["m1", "s2", "m2", "s1", "m3"],
    "na principal so as duas trocaram de lugar; m1, m2 e m3 ficaram onde estavam",
  );
  assert.ok(patches.every((patch) => patch.before !== patch.sortOrder), "so vai quem muda");

  // Sem empate: troca entre vizinhas visiveis distantes na lista crua (2 e 4) = 2 PATCH; a 3 nao se mexe.
  const spaced = [
    { id: "m1", name: "A", sortOrder: 1, store: "main" },
    { id: "s1", name: "B", sortOrder: 2, store: "both" },
    { id: "m2", name: "C", sortOrder: 3, store: "main" },
    { id: "s2", name: "D", sortOrder: 4, store: "both" },
  ];
  const swap = orderPatches(spaced, spaced.filter(inSabor), 0, 1);
  assert.deepEqual(swap, [
    { id: "s1", before: 2, sortOrder: 4 },
    { id: "s2", before: 4, sortOrder: 2 },
  ]);
  assert.deepEqual(orderAfter(spaced, swap, inMain), ["m1", "s2", "m2", "s1"]);
});

test("lojas da categoria: a ultima nao sai; principal por mainStoreHidden, marca por brandIds", () => {
  const brands = [{ id: "none" }, { id: "sushi" }, { id: "burger" }];
  const both = { brands: [{ brandId: "sushi" }], mainStoreHidden: false };
  assert.deepEqual(toggleStore(both, "none", brands), { brandIds: ["sushi"], mainStoreHidden: true });
  assert.deepEqual(toggleStore(both, "burger", brands), { brandIds: ["sushi", "burger"], mainStoreHidden: false });
  const onlySushi = { brands: [{ brandId: "sushi" }], mainStoreHidden: true };
  assert.equal(toggleStore(onlySushi, "sushi", brands), null, "a ultima loja nao sai");
  assert.deepEqual(toggleStore(onlySushi, "none", brands), { brandIds: ["sushi"], mainStoreHidden: false });
});

test("categoria nova nasce na marca ativa; em todas, em todas as lojas", () => {
  const brands = [{ id: "none" }, { id: "sushi" }, { id: "burger" }];
  assert.deepEqual(newCategoryStores(null, brands), { brandIds: ["sushi", "burger"], mainStoreHidden: false });
  assert.deepEqual(newCategoryStores("none", brands), { brandIds: [], mainStoreHidden: false });
  assert.deepEqual(newCategoryStores("sushi", brands), { brandIds: ["sushi"], mainStoreHidden: true });
});
