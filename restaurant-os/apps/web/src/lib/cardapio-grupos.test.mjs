import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * OS GRUPOS LIGADOS NA PAGINA DO PRODUTO (onda 5), funcao pura: ordem da
 * loja, ligar, desligar, subir/descer, o corpo do PUT e a guarda do meio a
 * meio (papeis prontos, e a excecao do meio a meio antigo).
 */
registerTsxHooks();
const { groupsBody, halvesCheck, linkGroups, linkedIds, moveGroup, sameIds, unlinkGroup } = await import(
  "../features/cardapio/model/grupos.ts"
);

const option = (id, priceCents = 1000) => ({ id, name: id, priceCents, isActive: true, priceMultiplierBps: 10000 });
const halves = {
  id: "g-halves",
  name: "Sabores",
  builderRole: "HALVES",
  pricingMode: "MAX_OF_SELECTED",
  isRequired: true,
  minSelected: 1,
  maxSelected: 2,
  isActive: true,
  modifiers: [option("a"), option("b")],
};
const borda = {
  id: "g-borda",
  name: "Borda",
  builderRole: "STANDARD",
  isRequired: false,
  minSelected: 0,
  maxSelected: 1,
  isActive: true,
  modifiers: [option("c", 0)],
};
const legacyFlavors = { ...borda, id: "g-old", name: "Sabores antigos", builderRole: undefined, isRequired: true, minSelected: 1 };

test("ordem da loja, ligar, desligar e mover; PUT com sortOrder = posicao + 1", () => {
  assert.deepEqual(
    linkedIds([
      { modifierGroupId: "b", sortOrder: 2 },
      { modifierGroupId: "a", sortOrder: 1 },
      { modifierGroupId: "c", sortOrder: 2 },
    ]),
    ["a", "b", "c"],
  );
  assert.deepEqual(linkGroups(["a"], ["b", "a", "c"]), ["a", "b", "c"]);
  assert.deepEqual(unlinkGroup(["a", "b", "c"], "b"), ["a", "c"]);
  assert.deepEqual(moveGroup(["a", "b", "c"], 2, -1), ["a", "c", "b"]);
  assert.deepEqual(moveGroup(["a", "b", "c"], 0, -1), ["a", "b", "c"], "o primeiro nao sobe");
  assert.deepEqual(groupsBody(["x", "y"]), [
    { modifierGroupId: "x", sortOrder: 1 },
    { modifierGroupId: "y", sortOrder: 2 },
  ]);
  assert.equal(sameIds(["a", "b"], ["a", "b"]), true);
  assert.equal(sameIds(["a", "b"], ["b", "a"]), false);
});

test("meio a meio: so liga com o grupo de metades pronto", () => {
  assert.deepEqual(halvesCheck([borda], "HALF_AND_HALF", "NONE", 1), { ready: false, explicit: false, canSave: false });
  assert.equal(halvesCheck([halves, borda], "HALF_AND_HALF", "NONE", 0).canSave, true);
  assert.equal(halvesCheck([{ ...halves, maxSelected: 3 }], "HALF_AND_HALF", "NONE", 0).ready, false, "metades e de 1 a 2");
  assert.equal(halvesCheck([borda], "NONE", "NONE", 1).canSave, true, "desligado sempre salva");
});

test("meio a meio antigo (sem papel declarado, ja ligado) continua salvando", () => {
  assert.equal(halvesCheck([legacyFlavors, borda], "HALF_AND_HALF", "HALF_AND_HALF", 1).canSave, true);
  assert.equal(halvesCheck([legacyFlavors], "HALF_AND_HALF", "NONE", 1).canSave, false, "ligar agora exige os papeis");
  assert.equal(halvesCheck([], "HALF_AND_HALF", "HALF_AND_HALF", 1).canSave, false, "sem grupo nenhum, nao");
  assert.equal(
    halvesCheck([{ ...halves, maxSelected: 3 }], "HALF_AND_HALF", "HALF_AND_HALF", 1).canSave,
    false,
    "papel declarado e errado nao entra na excecao",
  );
});
