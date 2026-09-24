import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O PORTAO LOCAL RODA O MESMO ORCAMENTO DE LINT DA API QUE O CI.
 *
 * #187 (03/09/2026) passou as 40 etapas do portao e reprovou no CI por
 * `api#lint`: o portao tinha o orcamento do front e nao o da API. Esta prova
 * prende a etapa e o comando exato, para que ela nao saia sem que alguem
 * escreva por que.
 */
const gate = readFileSync(new URL("../../../../scripts/gate-local.mjs", import.meta.url), "utf8");
const apiPackage = JSON.parse(
  readFileSync(new URL("../../../../services/api/package.json", import.meta.url), "utf8"),
);

test("o portao tem a etapa de orcamento de lint da API, com o comando do CI", () => {
  assert.match(
    gate,
    /nome: "orcamento de lint da API",\s*comando: "pnpm",\s*args: \["--filter", "api", "--fail-if-no-match", "lint"\],/,
  );
  // e a etapa do front continua ao lado: os dois lados do monorepo, nao um so
  assert.match(gate, /nome: "orcamento de lint do front"/);
});

test("`pnpm --filter api lint` e o orcamento, nao um eslint solto", () => {
  assert.match(apiPackage.scripts.lint, /lint-budget\.mjs/);
});
