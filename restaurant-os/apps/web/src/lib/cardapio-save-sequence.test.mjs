import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A ORDEM DE GRAVACAO DA PAGINA DO PRODUTO (onda 5), funcao pura:
 * - novo: POST e depois PUT dos grupos;
 * - com meio a meio no final: PUT e depois PATCH; sem ele: PATCH e depois PUT;
 * - passo sem mudanca nao vai;
 * - falha parcial diz qual passo faltou e o que ja foi gravado.
 */
registerTsxHooks();
const { planSave, runSave } = await import("../features/cardapio/model/save-sequence.ts");

test("planSave: a ordem de cada caso", () => {
  assert.deepEqual(planSave({ productId: null, fieldsChanged: true, groupsChanged: false, halvesOn: false }), ["create"]);
  assert.deepEqual(planSave({ productId: null, fieldsChanged: true, groupsChanged: true, halvesOn: false }), ["create", "groups"]);
  assert.deepEqual(
    planSave({ productId: null, fieldsChanged: true, groupsChanged: true, halvesOn: true }),
    ["create", "groups", "halves"],
    "novo com meio a meio: nasce sem ele e o PATCH do meio a meio vem depois dos grupos",
  );
  assert.deepEqual(planSave({ productId: "p1", fieldsChanged: true, groupsChanged: true, halvesOn: true }), ["groups", "update"]);
  assert.deepEqual(planSave({ productId: "p1", fieldsChanged: true, groupsChanged: true, halvesOn: false }), ["update", "groups"]);
  assert.deepEqual(planSave({ productId: "p1", fieldsChanged: false, groupsChanged: true, halvesOn: false }), ["groups"]);
  assert.deepEqual(planSave({ productId: "p1", fieldsChanged: true, groupsChanged: false, halvesOn: true }), ["update"]);
  assert.deepEqual(planSave({ productId: "p1", fieldsChanged: false, groupsChanged: false, halvesOn: true }), []);
});

function deps(log, fail = null) {
  return {
    create: async () => {
      log.push("create");
      if (fail === "create") throw new Error("create caiu");
      return { id: "novo" };
    },
    update: async (id) => {
      log.push(`update:${id}`);
      if (fail === "update") throw new Error("update caiu");
      return { id };
    },
    putGroups: async (id) => {
      log.push(`groups:${id}`);
      if (fail === "groups") throw new Error("groups caiu");
      return [];
    },
  };
}

test("runSave: novo cria e liga os grupos com o id que o servidor deu", async () => {
  const log = [];
  const result = await runSave(["create", "groups"], null, deps(log));
  assert.deepEqual(log, ["create", "groups:novo"]);
  assert.equal(result.ok, true);
  assert.equal(result.productId, "novo");
  assert.deepEqual(result.done, ["create", "groups"]);
});

test("runSave: novo com meio a meio cria, liga os grupos e so entao liga o meio a meio; PUT falho nao liga", async () => {
  const log = [];
  const halves = async (id) => {
    log.push(`halves:${id}`);
    return { id, builderKind: "HALF_AND_HALF" };
  };
  const result = await runSave(["create", "groups", "halves"], null, { ...deps(log), halves });
  assert.deepEqual(log, ["create", "groups:novo", "halves:novo"]);
  assert.equal(result.ok, true);
  log.length = 0;
  const broken = await runSave(["create", "groups", "halves"], null, { ...deps(log, "groups"), halves });
  assert.deepEqual(log, ["create", "groups:novo"], "o PUT caiu: o meio a meio nao foi ligado");
  assert.equal(broken.failed, "groups");
});

test("runSave: falha parcial para no passo, diz o que faltou e o que ja foi", async () => {
  const log = [];
  const created = await runSave(["create", "groups"], null, deps(log, "groups"));
  assert.equal(created.ok, false);
  assert.equal(created.failed, "groups");
  assert.deepEqual(created.done, ["create"]);
  assert.equal(created.productId, "novo", "o produto ja existe: a proxima tentativa e PATCH, nao outro POST");
  assert.equal(created.error.message, "groups caiu");

  const halves = [];
  const result = await runSave(["groups", "update"], "p1", deps(halves, "update"));
  assert.deepEqual(halves, ["groups:p1", "update:p1"]);
  assert.equal(result.ok, false);
  assert.equal(result.failed, "update");
  assert.deepEqual(result.done, ["groups"]);

  const first = [];
  const stop = await runSave(["update", "groups"], "p1", deps(first, "update"));
  assert.deepEqual(first, ["update:p1"], "parou no primeiro: os grupos nao foram");
  assert.deepEqual(stop.done, []);
});
