import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  ATTESTATION_DIR,
  attestationShapeProblems,
  computeSubject,
  intrinsicProblems,
  requiredLanesForPlan,
  verifyCommit,
} from "../lib/gate-attestation.mjs";
import {
  defaultContextBase,
  verifyRevision,
} from "../gate-verify-attestation.mjs";
import {
  buildAttestation,
  createSandbox,
  fixedPlanner,
  writeAttestation,
} from "./helpers/git-sandbox.mjs";

/*
 * ATESTACAO DO GATE LOCAL — o que substitui o check-run do GitHub Actions
 * (decisao do dono de 09/10/2026). Estas provas prendem o vinculo entre a
 * atestacao e o commit: o SUJEITO (arvore sem o diretorio de atestacoes), a
 * igualdade de arvore no merge (regra do #418) e cada motivo de recusa.
 */

function featureWithAttestation(sandbox) {
  sandbox.run(["checkout", "--quiet", "-b", "feature"]);
  const candidate = sandbox.commit("feat: muda a api", {
    "restaurant-os/services/api/src/app.ts": "export const app = 2;\n",
  });
  const doc = buildAttestation(sandbox, candidate, { base: sandbox.initial });
  const path = writeAttestation(sandbox, doc);
  const withEvidence = sandbox.commit("chore(gate): atesta");
  return { candidate, withEvidence, doc, path };
}

test("o sujeito ignora so o diretorio de atestacoes", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const before = computeSubject(sandbox.git, sandbox.initial);
  sandbox.write(`${ATTESTATION_DIR}/qualquer.json`, "{}\n");
  const evidenceOnly = sandbox.commit("so evidencia");
  const after = computeSubject(sandbox.git, evidenceOnly);
  assert.equal(after.digest, before.digest);
  assert.notEqual(after.tree, before.tree);
  assert.deepEqual(
    after.excluded.map((entry) => entry.path),
    [`${ATTESTATION_DIR}/qualquer.json`],
  );

  // Diretorio vizinho com prefixo parecido NAO e excluido.
  const sibling = sandbox.commit("vizinho", {
    "restaurant-os/docs/releases/evidence/gatex/a.json": "{}\n",
  });
  assert.notEqual(computeSubject(sandbox.git, sibling).digest, before.digest);
  // Qualquer byte de codigo muda o sujeito.
  const code = sandbox.commit("codigo", {
    "restaurant-os/services/api/src/app.ts": "export const app = 3;\n",
  });
  assert.notEqual(computeSubject(sandbox.git, code).digest, before.digest);
});

test("atestacao commitada na branch vale para a branch, o merge commit e o squash", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const { candidate, withEvidence } = featureWithAttestation(sandbox);
  const planFor = fixedPlanner();

  const onBranch = verifyCommit(sandbox.git, withEvidence, {
    contextBase: sandbox.initial,
    planFor,
  });
  assert.equal(onBranch.verified, true, JSON.stringify(onBranch.candidates));
  assert.equal(onBranch.accepted.attestedCommit, candidate);

  sandbox.run(["checkout", "--quiet", "main"]);
  sandbox.run([
    "merge",
    "--quiet",
    "--no-ff",
    "-m",
    "Merge feature",
    "feature",
  ]);
  const merge = sandbox.run(["rev-parse", "HEAD"]);
  const mergeResult = verifyCommit(sandbox.git, merge, {
    contextBase: sandbox.initial,
    planFor,
  });
  assert.equal(mergeResult.verified, true);
  assert.equal(
    mergeResult.tree,
    sandbox.run(["rev-parse", `${withEvidence}^{tree}`]),
  );

  sandbox.run(["reset", "--quiet", "--hard", sandbox.initial]);
  sandbox.run(["merge", "--quiet", "--squash", "feature"]);
  sandbox.run(["commit", "--quiet", "-m", "squash"]);
  const squash = sandbox.run(["rev-parse", "HEAD"]);
  assert.equal(
    verifyCommit(sandbox.git, squash, { contextBase: sandbox.initial, planFor })
      .verified,
    true,
  );
  // O candidato sozinho nao carrega a atestacao na propria arvore.
  assert.equal(
    verifyCommit(sandbox.git, candidate, {
      contextBase: sandbox.initial,
      planFor,
    }).verified,
    false,
  );
  // ...mas e aceito quando a ponta empurrada a carrega (fonte extra).
  assert.equal(
    verifyCommit(sandbox.git, candidate, {
      contextBase: sandbox.initial,
      sources: [withEvidence],
      planFor,
    }).verified,
    true,
  );
});

test("merge que combinou arvores porque a main andou perde a atestacao", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  featureWithAttestation(sandbox);
  sandbox.run(["checkout", "--quiet", "main"]);
  const moved = sandbox.commit("main andou", {
    "restaurant-os/apps/web/x.ts": "export const x = 1;\n",
  });
  sandbox.run([
    "merge",
    "--quiet",
    "--no-ff",
    "-m",
    "Merge feature",
    "feature",
  ]);
  const merge = sandbox.run(["rev-parse", "HEAD"]);
  const result = verifyCommit(sandbox.git, merge, {
    contextBase: moved,
    planFor: fixedPlanner(),
  });
  assert.equal(result.verified, false);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].sameSubject, false);
});

const rejectionCases = [
  [
    "resultado FAIL",
    (doc) => ({ ...doc, result: "FAIL", problems: ["GATE_SAIDA_NAO_ZERO"] }),
    "RESULTADO_FAIL",
  ],
  [
    "52 de 53 etapas",
    (doc) => ({
      ...doc,
      gate: {
        ...doc.gate,
        stepsPassed: 2,
        steps: doc.gate.steps.map((step, index) =>
          index === 2 ? { ...step, status: "FALHA", exit: 1 } : step,
        ),
      },
    }),
    "GATE_ETAPAS_2_DE_3",
  ],
  [
    "etapa indeterminada",
    (doc) => ({
      ...doc,
      gate: {
        ...doc.gate,
        steps: doc.gate.steps.map((s, i) =>
          i === 0 ? { ...s, status: "INDETERMINADO" } : s,
        ),
      },
    }),
    "GATE_ETAPA_1_INDETERMINADO",
  ],
  [
    "node divergente",
    (doc) => ({
      ...doc,
      toolchain: { ...doc.toolchain, node: "v22.23.2", pnpmNode: "v22.23.2" },
    }),
    "NODE_DIVERGENTE",
  ],
  [
    "pnpm divergente",
    (doc) => ({ ...doc, toolchain: { ...doc.toolchain, pnpm: "11.25.0" } }),
    "PNPM_DIVERGENTE",
  ],
  [
    "HEAD mudou durante o gate",
    (doc) => ({ ...doc, after: "f".repeat(40) }),
    "HEAD_MUDOU_DURANTE_O_GATE",
  ],
  [
    "gate alterou arquivo versionado",
    (doc) => ({ ...doc, trackedAtEnd: " M restaurant-os/x.ts" }),
    "ARQUIVO_VERSIONADO_ALTERADO_PELO_GATE",
  ],
  [
    "modo sem banco",
    (doc) => ({ ...doc, gate: { ...doc.gate, mode: "local" } }),
    "GATE_MODO_NAO_REQUIRED",
  ],
  [
    "comando nao canonico",
    (doc) => ({
      ...doc,
      gate: { ...doc.gate, command: "node ./scripts/gate-local.mjs" },
    }),
    "GATE_COMANDO_NAO_CANONICO",
  ],
  [
    "sem Redis",
    (doc) => ({
      ...doc,
      environment: { ...doc.environment, REDIS_URL: false },
    }),
    "AMBIENTE_SEM_REDIS_URL",
  ],
  [
    "semgrep indisponivel",
    (doc) => ({
      ...doc,
      lanes: {
        ...doc.lanes,
        semgrep: { ...doc.lanes.semgrep, status: "INDISPONIVEL" },
      },
    }),
    "FAIXA_semgrep_INDISPONIVEL",
  ],
  [
    "codeql declarado como PASS",
    (doc) => ({
      ...doc,
      lanes: { ...doc.lanes, codeql: { ...doc.lanes.codeql, status: "PASS" } },
    }),
    "FAIXA_codeql_DECLARADA",
  ],
  [
    "sem a decisao do dono",
    (doc) => ({ ...doc, decision: "outra.md" }),
    "DECISAO_DO_DONO_AUSENTE",
  ],
  [
    "chave extra",
    (doc) => ({ ...doc, aprovadoPor: "alguem" }),
    "$:CHAVES_DIVERGENTES",
  ],
];

for (const [name, patch, expected] of rejectionCases) {
  test(`recusa: ${name}`, (t) => {
    const sandbox = createSandbox();
    t.after(sandbox.cleanup);
    sandbox.run(["checkout", "--quiet", "-b", "feature"]);
    const candidate = sandbox.commit("feat", {
      "restaurant-os/services/api/src/app.ts": "export const app = 9;\n",
    });
    writeAttestation(
      sandbox,
      buildAttestation(sandbox, candidate, { base: sandbox.initial, patch }),
      `20261009T120000Z-${candidate}.json`,
    );
    const head = sandbox.commit("chore(gate): atesta");
    const result = verifyCommit(sandbox.git, head, {
      contextBase: sandbox.initial,
      planFor: fixedPlanner(),
    });
    assert.equal(result.verified, false);
    assert.ok(
      result.candidates[0].problems.includes(expected),
      `${expected} ausente em ${result.candidates[0].problems.join(", ")}`,
    );
  });
}

test("recusa: diff que toca dependencia exige a auditoria que a atestacao nao rodou", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const { withEvidence } = featureWithAttestation(sandbox);
  const result = verifyCommit(sandbox.git, withEvidence, {
    contextBase: sandbox.initial,
    planFor: fixedPlanner({ dependencies: "true" }),
  });
  assert.equal(result.verified, false);
  assert.ok(
    result.candidates[0].problems.includes(
      "FAIXA_dependencyAudit_EXIGIDA_PELO_DIFF",
    ),
  );
});

test("recusa: varredura de segredo que nao cobre o intervalo da main", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const { withEvidence, candidate } = featureWithAttestation(sandbox);
  // A atestacao varreu so candidate^..candidate; a main antiga e anterior.
  const contextBase = sandbox.initial;
  sandbox.run(["checkout", "--quiet", "-b", "outra", contextBase]);
  const unrelated = sandbox.commit("fora da linha", { "outra.txt": "x\n" });
  sandbox.run(["checkout", "--quiet", "feature"]);
  const narrow = buildAttestation(sandbox, candidate, {
    base: sandbox.initial,
    started: "2026-10-09T13:00:00.000Z",
    patch: (doc) => ({
      ...doc,
      lanes: {
        ...doc.lanes,
        secretScan: { ...doc.lanes.secretScan, base: unrelated },
      },
    }),
  });
  sandbox.run(["rm", "--quiet", "-r", ATTESTATION_DIR]);
  writeAttestation(sandbox, narrow);
  const head = sandbox.commit("chore(gate): atesta de novo");
  assert.notEqual(head, withEvidence);
  const result = verifyCommit(sandbox.git, head, {
    contextBase,
    planFor: fixedPlanner(),
  });
  assert.equal(result.verified, false);
  assert.ok(result.candidates[0].problems.includes("SEGREDO_NAO_COBRE_O_DIFF"));
});

test("recusa: arquivo estranho no diretorio excluido do sujeito reprova tudo", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const { withEvidence } = featureWithAttestation(sandbox);
  sandbox.write(`${ATTESTATION_DIR}/codigo.mjs`, "export default 1;\n");
  const head = sandbox.commit("contrabando");
  assert.equal(
    computeSubject(sandbox.git, head).digest,
    computeSubject(sandbox.git, withEvidence).digest,
  );
  const result = verifyCommit(sandbox.git, head, {
    contextBase: sandbox.initial,
    planFor: fixedPlanner(),
  });
  assert.equal(result.verified, false);
  assert.ok(
    result.directoryProblems.some((problem) =>
      problem.includes("DIRETORIO_ARQUIVO_ESTRANHO"),
    ),
  );
});

test("recusa: JSON com chave duplicada e nome que nao bate com o commit", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  sandbox.run(["checkout", "--quiet", "-b", "feature"]);
  const candidate = sandbox.commit("feat", {
    "restaurant-os/services/api/src/app.ts": "export const app = 5;\n",
  });
  const doc = buildAttestation(sandbox, candidate, { base: sandbox.initial });
  const duplicated = JSON.stringify(doc, null, 2).replace(
    '"result": "PASS",',
    '"result": "FAIL",\n  "result": "PASS",',
  );
  writeAttestation(sandbox, duplicated, `20261009T120000Z-${candidate}.json`);
  writeAttestation(sandbox, doc, `20261009T120000Z-${"e".repeat(40)}.json`);
  const head = sandbox.commit("chore(gate): atesta");
  const result = verifyCommit(sandbox.git, head, {
    contextBase: sandbox.initial,
    planFor: fixedPlanner(),
  });
  assert.equal(result.verified, false);
  assert.ok(
    result.directoryProblems.some((problem) =>
      problem.includes("ATESTACAO_JSON_INVALIDO"),
    ),
  );
  assert.ok(
    result.candidates.some((entry) =>
      entry.problems.includes("NOME_SHA_DIVERGENTE"),
    ),
  );
});

test("o veredito de forma e o veredito intrinseco aceitam a atestacao canonica", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const doc = buildAttestation(sandbox, sandbox.initial, {
    base: sandbox.initial,
  });
  assert.deepEqual(attestationShapeProblems(doc), []);
  assert.deepEqual(intrinsicProblems(doc), []);
  assert.deepEqual(
    requiredLanesForPlan({ dependencies: "false", program_truth: "false" }),
    {
      programTruth: false,
      semgrep: true,
      dependencyAudit: false,
      secretScan: true,
      codeql: false,
    },
  );
  // Plano ilegivel falha fechado: tudo exigido.
  assert.equal(requiredLanesForPlan({}).dependencyAudit, true);
  assert.equal(requiredLanesForPlan({}).programTruth, true);
});

test("verifyRevision: base padrao e leitura de atestacao ainda nao commitada", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  sandbox.run(["update-ref", "refs/remotes/origin/main", sandbox.initial]);
  sandbox.run(["checkout", "--quiet", "-b", "feature"]);
  const candidate = sandbox.commit("feat", {
    "restaurant-os/services/api/src/app.ts": "export const app = 7;\n",
  });
  assert.equal(defaultContextBase(sandbox.git, candidate), sandbox.initial);

  const doc = buildAttestation(sandbox, candidate, { base: sandbox.initial });
  writeAttestation(sandbox, doc);
  const planFor = fixedPlanner();
  assert.equal(
    verifyRevision(sandbox.git, "HEAD", { planFor }).verified,
    false,
  );
  assert.equal(
    verifyRevision(sandbox.git, "HEAD", { planFor, includeWorktree: true })
      .verified,
    true,
  );

  // Arquivo estranho no disco tambem reprova o modo worktree.
  writeFileSync(join(sandbox.repo, ATTESTATION_DIR, "rascunho.txt"), "x");
  assert.equal(
    verifyRevision(sandbox.git, "HEAD", { planFor, includeWorktree: true })
      .verified,
    false,
  );
});
