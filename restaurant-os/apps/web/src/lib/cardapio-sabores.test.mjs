import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * CARDAPIO NOVO, ONDA 8: A REGRA SABOR x TAMANHO contra os dados reais
 * reduzidos (Caserita, cardapio publico de 19/11): "Pizza Tradicional
 * Grande" com o grupo de METADES e "Pequena" com o grupo de escolha unica,
 * os dois de preco 0, mais "Massa e borda" (que fica de fora: tem opcao de
 * preco 0). Os sabores casam pelo nome sem acento; "Alho" (so na grande) e
 * "Alho e oleo" (so na pequena) contam como "so num tamanho". Com grupo de
 * tamanho explicito a celula e a conta do tamanho. A conta dos dois sabores
 * e o mais caro.
 */
registerTsxHooks();

const { cellPrice, flavorFamilies, halvesColumn, halvesTotal, pausedCount, sameFamily, shortLabels } = await import(
  "../features/cardapio/model/sabores.ts"
);
const { priceGroupOf } = await import("../features/cardapio/model/venda.ts");

function option(id, groupId, name, priceCents, extra = {}) {
  return { id, modifierGroupId: groupId, name, priceCents, isActive: true, sortOrder: 0, description: null, ...extra };
}

function group(id, name, role, modifiers, rules = {}) {
  return {
    id,
    name,
    builderRole: role,
    pricingMode: role === "HALVES" ? "MAX_OF_SELECTED" : "ADDITIVE",
    minSelected: 1,
    maxSelected: role === "HALVES" ? 2 : 1,
    isRequired: true,
    isActive: true,
    sortOrder: 0,
    modifiers,
    ...rules,
  };
}

const grande = group("g-grande", "Sabores tradicionais (grande)", "HALVES", [
  option("o1", "g-grande", "Abobrinha", 6290),
  option("o2", "g-grande", "Alemanha", 6290),
  option("o3", "g-grande", "Alho", 6090),
  option("o4", "g-grande", "Alho Poró", 4800, { isActive: false }),
  option("o5", "g-grande", "Calabresa Acebolada", 6390),
]);
const pequena = group("g-pequena", "Sabores tradicionais (pequena)", "STANDARD", [
  option("p1", "g-pequena", "Abobrinha", 3900),
  option("p2", "g-pequena", "Alemanha", 4700),
  option("p3", "g-pequena", "Alho e óleo", 3400),
  option("p4", "g-pequena", "calabresa  acebolada", 4500),
]);
const massa = group("g-massa", "Massa e borda", "STANDARD", [
  option("m1", "g-massa", "Massa Tradicional + Borda Tradicional", 0),
  option("m2", "g-massa", "Massa Tradicional + Borda Cheddar Cremoso", 1500),
]);
const groupsById = new Map([grande, pequena, massa].map((item) => [item.id, item]));
const category = { id: "cat-trad", name: "Pizzas Tradicionais", sortOrder: 1, isActive: true };

function product(id, name, groups, extra = {}) {
  return {
    id,
    name,
    priceCents: 0,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    categoryId: category.id,
    category,
    modifierGroups: groups.map((item, index) => ({ modifierGroupId: item.id, modifierGroup: { id: item.id }, sortOrder: index })),
    ...extra,
  };
}

const products = [
  product("pz-p", "Pizza Tradicional Pequena (4 pedaços)", [pequena, massa], { sortOrder: 2 }),
  product("pz-g", "Pizza Tradicional Grande (8 pedaços) - 1 ou 2 sabores", [grande, massa], { sortOrder: 1, builderKind: "HALF_AND_HALF" }),
  product("refri", "Refrigerante", [], { priceCents: 700, categoryId: "bebidas", category: null }),
];

test("a familia junta Grande e Pequena da mesma categoria, na ordem da vitrine, sem Massa e borda", () => {
  const [family] = flavorFamilies(products, groupsById);
  assert.equal(flavorFamilies(products, groupsById).length, 1);
  assert.equal(family.label, "Pizzas Tradicionais");
  assert.equal(family.mode, "products");
  assert.deepEqual(family.columns.map((column) => column.groupId), ["g-grande", "g-pequena"]);
  assert.deepEqual(family.columns.map((column) => column.label), ["Grande (8 pedaços) - 1 ou 2 sabores", "Pequena (4 pedaços)"]);
  assert.ok(!family.rows.some((row) => row.name.startsWith("Massa")), "Massa e borda nao e sabor");
});

test("sabores casam pelo nome sem acento e sem espaco a mais; os de um tamanho so sao contados", () => {
  const [family] = flavorFamilies(products, groupsById);
  const byName = new Map(family.rows.map((row) => [row.key, row]));
  assert.deepEqual(byName.get("calabresa acebolada").cells.map((cell) => cell?.option.priceCents ?? null), [6390, 4500]);
  assert.deepEqual(byName.get("alho").cells.map((cell) => cell?.option.id ?? null), ["o3", null]);
  assert.deepEqual(byName.get("alho e oleo").cells.map((cell) => cell?.option.id ?? null), [null, "p3"]);
  // Alho, Alho Poro (so na grande) e Alho e oleo (so na pequena).
  assert.equal(family.onlyOneSize, 3);
  assert.equal(pausedCount(family), 1, "Alho Poro pausado em todos os tamanhos");
  assert.equal(byName.get("alho poro").active, false);
});

test("a conta dos dois sabores usa a coluna de metades e cobra o mais caro", () => {
  const [family] = flavorFamilies(products, groupsById);
  const rows = [family.rows.find((row) => row.key === "abobrinha"), family.rows.find((row) => row.key === "calabresa acebolada")];
  const column = halvesColumn(family, rows, groupsById);
  assert.equal(family.columns[column].groupId, "g-grande");
  const prices = rows.map((row) => cellPrice(family, column, row.cells[column]));
  assert.deepEqual(prices, [6290, 6390]);
  assert.equal(halvesTotal(prices), 6390);
});

test("com grupo de tamanho explicito, a celula e base + tamanho + sabor escalado (so leitura)", () => {
  const sabores = group("g-s", "Sabores", "HALVES", [option("s1", "g-s", "Margherita", 1800)]);
  const tamanho = group("g-t", "Tamanho", "SIZE", [
    option("t1", "g-t", "Media", 0, { priceMultiplierBps: 10000, sortOrder: 1 }),
    option("t2", "g-t", "Grande", 500, { priceMultiplierBps: 16000, sortOrder: 2 }),
  ]);
  const map = new Map([sabores, tamanho].map((item) => [item.id, item]));
  const [family] = flavorFamilies([product("pz", "Pizza montada", [sabores, tamanho])], map);
  assert.equal(family.mode, "size");
  assert.deepEqual(family.columns.map((column) => column.label), ["Media", "Grande"]);
  const row = family.rows[0];
  assert.deepEqual([0, 1].map((index) => cellPrice(family, index, row.cells[index])), [1800, 500 + 2880]);
});

test("produtos da mesma categoria sem sabor em comum nao sao tamanhos: viram familias separadas", () => {
  const calzones = { id: "cat-calz", name: "Calzones", sortOrder: 2, isActive: true };
  const trad = group("g-ct", "Sabores calzone tradicional", "STANDARD", [option("ct1", "g-ct", "Abobrinha", 5800)]);
  const doce = group("g-cd", "Sabores calzone doce", "STANDARD", [option("cd1", "g-cd", "Brigadeiro", 5300)]);
  const map = new Map([trad, doce].map((item) => [item.id, item]));
  const families = flavorFamilies(
    [
      product("c-t", "Calzone Tradicional", [trad], { categoryId: calzones.id, category: calzones, sortOrder: 1 }),
      product("c-d", "Calzone Doce", [doce], { categoryId: calzones.id, category: calzones, sortOrder: 2 }),
    ],
    map,
  );
  assert.deepEqual(families.map((family) => family.label), ["Calzone Tradicional", "Calzone Doce"]);
  assert.ok(families.every((family) => family.onlyOneSize === 0), "sem aviso falso de tamanho");
});

test("um sabor so em comum nao junta tamanhos: Calzone e Pizza Grande da mesma categoria ficam separados", () => {
  const pizzasCat = { id: "cat-pz", name: "Pizzas", sortOrder: 1, isActive: true };
  const pizzaG = group("g-pg", "Sabores grande", "HALVES", [
    option("a1", "g-pg", "Calabresa", 6000),
    option("a2", "g-pg", "Mussarela", 5800),
    option("a3", "g-pg", "Portuguesa", 6200),
    option("a4", "g-pg", "Frango", 6100),
  ]);
  const calzone = group("g-cz", "Recheios do calzone", "STANDARD", [
    option("z1", "g-cz", "Calabresa", 4500),
    option("z2", "g-cz", "Palmito", 4700),
    option("z3", "g-cz", "Escarola", 4600),
  ]);
  const map = new Map([pizzaG, calzone].map((item) => [item.id, item]));
  const families = flavorFamilies(
    [
      product("p-g", "Pizza Grande", [pizzaG], { categoryId: pizzasCat.id, category: pizzasCat, sortOrder: 1 }),
      product("c-z", "Calzone", [calzone], { categoryId: pizzasCat.id, category: pizzasCat, sortOrder: 2 }),
    ],
    map,
  );
  assert.equal(families.length, 2, "uma familia para cada: a linha Calabresa nao grava nos dois");
  assert.ok(families.every((family) => family.columns.length === 1));
  // A regra: metade dos nomes do menor grupo e no minimo 3 em comum.
  assert.equal(sameFamily(new Set(["a", "b", "c"]), new Set(["a", "b", "c", "d", "e", "f"])), true);
  assert.equal(sameFamily(new Set(["a", "b"]), new Set(["a", "b"])), false, "menos de 3 em comum nao junta");
  assert.equal(sameFamily(new Set(["a", "b", "c", "x", "y", "z", "w"]), new Set(["a", "b", "c", "d", "e", "f", "g", "h"])), false, "3 de 7 e menos da metade");
});

test("a familia nunca cruza lojas: uma tabela por categoria/loja, mesmo com o mesmo grupo", () => {
  const principal = { id: "cat-main", name: "Pizzas", sortOrder: 1, isActive: true, mainStoreHidden: false, brands: [] };
  const sabor = { id: "cat-sabor", name: "Pizzas", sortOrder: 1, isActive: true, mainStoreHidden: true, brands: [{ brandId: "sabor" }] };
  const families = flavorFamilies(
    [
      product("m-g", "Pizza Grande", [grande], { categoryId: principal.id, category: principal }),
      product("s-g", "Pizza Grande", [pequena], { categoryId: sabor.id, category: sabor }),
    ],
    groupsById,
  );
  assert.equal(families.length, 2, "categorias de lojas diferentes nao viram colunas da mesma tabela");
  assert.deepEqual(families.map((family) => family.columns.map((column) => column.products[0].id)), [["m-g"], ["s-g"]]);
});

test("priceGroupOf e deterministico: prefere o grupo de metades; senao o primeiro pela ordem do vinculo", () => {
  const borda = group("g-borda", "Borda", "STANDARD", [option("b1", "g-borda", "Catupiry", 900), option("b2", "g-borda", "Cheddar", 900)]);
  const map = new Map([borda, grande].map((item) => [item.id, item]));
  const link = (item, sortOrder) => ({ modifierGroupId: item.id, modifierGroup: { id: item.id }, sortOrder });
  const pizza = (links) => ({ priceCents: 0, modifierGroups: links });
  assert.equal(priceGroupOf(pizza([link(borda, 1), link(grande, 2)]), map).id, "g-grande", "borda antes, metades vence");
  assert.equal(priceGroupOf(pizza([link(grande, 2), link(borda, 1)]), map).id, "g-grande", "ordem que veio nao importa");
  const outra = group("g-outra", "Outra", "STANDARD", [option("x1", "g-outra", "X", 100)]);
  const two = new Map([borda, outra].map((item) => [item.id, item]));
  assert.equal(priceGroupOf(pizza([link(outra, 2), link(borda, 1)]), two).id, "g-borda", "sem metades: o primeiro pelo sortOrder");
  assert.equal(priceGroupOf(pizza([link(borda, 1), link(outra, 2)]), two).id, "g-borda");
});

test("rotulos curtos tiram so o comeco comum", () => {
  assert.deepEqual(shortLabels(["Calzone Tradicional", "Calzone Doce"]), ["Tradicional", "Doce"]);
  assert.deepEqual(shortLabels(["Pizza"]), ["Pizza"]);
  assert.deepEqual(shortLabels(["Pizza Grande", "Pizza Grande Especial"]), ["Grande", "Grande Especial"]);
});
