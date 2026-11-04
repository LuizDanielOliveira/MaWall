import assert from "node:assert/strict";
import test from "node:test";
import {
  compareShowcase,
  isUntouchedSection,
  moveInList,
  orderChanged,
  showcaseSections,
  showcaseVisibility,
  sortShowcase,
} from "../components/menu/menu.showcase.js";

/**
 * A tela da Vitrine promete uma coisa so: "esta e a ordem que o cliente ve".
 * Uma promessa dessas nao se prova lendo o componente — se prova executando a
 * funcao que decide a ordem contra os casos em que o palpite erra.
 */

function product(name, sortOrder = 0, overrides = {}) {
  return {
    id: `p-${name}`,
    name,
    sortOrder,
    categoryId: null,
    priceCents: 1990,
    isActive: true,
    isAvailable: true,
    type: "SIMPLE",
    kitchenStationId: "st-1",
    kitchenStation: { isActive: true },
    ...overrides,
  };
}

const names = (list) => list.map((item) => item.name);

test("empatados, o desempate e o do BANCO: acento vai para o fim", () => {
  // O cluster compara nome por bytes UTF-8 (collation C), entao o primeiro byte
  // do "A" acentuado (0xC3) e maior que o de qualquer letra ASCII. Uma tela que
  // usasse `localeCompare` mostraria "Agua" em primeiro e o cliente receberia o
  // oposto — este teste existe para impedir esse "conserto".
  const ordered = sortShowcase([
    product("Zuppa"),
    product("Água com gás"),
    product("Batata frita"),
  ]);

  assert.deepEqual(names(ordered), ["Batata frita", "Zuppa", "Água com gás"]);
  assert.ok(
    "Água com gás".localeCompare("Zuppa") < 0,
    "o teste so tem valor porque localeCompare discorda",
  );
});

test("a curadoria vence o alfabeto", () => {
  const ordered = sortShowcase([
    product("Batata frita", 1),
    product("Sundae", 0),
  ]);

  assert.deepEqual(names(ordered), ["Sundae", "Batata frita"]);
});

test("compara por sortOrder antes de olhar o nome", () => {
  assert.ok(compareShowcase(product("Zuppa", 0), product("Abacaxi", 1)) < 0);
});

test("secao sem curadoria e reconhecida pelo empate", () => {
  assert.equal(
    isUntouchedSection([product("A"), product("B"), product("C")]),
    true,
  );
  assert.equal(isUntouchedSection([product("A", 0), product("B", 1)]), false);
  // Um item so nunca precisa de aviso: nao ha ordem a decidir.
  assert.equal(isUntouchedSection([product("A")]), true);
});

test("mover preserva o conjunto e devolve lista nova", () => {
  const ids = ["a", "b", "c", "d"];

  assert.deepEqual(moveInList(ids, 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(moveInList(ids, 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(ids, ["a", "b", "c", "d"], "a original nao e mutada");
});

test("mover para fora da lista gruda na ponta em vez de perder o item", () => {
  const ids = ["a", "b", "c"];

  assert.deepEqual(moveInList(ids, 0, -1), ["a", "b", "c"]);
  assert.deepEqual(moveInList(ids, 2, 9), ["a", "b", "c"]);
  // Mesmo referencia quando nao houve movimento: e o que impede a tela de
  // marcar "ordem alterada" depois de um clique que nao mudou nada.
  assert.equal(moveInList(ids, 1, 1), ids);
});

test("visibilidade espelha o cardapio publico, inclusive a categoria desligada", () => {
  assert.equal(showcaseVisibility(product("A"), true), "VISIBLE");
  assert.equal(
    showcaseVisibility(product("A", 0, { isAvailable: false }), true),
    "SOLD_OUT",
  );
  assert.equal(
    showcaseVisibility(product("A", 0, { isActive: false }), true),
    "HIDDEN",
  );
  // O caso que nenhuma outra tela conta: a categoria desligada nao devolve o
  // produto para a secao "sem categoria" — ele some do link inteiro.
  assert.equal(showcaseVisibility(product("A"), false), "SECTION_OFF");
});

test("a vitrine concorda com o catalogo sobre a praca", () => {
  const onInactive = { kitchenStation: { isActive: false } };
  // Praca inativa: a loja mostra esgotado, e o catalogo diz bloqueado.
  assert.equal(showcaseVisibility(product("A", 0, onInactive), true), "SOLD_OUT");
  // Sem praca, mas a filial tem padrao: a loja vende.
  assert.equal(
    showcaseVisibility(
      product("A", 0, {
        kitchenStationId: null,
        kitchenStation: null,
        fallbackStation: { id: "st-9", name: "Cozinha" },
      }),
      true,
    ),
    "VISIBLE",
  );
  // Sem praca e sem nenhuma ativa na filial: a loja mostra esgotado.
  assert.equal(
    showcaseVisibility(
      product("A", 0, {
        kitchenStationId: null,
        kitchenStation: null,
        fallbackStation: null,
      }),
      true,
    ),
    "SOLD_OUT",
  );
  // Servico nao passa pela cozinha.
  assert.equal(
    showcaseVisibility(
      product("A", 0, {
        type: "SERVICE",
        kitchenStationId: null,
        kitchenStation: null,
      }),
      true,
    ),
    "VISIBLE",
  );
});

test("as secoes saem na ordem do cliente, com os sem categoria por ultimo", () => {
  const categories = [
    { id: "c-bebidas", name: "Bebidas", sortOrder: 2, isActive: true },
    { id: "c-combos", name: "Combos", sortOrder: 1, isActive: true },
  ];
  const products = [
    product("Refrigerante", 1, { categoryId: "c-bebidas" }),
    product("Cerveja", 0, { categoryId: "c-bebidas" }),
    product("Combo do chefe", 0, { categoryId: "c-combos" }),
    product("Brinde"),
  ];

  const sections = showcaseSections(categories, products);

  assert.deepEqual(
    sections.map((section) => section.id),
    ["c-combos", "c-bebidas", null],
  );
  assert.deepEqual(names(sections[1].items), ["Cerveja", "Refrigerante"]);
});

test("secao sem categoria some quando nao ha produto solto", () => {
  const sections = showcaseSections(
    [{ id: "c1", name: "Combos", sortOrder: 0, isActive: true }],
    [product("Combo do chefe", 0, { categoryId: "c1" })],
  );

  assert.deepEqual(
    sections.map((section) => section.id),
    ["c1"],
  );
});

test("categoria inativa continua listada, marcada", () => {
  const sections = showcaseSections(
    [{ id: "c1", name: "Sazonais", sortOrder: 0, isActive: false }],
    [product("Panetone", 0, { categoryId: "c1" })],
  );

  assert.equal(sections[0].active, false);
  assert.equal(sections[0].items.length, 1);
});

test("mudanca de ordem e posicional, nao de conjunto", () => {
  assert.equal(orderChanged(["a", "b"], ["b", "a"]), true);
  assert.equal(orderChanged(["a", "b"], ["a", "b"]), false);
  assert.equal(orderChanged(["a", "b"], ["a", "b", "c"]), true);
});
