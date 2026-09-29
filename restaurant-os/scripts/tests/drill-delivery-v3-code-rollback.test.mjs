import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_TARGET,
  SCENARIO_MATCH,
  SUITES,
  jestTotals,
  migrationOverlay,
  parseOptions,
  registerScenario,
  treeEntries,
  verdictOf,
} from "../drill-delivery-v3-code-rollback.mjs";

/**
 * O ENSAIO DO ROLLBACK DE CODIGO DA V3 (V3-MIG04) NAO PODE APROVAR O QUE NAO
 * RODOU. As partes puras do script: argumentos, sobreposicao de migracoes
 * (historia divergente recusada), registro idempotente do cenario, leitura
 * dos totais do jest e o veredito.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("argumentos: workdir e report obrigatorios, workdir fora do repositorio, alvo padrao pre-V3", () => {
  const ok = parseOptions(["--workdir=/tmp/ensaio", "--report=/tmp/r.json"]);
  assert.equal(ok.target, DEFAULT_TARGET);
  assert.equal(ok.reuse, false);
  assert.equal(
    parseOptions([
      "--workdir=/tmp/ensaio",
      "--report=/tmp/r.json",
      "--target=abc1234",
      "--reuse",
    ]).target,
    "abc1234",
  );
  assert.throws(() => parseOptions(["--report=/tmp/r.json"]), /--workdir/);
  assert.throws(() => parseOptions(["--workdir=/tmp/ensaio"]), /--report/);
  assert.throws(
    () =>
      parseOptions([
        `--workdir=${join(ROOT, "tmp-ensaio")}`,
        "--report=/tmp/r.json",
      ]),
    /fora do repositorio/,
  );
  assert.throws(
    () => parseOptions(["--workdir=/tmp/a", "--report=/tmp/r.json", "--apply"]),
    /desconhecida/,
  );
  assert.throws(
    () =>
      parseOptions([
        "--workdir=/tmp/a",
        "--workdir=/tmp/b",
        "--report=/tmp/r.json",
      ]),
    /duplicado/,
  );
});

test("sobreposicao: so as migracoes que faltam no alvo, e historia divergente e recusada", () => {
  assert.deepEqual(
    migrationOverlay(["001_a", "002_b"], ["003_c", "001_a", "002_b", "004_d"]),
    ["003_c", "004_d"],
  );
  assert.deepEqual(migrationOverlay(["001_a"], ["001_a"]), []);
  assert.throws(
    () => migrationOverlay(["001_a", "002_so_no_alvo"], ["001_a", "003_c"]),
    /historia divergente.*002_so_no_alvo/,
  );
});

test("a lista do alvo vem do git: so os diretorios de `ls-tree`, nunca o arquivo de trava", () => {
  const output = [
    "040000 tree 1111111111111111111111111111111111111111\t20260926160000_b",
    "100644 blob 2222222222222222222222222222222222222222\tmigration_lock.toml",
    "040000 tree 3333333333333333333333333333333333333333\t20260101000000_a",
    "",
  ].join("\n");
  assert.deepEqual(treeEntries(output), [
    "20260101000000_a",
    "20260926160000_b",
  ]);
});

test("registro do cenario: entra uma vez so, e a lista precisa existir", () => {
  const original = JSON.stringify({
    testMatch: ["<rootDir>/a.integration.spec.ts"],
  });
  const once = registerScenario(original);
  const twice = registerScenario(once);
  assert.equal(once, twice);
  assert.deepEqual(JSON.parse(once).testMatch, [
    "<rootDir>/a.integration.spec.ts",
    SCENARIO_MATCH,
  ]);
  assert.throws(() => registerScenario("{}"), /testMatch/);
});

test("totais do jest: le a ultima linha de suites e de testes, com falhos e pulados", () => {
  const output = [
    "PASS src/delivery/x.integration.spec.ts",
    "Test Suites: 1 failed, 8 passed, 9 total",
    "Tests:       1 failed, 2 skipped, 63 passed, 66 total",
  ].join("\n");
  assert.deepEqual(jestTotals(output), {
    suites: { passed: 8, failed: 1, skipped: 0, todo: 0, total: 9 },
    tests: { passed: 63, failed: 1, skipped: 2, todo: 0, total: 66 },
  });
  assert.deepEqual(jestTotals("nada rodou"), { suites: null, tests: null });
});

test("veredito: compativel so com TODA suite verde, com testes, sem pulado; o que nao rodou nao aprova", () => {
  const green = (name) => ({
    name,
    exitCode: 0,
    tests: { passed: 3, failed: 0, skipped: 0, todo: 0, total: 3 },
  });
  const all = SUITES.map((suite) => green(suite.name));
  assert.equal(verdictOf(all), "CODIGO_N1_COMPATIVEL_COM_SCHEMA_N");
  const cases = [
    all.slice(1),
    [{ ...all[0], exitCode: 1 }, ...all.slice(1)],
    [{ ...all[0], tests: null }, ...all.slice(1)],
    [
      { ...all[0], tests: { ...all[0].tests, total: 0, passed: 0 } },
      ...all.slice(1),
    ],
    [
      { ...all[0], tests: { ...all[0].tests, failed: 1, passed: 2 } },
      ...all.slice(1),
    ],
    [
      { ...all[0], tests: { ...all[0].tests, skipped: 1, passed: 2 } },
      ...all.slice(1),
    ],
  ];
  for (const runs of cases) {
    assert.equal(
      verdictOf(runs),
      "CODIGO_N1_INCOMPATIVEL",
      JSON.stringify(runs),
    );
  }
});

test("o cenario que o ensaio copia existe e o primeiro da lista e ele", () => {
  assert.ok(
    existsSync(join(ROOT, "scripts/rollback/n1-com-fatos-v3.rollback.ts")),
  );
  assert.equal(SUITES[0].pattern, "src/delivery/n1-com-fatos-v3");
});
