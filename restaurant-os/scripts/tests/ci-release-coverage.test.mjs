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

test("CI exige cupom e vale no mesmo perfil condicional ligado ao SHA do candidato", () => {
  const block = workflow.match(
    /      - name: Enforce public storefront browser gate \(online payment and public link profiles\)([\s\S]*?)(?=\r?\n      - name:)/u,
  )?.[1];
  assert.ok(block, "perfil condicional precisa continuar no CI automatico");
  assert.match(block, /--include-conditional-online-payment/u);
  assert.match(block, /--include-conditional-public-link/u);
  assert.match(
    block,
    /BROWSER_QUALITY_SOURCE_SHA: \$\{\{ env\.CANDIDATE_SHA \}\}/u,
  );
  assert.match(
    block,
    /--report=artifacts\/menu-browser-quality\/online-payment-\$\{\{ env\.CANDIDATE_SHA \}\}\.json/u,
  );
  assert.doesNotMatch(
    block,
    /continue-on-error|update-baseline|workflow_dispatch/u,
  );
  const fullQuality = workflow.match(
    /  full-quality:\r?\n([\s\S]*?)(?=\r?\n  [a-z][a-z-]+:)/u,
  )?.[1];
  assert.match(fullQuality ?? "", /timeout-minutes: 40/u);
});
