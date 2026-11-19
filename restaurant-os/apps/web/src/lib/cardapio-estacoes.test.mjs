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

const { defaultStationOf, makeDefaultPlan, NO_STATION, pickDefault, productsByStation, sortStations } = await import(
  "../features/cardapio/model/estacoes.ts"
);
const { newCategoryStores, orderPatches, toggleStore } = await import("../features/cardapio/model/categorias.ts");

function station(overrides) {
  return { name: "Cozinha", type: "KITCHEN", isActive: true, sortOrder: 1, ...overrides };
}

test("ordem das estacoes: sortOrder, depois nome em bytes, depois id", () => {
  const list = [
    station({ id: "b", name: "bar", sortOrder: 2 }),
    station({ id: "z", name: "Zeta", sortOrder: 1 }),
    station({ id: "a", name: "Alfa", sortOrder: 1 }),
    station({ id: "c", name: "Alfa", sortOrder: 1 }),
  ];
  assert.deepEqual(sortStations(list).map((item) => item.id), ["a", "c", "z", "b"]);
});

test("padrao: primeira cozinha ativa; sem cozinha, a primeira ativa; marcada pelo servidor vale mais", () => {
  const bar = station({ id: "bar", name: "Bar", type: "BAR", sortOrder: 0 });
  const forno = station({ id: "forno", name: "Forno", sortOrder: 3 });
  const cozinha = station({ id: "coz", name: "Cozinha", sortOrder: 2 });
  assert.equal(pickDefault([bar, forno, cozinha]).id, "coz");
  assert.equal(pickDefault([bar, { ...cozinha, isActive: false }]).id, "bar");
  assert.equal(pickDefault([{ ...bar, isActive: false }]), null);
  assert.equal(defaultStationOf([{ ...bar, isDefault: false }, { ...forno, isDefault: true }, { ...cozinha, isDefault: false }]).id, "forno");
});

test("Tornar padrao so quando um PATCH basta, e com o motivo quando nao", () => {
  const coz = station({ id: "coz", name: "Cozinha", sortOrder: 2 });
  const forno = station({ id: "forno", name: "Forno", sortOrder: 5 });
  const bar = station({ id: "bar", name: "Bar", type: "BAR", sortOrder: 9 });
  const off = station({ id: "off", name: "Velha", sortOrder: 7, isActive: false });
  const all = [coz, forno, bar, off];
  assert.deepEqual(makeDefaultPlan(all, "forno"), { ok: true, sortOrder: 1 });
  assert.deepEqual(makeDefaultPlan(all, "coz"), { ok: false, reason: "already" });
  assert.deepEqual(makeDefaultPlan(all, "bar"), { ok: false, reason: "notKitchen" });
  assert.deepEqual(makeDefaultPlan(all, "off"), { ok: false, reason: "inactive" });
  // A menor cozinha ja esta em 0: o alvo teria de ir a -1, que o servidor recusa.
  assert.deepEqual(makeDefaultPlan([{ ...coz, sortOrder: 0 }, forno], "forno"), { ok: false, reason: "noRoom" });
});

test("o que cada estacao recebe: sem estacao ou com estacao que sumiu vai para a coluna sem", () => {
  const stations = [station({ id: "coz" }), station({ id: "bar", type: "BAR" })];
  const products = [
    { id: "p1", type: "SIMPLE", kitchenStationId: "coz" },
    { id: "p2", type: "SIMPLE", kitchenStationId: null },
    { id: "p3", type: "SIMPLE", kitchenStationId: "sumiu" },
    { id: "p4", type: "SERVICE", kitchenStationId: null },
    { id: "p5", type: "SIMPLE", kitchenStationId: "bar" },
  ];
  const map = productsByStation(products, stations);
  assert.deepEqual(map.get("coz").map((item) => item.id), ["p1"]);
  assert.deepEqual(map.get("bar").map((item) => item.id), ["p5"]);
  assert.deepEqual(map.get(NO_STATION).map((item) => item.id), ["p2", "p3"], "servico nao passa pela cozinha");
});

test("categoria: trocar com a vizinha = 2 PATCH; empate renumera so quem muda", () => {
  const cats = [
    { id: "a", name: "Pizzas", sortOrder: 1 },
    { id: "b", name: "Bebidas", sortOrder: 4 },
    { id: "c", name: "Doces", sortOrder: 9 },
  ];
  assert.deepEqual(orderPatches(cats, 1, -1), [
    { id: "b", before: 4, sortOrder: 1 },
    { id: "a", before: 1, sortOrder: 4 },
  ]);
  assert.deepEqual(orderPatches(cats, 0, -1), [], "a primeira nao sobe");
  const tied = [
    { id: "a", name: "A", sortOrder: 0 },
    { id: "b", name: "B", sortOrder: 0 },
    { id: "c", name: "C", sortOrder: 0 },
  ];
  assert.deepEqual(orderPatches(tied, 0, 1), [
    { id: "b", before: 0, sortOrder: 1 },
    { id: "a", before: 0, sortOrder: 2 },
    { id: "c", before: 0, sortOrder: 3 },
  ]);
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
