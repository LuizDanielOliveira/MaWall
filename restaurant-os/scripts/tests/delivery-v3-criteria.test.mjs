import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CRITERIA_PATH,
  EVIDENCE_ENVIRONMENTS,
  EXTERNAL_SOURCES,
  TRACE_PATH,
  blockedLines,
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

test("a CLI executa tambem no Windows e o gate nao vira sucesso vazio", () => {
  const script = fileURLToPath(
    new URL("../check-delivery-v3-criteria.mjs", import.meta.url),
  );
  const result = spawnSync(process.execPath, [script, "--gate"], {
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true,
  });
  assert.equal(result.error, undefined);
  assert.match(result.stdout, /\[delivery-v3\] 230 requisitos/);
  const summary = criteriaSummary(doc);
  const incomplete = ["rejected", "failed", "blocked", "pending"].some(
    (key) => summary.notApproved[key].length > 0,
  );
  assert.equal(result.status, incomplete ? 1 : 0);
});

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

/*
 * V3-MIG06 (incremento 9): FONTE EXTERNA INDISPONIVEL NAO E APROVADA POR
 * DUBLE. O requisito que depende do mundo de fora (provedor, sandbox de
 * parceiro, aparelho) declara a fonte; so evidencia que rodou no ambiente
 * dela aprova. Sem a fonte, bloqueado com motivo — e o gate diz o motivo e
 * como destravar.
 */
const externo = {
  ...base,
  id: "V3-AI01",
  group: "AI",
  external: { source: "mapbox-matrix" },
};

test("V3-MIG06: fonte externa com evidencia de duble, de laboratorio ou sem ambiente NAO aprova", () => {
  for (const environment of ["mock", "local", "integration", undefined]) {
    const item = {
      ...externo,
      evidence: [{ ...base.evidence[0], environment }],
    };
    assert.match(
      criteriaProblems({ requirements: [item] }).join("\n"),
      /depende de mapbox-matrix e nao tem evidencia em "provider"/,
      String(environment),
    );
  }
  // A verificacao aprovada tambem exige o ambiente da fonte, mesmo sem aceite.
  const soVerificado = {
    ...externo,
    acceptance: "not_evaluated",
    evidence: [{ ...base.evidence[0], environment: "mock" }],
  };
  assert.notDeepEqual(criteriaProblems({ requirements: [soVerificado] }), []);
  // Com a evidencia no provedor de verdade, aprova.
  const real = {
    ...externo,
    evidence: [
      { ...base.evidence[0], environment: "mock" },
      { ...base.evidence[0], environment: "provider" },
    ],
  };
  assert.deepEqual(criteriaProblems({ requirements: [real] }), []);
});

test("V3-MIG06: sem a fonte, o requisito fica bloqueado com motivo, e o gate imprime o motivo e como destravar", () => {
  const bloqueado = {
    ...externo,
    verification: "blocked",
    acceptance: "not_evaluated",
    evidence: [{ ...base.evidence[0], environment: "mock" }],
    blockingReason: "sem credencial do Mapbox nesta execucao",
  };
  assert.deepEqual(criteriaProblems({ requirements: [bloqueado] }), []);
  const summary = criteriaSummary({ requirements: [bloqueado, base] });
  assert.deepEqual(summary.notApproved.blocked, ["V3-AI01"]);
  assert.deepEqual(summary.blockedDetails, [
    {
      id: "V3-AI01",
      reason: "sem credencial do Mapbox nesta execucao",
      source: "mapbox-matrix",
      unblock: EXTERNAL_SOURCES["mapbox-matrix"].unblock,
    },
  ]);
  const linhas = blockedLines(summary.blockedDetails);
  assert.match(linhas, /V3-AI01: sem credencial do Mapbox nesta execucao/);
  assert.match(linhas, /fonte externa mapbox-matrix — destravar: /);
  // Sem motivo continua reprovado pela regra de sempre.
  assert.notDeepEqual(
    criteriaProblems({
      requirements: [{ ...bloqueado, blockingReason: null }],
    }),
    [],
  );
});

test("V3-MIG06: fonte desconhecida e ambiente fora do vocabulario sao reprovados; o documento nomeia a fonte", () => {
  assert.notDeepEqual(
    criteriaProblems({
      requirements: [{ ...externo, external: { source: "qualquer-coisa" } }],
    }),
    [],
  );
  assert.notDeepEqual(
    criteriaProblems({
      requirements: [
        { ...base, evidence: [{ ...base.evidence[0], environment: "nuvem" }] },
      ],
    }),
    [],
  );
  for (const [id, source] of Object.entries(EXTERNAL_SOURCES)) {
    assert.ok(EVIDENCE_ENVIRONMENTS.includes(source.environment), id);
    assert.ok(source.unblock.trim().length > 0, id);
  }
  const markdown = traceMarkdown({
    requirements: [
      {
        ...externo,
        verification: "blocked",
        acceptance: "not_evaluated",
        evidence: [],
        blockingReason: "sem credencial",
      },
    ],
  });
  assert.match(markdown, /fonte externa: mapbox-matrix \(provider\)/);
});

test("valor fora do vocabulario e reprovado (medido nao e um estado de aceitacao)", () => {
  assert.notDeepEqual(
    criteriaProblems({ requirements: [{ ...base, acceptance: "medido" }] }),
    [],
  );
});
