import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  GATES,
  enforcedGateIds,
  summarizeGateResults,
} from "../../../../scripts/check-web-quality.mjs";

const aggregatorSource = await readFile(
  new URL("../../../../scripts/check-web-quality.mjs", import.meta.url),
  "utf8",
);

const gate = (id) => GATES.find((candidate) => candidate.id === id);
const result = (id, code) => ({ ...gate(id), code, durationMs: 1 });

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * POR QUE ESTE ARQUIVO EXISTE
 *
 * Em 07/08/2026 o smoke de Firefox entrou no agregador como gate BLOQUEANTE
 * sem NUNCA ter sido executado contra um Gecko real — nem a conversa BiDi
 * (`session.new`, `browsingContext.*`, `script.*`), nem a presenca do binario
 * no runner, que era garantida por uma frase escrita dentro da mensagem de erro
 * do proprio gate. No MESMO commit, a sonda de SHA foi marcada
 * `continue-on-error` com quinze linhas explicando que "o Railway so promove
 * com check suite verde, entao bloquear aqui viraria bloqueio de deploy" — e
 * tres linhas abaixo um gate nunca executado entrou bloqueando, com a primeira
 * execucao acontecendo justamente no merge.
 *
 * O conserto nao e tirar o gate: e separar "reprova o CI" de "reporta". Um gate
 * `soft` roda, imprime o proprio diagnostico e aparece no resumo — mas nao soma
 * na saida nao-zero ate ter passado uma vez. A promocao e uma linha de env.
 */

test("todo gate soft carrega o motivo escrito de ainda nao bloquear", () => {
  const soft = GATES.filter((candidate) => candidate.soft);
  assert.ok(
    soft.length > 0,
    "nenhum gate soft: este contrato ficou sem objeto",
  );
  for (const candidate of soft) {
    assert.equal(
      typeof candidate.soft,
      "string",
      `${candidate.id}: soft precisa ser o MOTIVO, nao um booleano`,
    );
    assert.ok(
      candidate.soft.length >= 40,
      `${candidate.id}: motivo curto demais para alguem decidir promover`,
    );
  }
});

/**
 * O orcamento de gates nao-bloqueantes e uma catraca que so encolhe. Se
 * `soft` virar um lugar confortavel para deixar gate quebrado, o agregador
 * inteiro perde sentido.
 */
test("a lista de gates soft e exatamente a que foi justificada", () => {
  assert.deepEqual(
    GATES.filter((candidate) => candidate.soft).map(
      (candidate) => candidate.id,
    ),
    ["journey", "firefox"],
  );
});

/**
 * O smoke de JORNADA entra pela mesma porta e pela mesma razao: ele ja rodou
 * verde cinco vezes seguidas na maquina onde foi escrito, e nenhuma vez no
 * runner do CI — que tem outro binario de Chromium, outra janela e, portanto,
 * outra geometria de ponteiro. A diferenca para o Firefox e que aqui o gate
 * cobre um bloco INTEIRO do veredito (jornada em navegador, pt-BR/en-US e
 * estado vazio), entao deixa-lo de fora custaria mais que deixa-lo soft.
 */
test("o smoke de jornada esta registrado — e ainda nao bloqueia", () => {
  const journey = gate("journey");
  assert.ok(journey, "gate journey sumiu do agregador");
  assert.equal(journey.script, "check-web-journey-smoke.mjs");
  assert.ok(
    journey.slow,
    "a jornada roda navegador: precisa estar marcada como lenta",
  );
  assert.ok(
    journey.soft,
    "journey voltou a bloquear sem ter passado uma vez no CI",
  );
});

test("a jornada roda ANTES do segundo motor, e depois dos gates estaticos", () => {
  const ids = GATES.map((candidate) => candidate.id);
  assert.ok(ids.indexOf("journey") > ids.indexOf("i18n"));
  assert.ok(ids.indexOf("journey") < ids.indexOf("firefox"));
});

test("o smoke de Firefox esta registrado — e ainda nao bloqueia", () => {
  const firefox = gate("firefox");
  assert.ok(firefox, "gate firefox sumiu do agregador");
  assert.equal(firefox.script, "check-web-firefox-smoke.mjs");
  assert.ok(firefox.soft, "firefox voltou a bloquear sem ter passado uma vez");
});

test("gate soft vermelho NAO reprova a execucao", () => {
  const summary = summarizeGateResults(
    [result("bundle", 0), result("firefox", 1)],
    new Set(),
  );

  assert.equal(summary.exitCode, 0);
  assert.deepEqual(
    summary.softFailures.map((row) => row.id),
    ["firefox"],
  );
  assert.deepEqual(summary.hardFailures, []);
});

test("gate soft vermelho continua VISIVEL — nao vira verde", () => {
  const summary = summarizeGateResults(
    [result("bundle", 0), result("firefox", 1)],
    new Set(),
  );

  assert.equal(summary.marks.firefox, "SOFT");
  assert.equal(summary.marks.bundle, "PASS");
});

test("gate bloqueante vermelho reprova, como sempre reprovou", () => {
  const summary = summarizeGateResults(
    [result("bundle", 1), result("firefox", 0)],
    new Set(),
  );

  assert.equal(summary.exitCode, 1);
  assert.deepEqual(
    summary.hardFailures.map((row) => row.id),
    ["bundle"],
  );
});

test("soft nao mascara bloqueante: os dois aparecem, e a saida e nao-zero", () => {
  const summary = summarizeGateResults(
    [result("a11y", 1), result("firefox", 1)],
    new Set(),
  );

  assert.equal(summary.exitCode, 1);
  assert.deepEqual(
    summary.hardFailures.map((row) => row.id),
    ["a11y"],
  );
  assert.deepEqual(
    summary.softFailures.map((row) => row.id),
    ["firefox"],
  );
});

/**
 * A PROMOCAO. Depois da primeira execucao verde contra um Gecko real, tirar o
 * `soft` da entrada e o passo definitivo; ate la, esta variavel permite exigir
 * o gate num job especifico (ou num rerun) sem editar o codigo.
 */
test("WEB_QUALITY_ENFORCE promove um gate soft a bloqueante", () => {
  const enforced = enforcedGateIds({ WEB_QUALITY_ENFORCE: "firefox" });
  const summary = summarizeGateResults([result("firefox", 1)], enforced);

  assert.equal(summary.exitCode, 1);
  assert.deepEqual(
    summary.hardFailures.map((row) => row.id),
    ["firefox"],
  );
  assert.deepEqual(summary.softFailures, []);
});

test("WEB_QUALITY_ENFORCE=all promove todos de uma vez", () => {
  const enforced = enforcedGateIds({ WEB_QUALITY_ENFORCE: "all" });
  assert.equal(
    summarizeGateResults([result("firefox", 1)], enforced).exitCode,
    1,
  );
});

test("sem a variavel, nada e promovido por acidente", () => {
  assert.equal(enforcedGateIds({}).size, 0);
  assert.equal(enforcedGateIds({ WEB_QUALITY_ENFORCE: "" }).size, 0);
  assert.equal(
    enforcedGateIds({ WEB_QUALITY_ENFORCE: " firefox , browser " }).has(
      "firefox",
    ),
    true,
  );
});

test("execucao inteiramente verde sai zero", () => {
  const summary = summarizeGateResults(
    GATES.map((candidate) => ({ ...candidate, code: 0, durationMs: 1 })),
    new Set(),
  );

  assert.equal(summary.exitCode, 0);
  assert.deepEqual(summary.softFailures, []);
});

/**
 * Importar o agregador nao pode disparar os gates — senao este proprio teste
 * rodaria a matriz de Chromium de ~20 minutos dentro da suite do frontend.
 */
test("importar o agregador nao dispara nenhum gate", () => {
  assert.match(aggregatorSource, /const isEntrypoint =/);
  assert.match(aggregatorSource, /if \(isEntrypoint\) \{/);
});
