import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflow = await readFile(
  new URL("../../../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);

test("CI executa os contratos operacionais novos antes do candidato de release", () => {
  for (const command of [
    "pnpm check:production-observability",
    "pnpm test:db-backup",
    "pnpm test:synthetic-monitor",
    "pnpm test:external-watchdog",
  ]) {
    assert.equal(workflow.includes(command), true, command);
  }
});

test("CI materializa a ancora exata antes de cada validacao de Program Truth", () => {
  const validator =
    /(?:node \.\/scripts\/check-program-truth\.mjs|pnpm check:program-truth)/gu;
  const materializations = [
    ...workflow.matchAll(
      /node \.\/scripts\/materialize-program-truth-baseline\.mjs/gu,
    ),
  ];
  const validations = [...workflow.matchAll(validator)];

  assert.equal(materializations.length, 2);
  assert.equal(validations.length, 2);
  for (let index = 0; index < validations.length; index += 1) {
    assert.equal(
      materializations[index].index < validations[index].index,
      true,
      `materializacao ${index + 1} precisa anteceder a validacao correspondente`,
    );
  }
});
