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
 * Um gate soft SINTETICO para os testes da maquinaria.
 *
 * Ate 09/08/2026 esses testes usavam o `firefox` real como cobaia — e quando ele
 * foi promovido a bloqueante, quatro testes de maquinaria quebraram junto,
 * sem que a maquinaria tivesse mudado nada. Amarrar a prova de "soft vermelho
 * nao reprova" a qual gate por acaso esta soft hoje e o mesmo erro que este
 * arquivo existe para nao repetir: prova acoplada ao acaso da configuracao.
 * A catraca (qual gate e soft) continua congelada abaixo, e separada.
 */
const softSintetico = (code) => ({
  id: "cobaia",
  script: "nao-existe.mjs",
  soft: "gate sintetico dos testes de maquinaria — nunca entra em GATES",
  code,
  durationMs: 1,
});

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
  // A lista pode estar VAZIA — e desde 09/08/2026 ela esta. O que a regra
  // manda e que, se alguem voltar a adicionar um, venha com motivo escrito.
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
 * O orcamento de gates nao-bloqueantes e uma catraca que so encolhe, e em
 * 09/08/2026 ela chegou a ZERO: `journey` e `firefox` foram promovidos depois de
 * passarem no runner de verdade (journey em tres execucoes consecutivas,
 * firefox em duas). A partir daqui, adicionar um gate soft e um ato deliberado
 * que precisa MEXER nesta lista — nao um efeito colateral de esquecer o campo.
 */
test("a lista de gates soft e exatamente a que foi justificada", () => {
  assert.deepEqual(
    GATES.filter((candidate) => candidate.soft).map(
      (candidate) => candidate.id,
    ),
    [],
  );
});

/**
 * O smoke de JORNADA cobre um bloco INTEIRO do veredito (jornada em navegador,
 * pt-BR/en-US e estado vazio), e desde 09/08/2026 ele REPROVA. Nasceu soft
 * porque depende de geometria de ponteiro e nunca tinha visto o Chromium do
 * runner; passou la em `9dbe043c`, `49f6d7b6` e `8dcc130b`.
 */
test("o smoke de jornada bloqueia — ja passou no runner", () => {
  const journey = gate("journey");
  assert.ok(journey, "gate journey sumiu do agregador");
  assert.equal(journey.script, "check-web-journey-smoke.mjs");
  assert.ok(
    journey.slow,
    "a jornada roda navegador: precisa estar marcada como lenta",
  );
  assert.equal(
    journey.soft,
    undefined,
    "journey voltou a ser soft: so volte com motivo escrito e uma execucao vermelha que justifique",
  );
});

test("a jornada roda ANTES do segundo motor, e depois dos gates estaticos", () => {
  const ids = GATES.map((candidate) => candidate.id);
  assert.ok(ids.indexOf("journey") > ids.indexOf("i18n"));
  assert.ok(ids.indexOf("journey") < ids.indexOf("firefox"));
});

/**
 * O Firefox foi o caso que deu origem a este arquivo: entrou bloqueando sem
 * nunca ter falado com um Gecko real. Ele volta a bloquear agora pelo caminho
 * certo — depois de DUAS execucoes verdes no runner, e nao uma, porque o modo
 * de falha temido aqui era ambiental, e ambiente que funciona uma vez ainda
 * pode ser sorte.
 */
test("o smoke de Firefox bloqueia — ja passou no runner, duas vezes", () => {
  const firefox = gate("firefox");
  assert.ok(firefox, "gate firefox sumiu do agregador");
  assert.equal(firefox.script, "check-web-firefox-smoke.mjs");
  assert.equal(
    firefox.soft,
    undefined,
    "firefox voltou a ser soft: so volte com motivo escrito e uma execucao vermelha que justifique",
  );
});

test("gate soft vermelho NAO reprova a execucao", () => {
  const summary = summarizeGateResults(
    [result("bundle", 0), softSintetico(1)],
    new Set(),
  );

  assert.equal(summary.exitCode, 0);
  assert.deepEqual(
    summary.softFailures.map((row) => row.id),
    ["cobaia"],
  );
  assert.deepEqual(summary.hardFailures, []);
});

test("gate soft vermelho continua VISIVEL — nao vira verde", () => {
  const summary = summarizeGateResults(
    [result("bundle", 0), softSintetico(1)],
    new Set(),
  );

  assert.equal(summary.marks.cobaia, "SOFT");
  assert.equal(summary.marks.bundle, "PASS");
});

test("gate bloqueante vermelho reprova, como sempre reprovou", () => {
  const summary = summarizeGateResults(
    [result("bundle", 1), softSintetico(0)],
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
    [result("a11y", 1), softSintetico(1)],
    new Set(),
  );

  assert.equal(summary.exitCode, 1);
  assert.deepEqual(
    summary.hardFailures.map((row) => row.id),
    ["a11y"],
  );
  assert.deepEqual(
    summary.softFailures.map((row) => row.id),
    ["cobaia"],
  );
});

/**
 * A PROMOCAO PONTUAL. Apagar o campo `soft` e o passo definitivo (foi o que
 * `journey` e `firefox` receberam em 09/08/2026); esta variavel continua sendo
 * o caminho para exigir um gate soft NOVO num job especifico ou num rerun, sem
 * editar codigo — e por isso ela segue provada mesmo com a lista vazia.
 */
test("WEB_QUALITY_ENFORCE promove um gate soft a bloqueante", () => {
  const enforced = enforcedGateIds({ WEB_QUALITY_ENFORCE: "cobaia" });
  const summary = summarizeGateResults([softSintetico(1)], enforced);

  assert.equal(summary.exitCode, 1);
  assert.deepEqual(
    summary.hardFailures.map((row) => row.id),
    ["cobaia"],
  );
  assert.deepEqual(summary.softFailures, []);
});

test("WEB_QUALITY_ENFORCE=all promove todos de uma vez", () => {
  const enforced = enforcedGateIds({ WEB_QUALITY_ENFORCE: "all" });
  assert.equal(summarizeGateResults([softSintetico(1)], enforced).exitCode, 1);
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
