import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const { buildFlavorMatrix, filterFlavorRows, flavorKey, isFlavorGroup } =
  loadComponent("components/menu/flavor-matrix.ts");

let seq = 0;
const option = (name, priceCents, isActive = true) => ({
  id: `m${++seq}`, name, priceCents, isActive, sortOrder: seq,
});
const group = (id, name, modifiers, extra = {}) => ({
  id, name, modifiers, isActive: true, sortOrder: 0, builderRole: "STANDARD",
  products: [{ product: { id: `p-${id}`, name: `Produto ${id}`, isActive: true } }],
  ...extra,
});

test("o mesmo sabor de listas diferentes vira uma linha só", () => {
  const groups = [
    group("grande", "Sabores tradicionais (grande)", [option("Abobrinha", 6290), option("Alemã", 6290)], { builderRole: "HALVES" }),
    group("pequena", "Sabores tradicionais (pequena)", [option("abobrinha", 3900)]),
    group("calzone", "Sabores calzone tradicional", [option("ALEMA", 6300)]),
    group("borda", "Massa e borda", [option("Borda Cheddar", 1500)]),
  ];
  const { columns, rows } = buildFlavorMatrix(groups);
  assert.deepEqual(columns.map(c => c.group.id), ["calzone", "grande", "pequena"]);
  assert.deepEqual(rows.map(r => r.name), ["Abobrinha", "Alemã"]);
  const abobrinha = rows[0];
  assert.equal(abobrinha.cells.grande.priceCents, 6290);
  assert.equal(abobrinha.cells.pequena.priceCents, 3900);
  assert.equal(abobrinha.cells.calzone, undefined);
  assert.equal(rows[1].cells.calzone.priceCents, 6300);
});

test("o prefixo de meia pizza e o acento não separam o sabor", () => {
  assert.equal(flavorKey("1/2 Alemã"), flavorKey("alema"));
  assert.equal(flavorKey("½  Frango  ao creme"), "frango ao creme");
  const { rows } = buildFlavorMatrix([
    group("a", "1º sabor", [option("1/2 Alemã", 4795)]),
    group("b", "2º sabor", [option("Alemã", 4795)]),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "Alemã");
});

test("tamanho nunca é lista de sabor, meio a meio sempre é", () => {
  assert.equal(isFlavorGroup(group("s", "Sabor do tamanho", [], { builderRole: "SIZE" })), false);
  assert.equal(isFlavorGroup(group("h", "Metades", [], { builderRole: "HALVES" })), true);
  assert.equal(isFlavorGroup(group("x", "Adicionais", [])), false);
  assert.equal(isFlavorGroup(group("y", "Sabores doces (grande)", [])), true);
});

test("sabor repetido na mesma lista: vale a primeira opção", () => {
  const first = option("Atum", 5600);
  const { rows } = buildFlavorMatrix([group("g", "Sabores", [first, option("atum", 9900)])]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cells.g.id, first.id);
});

test("a busca ignora acento e caixa", () => {
  const { rows } = buildFlavorMatrix([group("g", "Sabores", [option("Alemã", 1), option("Atum", 1)])]);
  assert.deepEqual(filterFlavorRows(rows, "ALEMA").map(r => r.name), ["Alemã"]);
  assert.equal(filterFlavorRows(rows, "  ").length, 2);
});
