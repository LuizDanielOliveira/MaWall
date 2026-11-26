import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A BUSCA UNIVERSAL DO CARDAPIO NOVO (onda 9), pura (`model/busca.ts`), na
 * ordem do prototipo aprovado: fazer agora (os dois primeiros produtos),
 * acoes, produtos (6), sabores (5) e categorias (4); sem acento nem
 * maiuscula; sem busca, so as acoes.
 */
registerTsxHooks();
const { paletteItems, stepIndex, PALETTE_LIMITS } = await import("../features/cardapio/model/busca.ts");
const { PLACES } = await import("../features/cardapio/model/lugares.ts");

const product = (id, name, extra = {}) => ({ id, name, isActive: true, isAvailable: true, ...extra });
const products = [
  product("p1", "Pizza Calabresa"),
  product("p2", "Calabresa acebolada", { isAvailable: false }),
  product("p3", "Pão de calabresa", { isActive: false }),
  product("p4", "Suco de laranja"),
];
const actions = [
  { command: { kind: "new-product" }, title: "Novo produto" },
  ...PLACES.map((place) => ({ command: { kind: "go", place }, title: `Ir para ${place}` })),
  { command: { kind: "undo" }, title: "Desfazer a última mudança" },
];
const base = {
  products,
  categories: [
    { id: "c1", name: "Calabresas da casa" },
    { id: "c2", name: "Bebidas" },
  ],
  flavors: [
    { key: "calabresa", familyKey: "f1", name: "Calabresa" },
    { key: "calabresa", familyKey: "f1", name: "Calabresa" },
    { key: "marguerita", familyKey: "f1", name: "Marguerita" },
  ],
  actions,
  canManage: true,
  pauseTitle: (name) => `Pausar ${name}`,
  resumeTitle: (name) => `Voltar a vender ${name}`,
};

test("sem busca: so as acoes, no grupo de abrir", () => {
  const items = paletteItems({ ...base, query: "" });
  assert.equal(items.length, actions.length);
  assert.ok(items.every((item) => item.group === "actions"));
  assert.deepEqual(items[0].command, { kind: "new-product" });
});

test("com busca: fazer agora, produtos, sabores e categorias, nessa ordem e sem acento", () => {
  const items = paletteItems({ ...base, query: "CALABRESA" });
  const groups = [...new Set(items.map((item) => item.group))];
  assert.deepEqual(groups, ["now", "products", "flavors", "categories"]);
  const now = items.filter((item) => item.group === "now");
  // Os dois primeiros achados: o vendido pausa, o pausado volta.
  assert.deepEqual(
    now.map((item) => [item.title, item.command.kind]),
    [
      ["Pausar Pizza Calabresa", "pause"],
      ["Voltar a vender Calabresa acebolada", "resume"],
    ],
  );
  assert.deepEqual(
    items.filter((item) => item.group === "products").map((item) => item.command.productId),
    ["p1", "p2", "p3"],
    "o fora do cardapio aparece como produto, mas sem pausar",
  );
  assert.equal(items.filter((item) => item.group === "flavors").length, 1, "o mesmo sabor da familia aparece uma vez");
  assert.deepEqual(items.find((item) => item.group === "flavors").command, { kind: "flavor", familyKey: "f1", name: "Calabresa" });
  assert.deepEqual(items.find((item) => item.group === "categories").command, { kind: "category", categoryId: "c1" });
  assert.ok(paletteItems({ ...base, query: "pao" }).some((item) => item.command.productId === "p3"), "pao acha Pão");
});

test("acoes entram na busca pelo texto; o terceiro produto nao ganha atalho de pausar", () => {
  const items = paletteItems({ ...base, query: "desfazer" });
  assert.deepEqual(items.map((item) => [item.group, item.command.kind]), [["now", "undo"]]);
  const third = paletteItems({ ...base, query: "a", products: [product("a1", "Alho"), product("a2", "Atum"), product("a3", "Azeitona")] });
  assert.equal(third.filter((item) => item.group === "now" && item.command.kind === "pause").length, PALETTE_LIMITS.quick);
});

test("quem so ve nao recebe pausar nem voltar", () => {
  const items = paletteItems({ ...base, canManage: false, query: "calabresa" });
  assert.equal(items.filter((item) => item.command.kind === "pause" || item.command.kind === "resume").length, 0);
  assert.equal(items.filter((item) => item.command.kind === "product").length, 0, "nem abrir a pagina do produto (editar)");
});

test("os limites: 6 produtos, 5 sabores, 4 categorias", () => {
  const many = Array.from({ length: 9 }, (_, index) => product(`x${index}`, `Item ${index}`));
  const items = paletteItems({
    ...base,
    query: "item",
    products: many,
    flavors: many.map((item) => ({ key: item.id, familyKey: "f", name: item.name })),
    categories: many.map((item) => ({ id: item.id, name: item.name })),
  });
  const count = (group) => items.filter((item) => item.group === group).length;
  assert.equal(count("products"), 6);
  assert.equal(count("flavors"), 5);
  assert.equal(count("categories"), 4);
});

test("setas andam em volta; Home e End vao aos extremos", () => {
  assert.equal(stepIndex(0, 3, "ArrowDown"), 1);
  assert.equal(stepIndex(2, 3, "ArrowDown"), 0);
  assert.equal(stepIndex(0, 3, "ArrowUp"), 2);
  assert.equal(stepIndex(1, 3, "End"), 2);
  assert.equal(stepIndex(2, 3, "Home"), 0);
  assert.equal(stepIndex(5, 0, "ArrowDown"), 0);
});
