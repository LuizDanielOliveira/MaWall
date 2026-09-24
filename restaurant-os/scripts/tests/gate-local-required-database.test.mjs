import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O GATE REQUERIDO RODA A INTEGRACAO COM BANCO (tarefa 149, 24/09/2026).
 *
 * Ate esta data `--required` so mudava o rotulo do resumo: o job obrigatorio
 * do CI chamava `pnpm gate:local -- --required --fail-fast` e nao tocava
 * banco nenhum; a integracao com Postgres e a conta nova so entravam com
 * `--com-banco`. Esta prova prende, por texto, as tres pecas da mudanca:
 *
 *  1. as duas etapas de banco entram com `comBanco || requiredMode`;
 *  2. uma recusa ANTECIPADA, antes do laco das etapas, sai com 2 quando falta
 *     variavel exigida — em vez de o gate descobrir isso so no fim, ou pular;
 *  3. o aviso "rode de novo com --com-banco" nao aparece no modo required.
 */
const gate = readFileSync(
  new URL("../gate-local.mjs", import.meta.url),
  "utf8",
).replaceAll("\r\n", "\n");

const DATABASE_STAGES =
  /if \(comBanco \|\| requiredMode\) \{\s*etapas\.push\(\{\s*nome: "integracao \(Postgres real\)",\s*comando: "pnpm",\s*args: \[\s*"--filter",\s*"api",\s*"--fail-if-no-match",\s*"test:integration",?\s*\],\s*exige: \["TEST_DATABASE_URL"\],\s*\}\);\s*etapas\.push\(\{\s*nome: "conta nova ponta a ponta \(Postgres \+ Redis reais\)",\s*comando: "pnpm",\s*args: \["test:fresh-account:gate"\],\s*exige: \["TEST_DATABASE_URL", "REDIS_URL"\],\s*\}\);\s*\}\n/;
const STAGE_LOOP = "for (const [indice, etapa] of etapas.entries()) {";

test("`--required` e `--com-banco` acrescentam as duas etapas de banco", () => {
  assert.match(gate, /const requiredMode = args\.includes\("--required"\);/);
  assert.match(gate, /const comBanco = args\.includes\("--com-banco"\);/);
  assert.match(gate, DATABASE_STAGES);
  // Um unico caminho acrescenta as etapas de banco; nenhum outro `if` as
  // devolve a um modo so.
  assert.equal(gate.match(/nome: "integracao \(Postgres real\)"/g)?.length, 1);
  assert.equal(
    gate.match(/nome: "conta nova ponta a ponta \(Postgres \+ Redis reais\)"/g)
      ?.length,
    1,
  );
});

test("variavel exigida ausente recusa com saida 2 antes da primeira etapa", () => {
  const stagesMatch = DATABASE_STAGES.exec(gate);
  assert.ok(stagesMatch, "bloco das etapas de banco ausente");
  const afterStages = stagesMatch.index + stagesMatch[0].length;
  const loop = gate.indexOf(STAGE_LOOP);
  assert.ok(
    loop > afterStages,
    "o laco das etapas precisa vir depois do bloco",
  );

  // Entre o push das etapas de banco e o laco: a recusa antecipada, que olha
  // o `exige` de TODA etapa contra o ambiente e sai com 2 — sem condicao de
  // modo em volta, para valer em qualquer caminho que traga etapa com `exige`.
  const earlyCheck = gate.slice(afterStages, loop);
  assert.match(earlyCheck, /for \(const etapa of etapas\) \{/);
  assert.match(earlyCheck, /etapa\.exige \?\? \[\]/);
  assert.match(earlyCheck, /process\.env\[nome\]/);
  assert.match(earlyCheck, /nenhuma etapa foi executada/);
  assert.match(earlyCheck, /RECUSA em vez de pular/);
  assert.match(earlyCheck, /process\.exit\(2\);/);
  assert.doesNotMatch(earlyCheck, /if \(!?(?:comBanco|requiredMode)\b/);
  assert.doesNotMatch(earlyCheck, /spawnSync/);

  // A checagem dentro do laco continua como defesa.
  const loopBody = gate.slice(loop, loop + 800);
  assert.match(
    loopBody,
    /const ausentes = \(etapa\.exige \?\? \[\]\)\.filter\(\(nome\) => !process\.env\[nome\]\);/,
  );
});

test("o aviso de rodar de novo com banco nao aparece no modo required", () => {
  assert.match(
    gate,
    /if \(!comBanco && !requiredMode\) \{\s*console\.log\(\s*"\[gate:local\] Schema\/migration\/consulta exige nova rodada com --com-banco\.",/,
  );
  assert.doesNotMatch(gate, /if \(!comBanco\) \{/);
});
