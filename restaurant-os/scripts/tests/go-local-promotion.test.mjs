import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import test from "node:test";

import {
  ALLOWED_SIGNERS_PATH,
  GO_DECISION_PATH,
  GO_RECEIPT_DIR,
  receiptBytes,
} from "../lib/go-local-receipt.mjs";
import {
  browserProfilesCovered,
  evaluateGoPromotion,
  securityEvidenceProblems,
  selectRunEvidence,
} from "../lib/go-local-promotion.mjs";
import { RAILWAY_RELEASE_SERVICES } from "../lib/railway-inventory.mjs";
import {
  CANDIDATE_MANIFEST_REPO_PATH,
  RAILWAY_INVENTORY_REPO_PATH,
} from "../lib/release-runner.mjs";
import {
  RELEASE_SCOPE_REPO_PATH,
  evaluateProgramGates,
  evaluateProofs,
} from "../lib/release-scope.mjs";
import { writeReceiptBundle } from "../release-promote.mjs";
import { verifyGo } from "../release-verify-go.mjs";
import { ATTESTATION_DIR } from "../lib/gate-attestation.mjs";
import { createSandbox } from "./helpers/git-sandbox.mjs";
import {
  CAPTURED_AT,
  CONTEXT,
  DEPLOYED_AT,
  PRODUCTION_SHA,
  PROGRAM_TRUTH,
  SCOPE,
  allValidEntries,
} from "./helpers/go-w1-fixtures.mjs";
import { generateEd25519, sshsigSign } from "./helpers/sshsig.mjs";

/*
 * PROMOCAO GO LOCAL DE PONTA A PONTA (11/10/2026), num repositorio git
 * descartavel: avaliar, escrever o recibo, assinar, commitar e conferir — e
 * cada adulteracao depois da assinatura reprovando. As partes pesadas (fase
 * do manifesto, atestacao do gate, Program Truth, git diff da implantacao)
 * sao injetadas; o que e testado aqui e o recibo, o sujeito, a assinatura e
 * a regra de que promover e conferir sao a MESMA avaliacao.
 */

const NOW = "2026-10-14T13:00:00.000Z";
const PRINCIPAL = "dono@mawall";

function runDocs(sha) {
  const phases = [{ name: "candidate-identity", status: "PASS" }];
  const promotion = {
    decision: "PENDING_FINAL_GATES",
    promotionEligible: false,
    blockerCodes: [],
  };
  const lane = (status = "PASS") => ({ required: true, status });
  return {
    preflight: {
      gate: "REL-00-preflight",
      result: "PASS",
      failedPhase: null,
      candidate: { sha },
      promotion,
      phases,
      finishedAt: "2026-10-14T12:30:00.000Z",
    },
    verify: {
      gate: "REL-00-candidate-verification",
      result: "PASS",
      failedPhase: null,
      candidate: { sha },
      promotion,
      phases,
      finishedAt: "2026-10-14T12:40:00.000Z",
    },
    security: {
      head: sha,
      lanes: {
        programTruth: lane(),
        semgrep: lane(),
        dependencyAudit: lane(),
        secretScan: lane(),
        codeql: { required: false, status: "SEM_EQUIVALENTE_LOCAL" },
      },
    },
    browser: {
      gate: "menu-browser-quality",
      status: "passed",
      sourceSha: sha,
      finishedAt: "2026-10-14T12:50:00.000Z",
      capabilityProfiles: {
        conditionalDelivery: { status: "requested" },
        conditionalOnlinePayment: { status: "requested" },
        publicLink: { status: "requested" },
      },
    },
  };
}

const asSources = (docs) =>
  Object.fromEntries(
    Object.entries(docs).map(([kind, doc]) => [
      kind,
      [
        {
          path: `artifacts/${kind}.json`,
          bytes: Buffer.from(`${JSON.stringify(doc, null, 2)}\n`),
        },
      ],
    ]),
  );

function manifestFixture() {
  return {
    candidate: { branch: "main" },
    schemaActual: {
      migrationHead: CONTEXT.migrationHead,
      migrationCount: 298,
      schemaFingerprint: CONTEXT.schemaFingerprint,
    },
    migrationPolicy: {
      baseSha: PRODUCTION_SHA,
      rollbackTargetSha: CONTEXT.rollbackTargetSha,
    },
    promotion: {
      decision: "PENDING_FINAL_GATES",
      promotionEligible: false,
      blockerCodes: [],
      waivers: [],
    },
  };
}

function inventoryFixture() {
  return {
    state: "AUTHENTICATED_COMPLETE",
    capturedAt: CAPTURED_AT,
    expectedDeploymentSha: PRODUCTION_SHA,
    findings: [],
    services: Object.fromEntries(
      RAILWAY_RELEASE_SERVICES.map((service) => [
        service,
        {
          currentDeployment: { gitSha: PRODUCTION_SHA, createdAt: DEPLOYED_AT },
        },
      ]),
    ),
  };
}

function scopeContextFixture() {
  const proofEvaluation = evaluateProofs({
    scope: SCOPE,
    entries: allValidEntries(),
    context: CONTEXT,
  });
  return {
    scope: SCOPE,
    scopePath: RELEASE_SCOPE_REPO_PATH,
    problems: [],
    context: CONTEXT,
    proofEvaluation,
    gateEvaluation: evaluateProgramGates({
      scope: SCOPE,
      programTruthSource: PROGRAM_TRUTH,
      proofEvaluation,
    }),
    authorityProblems: [],
    inventoryFindings: [],
  };
}

/**
 * Repositorio com tudo que o recibo prende, uma chave de dono e uma
 * atestacao (falsa, mas com caminho real na arvore do candidato).
 */
function promotionSandbox(t, { signers = null } = {}) {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const key = generateEd25519();
  const manifest = manifestFixture();
  const inventory = inventoryFixture();
  sandbox.commit("candidato", {
    [RELEASE_SCOPE_REPO_PATH]: `${JSON.stringify(SCOPE, null, 2)}\n`,
    [SCOPE.decision.path]: "# escopo W1\n",
    [GO_DECISION_PATH]: "# GO sem Actions\n",
    [CANDIDATE_MANIFEST_REPO_PATH]: `${JSON.stringify(manifest, null, 2)}\n`,
    [RAILWAY_INVENTORY_REPO_PATH]: `${JSON.stringify(inventory, null, 2)}\n`,
    [ALLOWED_SIGNERS_PATH]:
      signers ??
      `# chaves\n${PRINCIPAL} namespaces="mawall-go-local" ${key.authorizedLine} luiz\n`,
    "restaurant-os/docs/program/current-state.md": `baseline_sha: ${"b".repeat(40)}\n`,
    "restaurant-os/docs/program/README.md": "# programa\n",
    "restaurant-os/docs/program/blockers.md": "# paredes\n",
  });
  const candidate = sandbox.run(["rev-parse", "HEAD"]);
  const attestationPath = `${ATTESTATION_DIR}/20261014T110000Z-${candidate}.json`;
  const attested = sandbox.commit("atestacao", { [attestationPath]: "{}\n" });
  const deps = {
    syncGit: sandbox.git,
    verifyManifest: async () => ({
      candidateManifest: manifest,
      railwayInventory: inventory,
      scopeContext: scopeContextFixture(),
    }),
    verifyGateAttestation: async () => ({
      verified: true,
      accepted: { path: attestationPath, attestedCommit: candidate },
    }),
    runProgramTruth: () => ({ code: 0, output: "" }),
    deployedInputsMatch: async ({ service }) => ({
      match: true,
      reason: `entradas de ${service} identicas`,
    }),
  };
  return { sandbox, key, candidate, attested, deps, manifest, inventory };
}

async function promote(fixture, overrides = {}) {
  return evaluateGoPromotion({
    mode: "promote",
    repoRoot: fixture.sandbox.repo,
    target: fixture.attested,
    now: NOW,
    deps: {
      ...fixture.deps,
      runSources: asSources(runDocs(fixture.candidate)),
      ...overrides,
    },
  });
}

function signAndCommit(fixture, facts, { message = "GO" } = {}) {
  const { receiptPath } = writeReceiptBundle({
    repoRoot: fixture.sandbox.repo,
    facts,
    principal: PRINCIPAL,
    promotedAt: NOW,
  });
  writeFileSync(
    `${receiptPath}.sig`,
    sshsigSign({ message: readFileSync(receiptPath), key: fixture.key }),
  );
  return { receiptPath, commit: fixture.sandbox.commit(message) };
}

const verifyDeps = (fixture) => ({
  ...fixture.deps,
  repoRoot: fixture.sandbox.repo,
  projectRoot: join(fixture.sandbox.repo, "restaurant-os"),
});

test("promover e conferir sao a mesma avaliacao: recibo assinado verifica", async (t) => {
  const fixture = promotionSandbox(t);
  const { problems, facts } = await promote(fixture);
  assert.deepEqual(problems, []);
  const { receiptPath, commit } = signAndCommit(fixture, facts);
  // `writeReceiptBundle` devolve caminho do sistema (`\` no Windows); o
  // diretorio de recibos e um caminho de repositorio, sempre com `/`.
  assert.ok(
    receiptPath
      .split(sep)
      .join("/")
      .includes(`${GO_RECEIPT_DIR}/${fixture.attested}/receipt.json`),
  );
  const result = await verifyGo({
    git: fixture.sandbox.git,
    target: commit,
    deps: verifyDeps(fixture),
    sshKeygen: true,
  });
  assert.deepEqual(
    result.attempts.map((attempt) => attempt.problems),
    [[]],
  );
  assert.equal(result.verified, true);
  const receipt = result.accepted.receipt;
  assert.equal(receipt.decision, "GO");
  assert.equal(receipt.production.sha, PRODUCTION_SHA);
  assert.ok(receipt.residualRisks.includes("CODEQL_SEM_EQUIVALENTE_LOCAL"));
  assert.equal(
    receipt.promotion.securityLocal.lanes.codeql.status,
    "SEM_EQUIVALENTE_LOCAL",
  );
  assert.equal(
    receipt.gates.find((gate) => gate.id === "G6").status,
    "NAO_APLICAVEL_W1",
  );
  assert.equal(receipt.proofs.length, Object.keys(SCOPE.proofs).length);

  // Um commit que so acrescenta atestacao depois do recibo continua valendo.
  const later = fixture.sandbox.commit("atestacao do commit do recibo", {
    [`${ATTESTATION_DIR}/20261014T140000Z-${commit}.json`]: "{}\n",
  });
  assert.equal(
    (
      await verifyGo({
        git: fixture.sandbox.git,
        target: later,
        deps: verifyDeps(fixture),
      })
    ).verified,
    true,
  );
});

test("qualquer byte do candidato mudado depois da assinatura invalida o GO", async (t) => {
  const fixture = promotionSandbox(t);
  const { facts } = await promote(fixture);
  signAndCommit(fixture, facts);
  const changed = fixture.sandbox.commit("muda o escopo depois", {
    [RELEASE_SCOPE_REPO_PATH]: `${JSON.stringify({ ...SCOPE, title: "outro" }, null, 2)}\n`,
  });
  const result = await verifyGo({
    git: fixture.sandbox.git,
    target: changed,
    deps: verifyDeps(fixture),
  });
  assert.equal(result.verified, false);
  assert.match(
    result.attempts[0].problems.join("\n"),
    /sujeito GO deste commit nao e o do recibo/u,
  );
});

test("recibo adulterado, nao canonico, sem assinatura ou de outra chave nao verifica", async (t) => {
  const fixture = promotionSandbox(t);
  const { facts } = await promote(fixture);
  const { receiptPath } = signAndCommit(fixture, facts);
  const original = readFileSync(receiptPath);
  const receipt = JSON.parse(original.toString("utf8"));
  const check = async (message) => {
    const commit = fixture.sandbox.commit(message);
    return verifyGo({
      git: fixture.sandbox.git,
      target: commit,
      deps: verifyDeps(fixture),
    });
  };

  writeFileSync(
    receiptPath,
    receiptBytes({ ...receipt, promotedAt: "2026-10-14T13:30:00.000Z" }),
  );
  let result = await check("adultera o recibo");
  assert.equal(result.verified, false);
  assert.match(
    result.attempts[0].problems.join("\n"),
    /assinatura ed25519 invalida/u,
  );

  writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  result = await check("recibo nao canonico");
  assert.match(
    result.attempts[0].problems.join("\n"),
    /nao esta em JSON canonico/u,
  );

  writeFileSync(receiptPath, original);
  writeFileSync(
    `${receiptPath}.sig`,
    sshsigSign({ message: original, key: generateEd25519() }),
  );
  result = await check("assinado por outra chave");
  assert.match(
    result.attempts[0].problems.join("\n"),
    /nao esta em allowed_signers/u,
  );

  writeFileSync(
    join(fixture.sandbox.repo, GO_RECEIPT_DIR, fixture.attested, "extra.mjs"),
    "export {};\n",
  );
  writeFileSync(
    `${receiptPath}.sig`,
    sshsigSign({ message: original, key: fixture.key }),
  );
  result = await check("arquivo estranho no pacote");
  assert.match(
    result.attempts[0].problems.join("\n"),
    /arquivo nao permitido/u,
  );
});

test("recibo que nao bate com o recalculado nao verifica, mesmo assinado", async (t) => {
  const fixture = promotionSandbox(t);
  const { facts } = await promote(fixture);
  const { receiptPath } = writeReceiptBundle({
    repoRoot: fixture.sandbox.repo,
    facts,
    principal: PRINCIPAL,
    promotedAt: NOW,
  });
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
  // O dono assina um recibo que afirma um gate a menos: a assinatura e valida,
  // mas o recibo nao diz o que a avaliacao recalcula.
  receipt.gates = receipt.gates.filter((gate) => gate.id !== "G1");
  writeFileSync(receiptPath, receiptBytes(receipt));
  writeFileSync(
    `${receiptPath}.sig`,
    sshsigSign({ message: readFileSync(receiptPath), key: fixture.key }),
  );
  const commit = fixture.sandbox.commit("recibo que mente");
  const result = await verifyGo({
    git: fixture.sandbox.git,
    target: commit,
    deps: verifyDeps(fixture),
  });
  assert.equal(result.verified, false);
  assert.match(
    result.attempts[0].problems.join("\n"),
    /recibo\.gates diverge do recalculado/u,
  );
});

test("a promocao recusa: sem chave do dono, gate inconclusivo, manifesto com bloqueio, inventario velho, implantacao divergente", async (t) => {
  const noKey = promotionSandbox(t, { signers: "# ninguem ainda\n" });
  assert.match(
    (await promote(noKey)).problems.join("\n"),
    /sem nenhuma chave do dono/u,
  );

  const fixture = promotionSandbox(t);
  const inconclusive = scopeContextFixture();
  inconclusive.gateEvaluation = evaluateProgramGates({
    scope: SCOPE,
    programTruthSource: PROGRAM_TRUTH,
    proofEvaluation: evaluateProofs({
      scope: SCOPE,
      entries: [],
      context: CONTEXT,
    }),
  });
  const withInconclusive = await promote(fixture, {
    verifyManifest: async () => ({
      candidateManifest: fixture.manifest,
      railwayInventory: fixture.inventory,
      scopeContext: inconclusive,
    }),
  });
  assert.match(
    withInconclusive.problems.join("\n"),
    /gate G1 INCONCLUSIVE: falta/u,
  );

  const blocked = {
    ...fixture.manifest,
    promotion: {
      decision: "NO_GO",
      promotionEligible: false,
      blockerCodes: ["PROGRAM_GATES_INCONCLUSIVE"],
      waivers: [],
    },
  };
  const withBlocker = await promote(fixture, {
    verifyManifest: async () => ({
      candidateManifest: blocked,
      railwayInventory: fixture.inventory,
      scopeContext: scopeContextFixture(),
    }),
  });
  assert.match(
    withBlocker.problems.join("\n"),
    /manifesto ainda com bloqueios/u,
  );

  const late = await evaluateGoPromotion({
    mode: "promote",
    repoRoot: fixture.sandbox.repo,
    target: fixture.attested,
    now: "2026-10-15T13:00:00.000Z",
    deps: {
      ...fixture.deps,
      runSources: asSources(runDocs(fixture.candidate)),
    },
  });
  assert.match(late.problems.join("\n"), /no maximo 24 h/u);

  const drift = await promote(fixture, {
    deployedInputsMatch: async ({ service }) => ({
      match: service !== "api",
      reason: `entradas de ${service} mudaram: restaurant-os/services/api/src/app.ts`,
    }),
  });
  assert.match(
    drift.problems.join("\n"),
    /implantacao: entradas de api mudaram/u,
  );

  const unattested = await promote(fixture, {
    verifyGateAttestation: async () => ({ verified: false }),
  });
  assert.match(
    unattested.problems.join("\n"),
    /atestacao do gate ausente ou invalida/u,
  );
});

test("execucoes locais: so contam no mesmo sujeito, com CodeQL como risco aceito e os tres perfis da loja", () => {
  const subjectOf = (sha) => (sha === "c".repeat(40) ? "S" : "OUTRO");
  const docs = runDocs("c".repeat(40));
  const ok = selectRunEvidence({
    sources: asSources(docs),
    subjectDigest: "S",
    subjectOf,
  });
  assert.deepEqual(ok.problems, []);

  const otherSubject = selectRunEvidence({
    sources: asSources(runDocs("d".repeat(40))),
    subjectDigest: "S",
    subjectOf,
  });
  assert.match(
    otherSubject.problems.join("\n"),
    /preflight: nenhuma execucao PASS no mesmo sujeito/u,
  );

  const codeqlPass = structuredClone(docs.security);
  codeqlPass.lanes.codeql.status = "PASS";
  assert.match(
    securityEvidenceProblems(codeqlPass).join("\n"),
    /codeql deve sair SEM_EQUIVALENTE_LOCAL/u,
  );
  const auditSkipped = structuredClone(docs.security);
  auditSkipped.lanes.dependencyAudit = {
    required: false,
    status: "NAO_REQUERIDO",
  };
  assert.match(
    securityEvidenceProblems(auditSkipped).join("\n"),
    /dependencyAudit: NAO_REQUERIDO/u,
  );

  const onlyCoupon = structuredClone(docs.browser);
  onlyCoupon.capabilityProfiles.conditionalDelivery.status = "not-run";
  assert.deepEqual(browserProfilesCovered([onlyCoupon]), [
    "conditionalDelivery",
  ]);
  const partial = selectRunEvidence({
    sources: {
      ...asSources(docs),
      browser: asSources({ browser: onlyCoupon }).browser,
    },
    subjectDigest: "S",
    subjectOf,
  });
  assert.match(
    partial.problems.join("\n"),
    /falta relatorio passed no mesmo sujeito com conditionalDelivery/u,
  );

  const verifyFailed = structuredClone(docs.verify);
  verifyFailed.phases = [{ name: "api-unit", status: "FAIL" }];
  verifyFailed.result = "NO_GO";
  const failed = selectRunEvidence({
    sources: {
      ...asSources(docs),
      verify: asSources({ verify: verifyFailed }).verify,
    },
    subjectDigest: "S",
    subjectOf,
  });
  assert.match(failed.problems.join("\n"), /verify: nenhuma execucao PASS/u);
});
