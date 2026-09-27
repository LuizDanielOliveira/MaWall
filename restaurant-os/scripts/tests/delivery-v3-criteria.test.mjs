import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CRITERIA_PATH,
  TRACE_PATH,
  criteriaProblems,
  criteriaSummary,
  traceMarkdown,
} from "../check-delivery-v3-criteria.mjs";

/**
 * A MATRIZ DA V3 NAO PODE MENTIR SOBRE SI MESMA.
 *
 * Este teste nao exige que tudo esteja aprovado (isso e o `--gate` do
 * escopo). Ele exige que nenhuma aprovacao exista sem prova, que o
 * vocabulario seja fechado e que os 230 requisitos do roteiro continuem
 * registrados — um requisito que some da matriz nao pode ser a forma de
 * "fechar" a tabela.
 */
const doc = JSON.parse(readFileSync(CRITERIA_PATH, "utf8"));

test("a matriz real e consistente", () => {
  assert.deepEqual(criteriaProblems(doc), []);
});

test("os 100 cenarios V3 e os 130 herdados continuam registrados", () => {
  const ids = doc.requirements.map((item) => item.id);
  assert.equal(ids.filter((id) => id.startsWith("V3-")).length, 100);
  assert.equal(ids.filter((id) => id.startsWith("V2-")).length, 130);
  const summary = criteriaSummary(doc);
  assert.equal(summary.total, 230);
});

const base = {
  id: "V3-PHY01",
  group: "PHY",
  implementation: "implemented",
  integration: "integrated",
  verification: "passed",
  acceptance: "approved",
  evidence: [
    {
      command: "pnpm --filter api test:integration",
      sha: "abc1234",
      result: "2 passed",
    },
  ],
  blockingReason: null,
};

test("aprovado sem verificacao aprovada, sem evidencia ou so implementado e reprovado", () => {
  const cases = [
    { ...base, verification: "not_run" },
    { ...base, evidence: [] },
    { ...base, implementation: "partial" },
    { ...base, integration: "not_integrated" },
    { ...base, evidence: [{ command: "x", sha: "zzz", result: "ok" }] },
  ];
  for (const item of cases) {
    assert.notDeepEqual(
      criteriaProblems({ requirements: [item] }),
      [],
      JSON.stringify(item),
    );
  }
  assert.deepEqual(criteriaProblems({ requirements: [base] }), []);
});

test("bloqueado exige motivo e nao conta como aprovado no resumo", () => {
  const blocked = {
    ...base,
    verification: "blocked",
    acceptance: "not_evaluated",
    evidence: [],
    blockingReason: null,
  };
  assert.notDeepEqual(criteriaProblems({ requirements: [blocked] }), []);
  const withReason = { ...blocked, blockingReason: "sem aparelho fisico" };
  assert.deepEqual(criteriaProblems({ requirements: [withReason] }), []);
  const summary = criteriaSummary({ requirements: [withReason, base] });
  assert.deepEqual(summary.notApproved.blocked, ["V3-PHY01"]);
});

test("rastreabilidade.md e exatamente o que a matriz gera (nunca editada a mao)", () => {
  assert.equal(
    readFileSync(TRACE_PATH, "utf8"),
    traceMarkdown(doc),
    "rode: node scripts/check-delivery-v3-criteria.mjs --write-trace",
  );
});

test("campos de rastreabilidade tem tipo fechado e aparecem no documento", () => {
  assert.notDeepEqual(
    criteriaProblems({ requirements: [{ ...base, paths: "src/x.ts" }] }),
    [],
  );
  assert.notDeepEqual(
    criteriaProblems({ requirements: [{ ...base, tests: [""] }] }),
    [],
  );
  const traced = {
    ...base,
    paths: ["services/api/src/delivery/physical-completion.ts"],
    tests: ["V3-PHY01 conclui antes de recolher"],
    decision: "um nucleo so",
  };
  assert.deepEqual(criteriaProblems({ requirements: [traced] }), []);
  const markdown = traceMarkdown({ requirements: [traced] });
  assert.match(markdown, /physical-completion\.ts/);
  assert.match(markdown, /teste: V3-PHY01 conclui antes de recolher/);
  assert.match(
    markdown,
    /`abc1234` pnpm --filter api test:integration → 2 passed/,
  );
});

test("valor fora do vocabulario e reprovado (medido nao e um estado de aceitacao)", () => {
  assert.notDeepEqual(
    criteriaProblems({ requirements: [{ ...base, acceptance: "medido" }] }),
    [],
  );
});
