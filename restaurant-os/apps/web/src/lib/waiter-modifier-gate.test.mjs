import assert from "node:assert/strict";
import test from "node:test";

import {
  activeOptionsOf,
  blockingModifierGroups,
  demandsChoice,
  requiredMinimumOf,
  selectionSatisfiesGroups,
} from "./waiter-modifier-gate.js";

const group = (overrides = {}) => ({
  id: "g1",
  name: "Ponto da carne",
  isActive: true,
  isRequired: false,
  minSelected: 0,
  modifiers: [],
  ...overrides,
});

const link = (overrides = {}) => ({ modifierGroup: group(overrides) });

const option = (id, isActive = true) => ({ id, isActive });

test("obrigatorio implica pelo menos uma escolha, como o servidor le", () => {
  // O espelho do bug: isRequired com minSelected 0 habilitava "Adicionar" com
  // zero escolhas e o servidor recusava com 400.
  assert.equal(requiredMinimumOf(group({ isRequired: true, minSelected: 0 })), 1);
  assert.equal(requiredMinimumOf(group({ isRequired: true, minSelected: 2 })), 2);
  assert.equal(requiredMinimumOf(group({ isRequired: false, minSelected: 0 })), 0);
  assert.equal(requiredMinimumOf(group({ isRequired: false, minSelected: 3 })), 3);
  assert.equal(requiredMinimumOf(null), 0);
});

test("grupo inativo nao exige nada, porque o servidor tambem o ignora", () => {
  assert.equal(
    demandsChoice(group({ isActive: false, isRequired: true, minSelected: 1 })),
    false,
  );
  assert.equal(
    demandsChoice(group({ isActive: true, isRequired: true, minSelected: 0 })),
    true,
  );
  assert.equal(
    demandsChoice(group({ isActive: true, isRequired: false, minSelected: 0 })),
    false,
  );
});

test("opcao desativada nao conta como escolha disponivel", () => {
  const g = group({
    modifiers: [option("m1"), option("m2", false), option("m3")],
  });
  assert.deepEqual(
    activeOptionsOf(g).map((modifier) => modifier.id),
    ["m1", "m3"],
  );
  assert.deepEqual(activeOptionsOf(null), []);
});

test("grupo exigente e sem opcao ativa e nomeado, e so ele", () => {
  const blocked = blockingModifierGroups([
    // Exigente e vazio: e o produto que nao pode ser vendido.
    link({ id: "a", name: "Ponto da carne", isRequired: true, minSelected: 1 }),
    // Exigente, mas com opcao: vendavel.
    link({
      id: "b",
      name: "Guarnicao",
      isRequired: true,
      minSelected: 1,
      modifiers: [option("m1")],
    }),
    // Opcional e vazio: nao impede nada.
    link({ id: "c", name: "Extras", minSelected: 0 }),
    // Exigente e vazio, porem INATIVO: o servidor nem olha.
    link({
      id: "d",
      name: "Molho",
      isActive: false,
      isRequired: true,
      minSelected: 1,
    }),
    // Todas as opcoes desativadas equivale a nenhuma opcao.
    link({
      id: "e",
      name: "Bebida",
      minSelected: 1,
      modifiers: [option("m9", false)],
    }),
  ]);

  assert.deepEqual(blocked, ["Ponto da carne", "Bebida"]);
});

test("sem grupos, nada bloqueia", () => {
  assert.deepEqual(blockingModifierGroups([]), []);
  assert.deepEqual(blockingModifierGroups(undefined), []);
});

test("validade da selecao usa a formula do servidor, nos dois sentidos", () => {
  const required = [
    link({ id: "a", isRequired: true, minSelected: 0, modifiers: [option("m1")] }),
  ];
  // Falso-permissivo antigo: minSelected 0 dizia "valido" com zero escolhas.
  assert.equal(selectionSatisfiesGroups(required, {}), false);
  assert.equal(selectionSatisfiesGroups(required, { a: ["m1"] }), true);

  const twoOf = [
    link({
      id: "b",
      minSelected: 2,
      modifiers: [option("m1"), option("m2"), option("m3")],
    }),
  ];
  assert.equal(selectionSatisfiesGroups(twoOf, { b: ["m1"] }), false);
  assert.equal(selectionSatisfiesGroups(twoOf, { b: ["m1", "m2"] }), true);

  // Grupo inativo nunca reprova a folha.
  const inactive = [
    link({ id: "c", isActive: false, isRequired: true, minSelected: 3 }),
  ];
  assert.equal(selectionSatisfiesGroups(inactive, {}), true);

  // Opcional sem escolha continua valido.
  const optional = [link({ id: "d", minSelected: 0 })];
  assert.equal(selectionSatisfiesGroups(optional, {}), true);
});
