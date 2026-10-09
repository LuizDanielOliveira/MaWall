import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * A BANDEIRA DA AJUDA VEM DE UMA FOLHA SOZINHA (09/10/2026).
 *
 * `help-feature.ts` esta no fecho estatico de TODA rota do painel
 * (OperationalDashboard). Pedir `HELP_CENTER_FLAG` a `inventory.js` levava o
 * inventario inteiro junto (~1,9 KB transferidos por rota), porque o
 * inventario e dividido com o chunk da Ajuda e o empacotador nao parte modulo.
 * A folha `flags.js` tem so a constante; o inventario a reexporta, entao o
 * valor continua com uma fonte so.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("help-feature pede a bandeira a folha flags.js, nunca ao inventario nem ao barril", () => {
  const feature = read("../components/help/help-feature.ts");
  assert.match(
    feature,
    /^import \{ HELP_CENTER_FLAG \} from "\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/packages\/help-catalog\/dist\/flags\.js";$/m,
  );
  assert.doesNotMatch(feature, /help-catalog\/dist\/(?:inventory|index)\.js/);
});

test("a folha tem so a constante, e o inventario a reexporta em vez de redeclarar", async () => {
  const leaf = read("../../../../packages/help-catalog/src/flags.ts");
  assert.deepEqual(
    [...leaf.matchAll(/^export\s+\S+\s+(\w+)/gm)].map((match) => match[1]),
    ["HELP_CENTER_FLAG"],
  );
  assert.doesNotMatch(leaf, /^import\s/m, "a folha nao pode puxar nada");
  const inventory = read("../../../../packages/help-catalog/src/inventory.ts");
  assert.match(inventory, /^export \{ HELP_CENTER_FLAG \} from "\.\/flags\.js";$/m);
  assert.doesNotMatch(inventory, /export const HELP_CENTER_FLAG/);
  const built = await import("../../../../packages/help-catalog/dist/inventory.js");
  const { HELP_CENTER_FLAG } = await import("../../../../packages/help-catalog/dist/flags.js");
  assert.equal(built.HELP_CENTER_FLAG, HELP_CENTER_FLAG);
  assert.equal(HELP_CENTER_FLAG, "HELP_CENTER_ENABLED");
});
