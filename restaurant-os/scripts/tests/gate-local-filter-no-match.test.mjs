import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * FILTRO PNPM SEM PACOTE NAO PODE DAR VERDE (24/09/2026).
 *
 * O pnpm 11.26.0 responde a um `--filter` que nao casa pacote nenhum com
 * "No projects matched the filters" e SAIDA 0. Um pacote renomeado, ou tirado
 * do workspace (`!apps/desktop` no pnpm-workspace.yaml), transformaria a
 * etapa do portao num verde que nao executou nada; a revisao adversarial do
 * PR #336 reproduziu isso na etapa do app desktop. `--fail-if-no-match` faz a
 * mesma falta sair 1. Esta prova exige a flag em TODA etapa com `--filter` do
 * portao e no script de raiz que a etapa de conta nova chama.
 */
const gate = readFileSync(
  new URL("../gate-local.mjs", import.meta.url),
  "utf8",
);
const rootPackage = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

test("toda etapa do portao com --filter falha quando o filtro nao casa pacote", () => {
  const filteredArgs = [
    ...gate.matchAll(/args: \[\s*"--filter",\s*("[^"]+"),\s*([^\]]*)\]/g),
  ];
  // Hoje sao 13; o numero so impede que a busca deixe de achar as etapas.
  assert.ok(filteredArgs.length >= 13, `achei ${filteredArgs.length}`);
  for (const [whole, , rest] of filteredArgs) {
    assert.match(
      rest,
      /^"--fail-if-no-match",\s*"[^"]+",?\s*$/,
      `etapa sem --fail-if-no-match: ${whole}`,
    );
  }
  // Nenhuma outra forma de `--filter` escapou da busca acima.
  assert.equal(
    gate.match(/"--filter"/g)?.length,
    filteredArgs.length,
    'ha `--filter` fora do formato args: ["--filter", pacote, ...]',
  );
});

test("a conta nova chama um script de raiz que tambem falha sem pacote", () => {
  assert.match(gate, /args: \["test:fresh-account:gate"\],/);
  assert.equal(
    rootPackage.scripts["test:fresh-account:gate"],
    "pnpm --filter api --fail-if-no-match test:fresh-account:process",
  );
});
