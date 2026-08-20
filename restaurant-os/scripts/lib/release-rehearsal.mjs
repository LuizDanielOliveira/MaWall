import { createHash } from "node:crypto";

import {
  BETA_PROFILE,
  RELEASE_SERVICES,
  candidateInventoryBindingProblems,
  candidateManifestProblems,
  fullCapabilitySandboxProblems,
  railwayInventoryProblems,
} from "./release-candidate.mjs";
import { classifyRollbackTargets } from "./release-rollback-check.mjs";

export const RELEASE_SMOKE_SURFACES = Object.freeze([
  "api",
  "fleet",
  "admin",
  "menu",
  "synthetic",
  "browser",
]);

export const FIELD_FLOWS = Object.freeze([
  "login-mfa-logout",
  "cash-open-close-reopen",
  "cash-movement-reconciliation",
  "table-order-kds-bill-payment",
  "modifier-cancellation",
  "stock-consequence",
  "public-pickup-accept-tracking",
  "refresh-timeout-doubletap-offline-return",
  "worker-api-failure",
  "alert-runbook",
  "restore-evidence",
  "application-rollback",
]);

/**
 * Fonte normativa e ordenada do evidence REL-00. O executor local importa esta
 * mesma lista e se recusa a emitir PASS se uma fase for omitida, repetida ou
 * executada fora de ordem; REL-01 revalida o catalogo completo dos bytes
 * persistidos, sem confiar apenas no `result` de topo.
 */
export const REL00_REQUIRED_PHASES = Object.freeze([
  "candidate-identity",
  "exact-toolchain",
  "clean-worktree",
  "versioned-candidate-manifest",
  "candidate-migration-policy",
  "frozen-lockfile-install",
  "money-core-build",
  "prisma-client-generate",
  "program-truth",
  "program-truth-attestation",
  "tenant-isolation-contract",
  "tenant-query-scoping-contract",
  "public-store-isolation-contract",
  "integration-registration-contract",
  "operations-contract",
  "recovery-coverage-contract",
  "recovery-contract-tests",
  "api-lint",
  "api-typecheck",
  "api-build",
  "api-unit",
  "admin-lint",
  "admin-typecheck",
  "admin-contract-tests",
  "storefront-typecheck",
  "storefront-contract-tests",
  "api-postgres-integration",
  "api-postgres-e2e",
  "job01-process-canary",
  "fresh-account-gate",
  "backup-contract",
  "synthetic-monitor-contract",
  "external-watchdog-contract",
  "observability-drill-contract",
  "deploy-contract",
  "observability-config-validation",
  "production-observability-contract",
  "build-backup-image",
  "build-backup-watchdog-image",
  "build-synthetic-monitor-image",
  "caddy-config-validation",
  "build-admin",
  "build-storefront",
  "storefront-artifact-budget",
  "admin-browser-quality",
  "storefront-browser-quality",
  "release-identity-format",
  "release-identity-strict",
  "fixture-secret-scan",
  "frontend-secret-scan",
]);

const FULL_SHA = /^[0-9a-f]{40}$/u;
const SHA256 = /^sha256:[0-9a-f]{64}$/u;
const FINGERPRINT = /^sha256:[0-9a-f]{16,64}$/u;
const BACKEND_FINGERPRINT = /^[0-9a-f]{16}$/u;
const FRONTEND_FINGERPRINT = /^sha256:[0-9a-f]{16}$/u;
const SAFE_REF = /^[A-Za-z][A-Za-z0-9_.:-]{2,127}$/u;
const OPAQUE_REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/u;
const SAFE_GIT_BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{2,127}$/u;
const STAGING_INVENTORY_MAX_AGE_MS = 60 * 60 * 1_000;

/**
 * Plano de disposicao versionado para este candidato. `UNCHANGED` nao e uma
 * escolha livre do operador: sem essa restricao, um servico que deveria ter
 * recebido o candidato poderia ser silenciosamente marcado como inalterado.
 */
export const RELEASE_SERVICE_DISPOSITIONS = Object.freeze({
  api: "DEPLOYED",
  "db-backup": "DEPLOYED",
  "db-backup-watchdog": "DEPLOYED",
  "kafka-consumer": "DEPLOYED",
  menu: "DEPLOYED",
  redpanda: "UNCHANGED",
  "synthetic-monitor": "DEPLOYED",
  web: "DEPLOYED",
  worker: "DEPLOYED",
  "worker-analytics": "DEPLOYED",
  "worker-outbound": "DEPLOYED",
});

const BACKEND_IDENTITY_SERVICES = new Set([
  "api",
  "kafka-consumer",
  "worker",
  "worker-analytics",
  "worker-outbound",
]);
const FRONTEND_IDENTITY_SERVICES = new Set(["menu", "web"]);
const SOURCE_IDENTITY_SERVICES = new Set([
  "db-backup",
  "db-backup-watchdog",
  "synthetic-monitor",
]);

export function releaseRehearsalProblems(report, bindings = {}) {
  const problems = [];
  if (!record(report) || report.schemaVersion !== 2) {
    return ["RELEASE_SCHEMA_VERSION_INVALID"];
  }
  exactKeys(
    report,
    [
      "schemaVersion",
      "releaseId",
      "environment",
      "candidateSha",
      "migrationPolicyBaseSha",
      "migrationHead",
      "featureFlags",
      "runtimePrerequisites",
      "approvedBy",
      "executedBy",
      "startedAt",
      "finishedAt",
      "backup",
      "evidence",
      "services",
      "smoke",
      "rollback",
      "rehearsalResult",
      "promotion",
    ],
    "RELEASE",
    problems,
  );
  if (!OPAQUE_REF.test(String(report.releaseId ?? ""))) {
    problems.push("RELEASE_ID_INVALID");
  }
  if (report.environment !== "staging") problems.push("RELEASE_ENV_INVALID");
  if (!FULL_SHA.test(String(report.candidateSha ?? ""))) {
    problems.push("RELEASE_CANDIDATE_SHA_INVALID");
  }
  if (!FULL_SHA.test(String(report.migrationPolicyBaseSha ?? ""))) {
    problems.push("RELEASE_BASE_SHA_INVALID");
  }
  if (!OPAQUE_REF.test(String(report.migrationHead ?? ""))) {
    problems.push("RELEASE_MIGRATION_HEAD_INVALID");
  }
  if (!SAFE_REF.test(String(report.approvedBy ?? ""))) {
    problems.push("RELEASE_APPROVER_INVALID");
  }
  if (!SAFE_REF.test(String(report.executedBy ?? ""))) {
    problems.push("RELEASE_EXECUTOR_INVALID");
  }
  const startedAt = instant(report.startedAt);
  const finishedAt = instant(report.finishedAt);
  if (!startedAt || !finishedAt || finishedAt <= startedAt) {
    problems.push("RELEASE_WINDOW_INVALID");
  }
  validateFeatureFlags(report.featureFlags, problems);
  validateRuntimePrerequisites(report.runtimePrerequisites, problems);
  validateBackup(report.backup, startedAt, problems);
  validateEvidence(report.evidence, problems);
  validateServices(report.services, report.candidateSha, problems);
  validateSmoke(report.smoke, startedAt, finishedAt, problems);
  validateRollback(
    report.rollback,
    report.services,
    report.candidateSha,
    bindings,
    startedAt,
    finishedAt,
    problems,
  );
  if (report.rehearsalResult !== "PASS") {
    problems.push("RELEASE_REHEARSAL_NOT_PASS");
  }
  if (!record(report.promotion)) {
    problems.push("RELEASE_PROMOTION_SNAPSHOT_INVALID");
  } else {
    exactKeys(
      report.promotion,
      ["decision", "promotionEligible", "unresolvedBlockerCodes"],
      "RELEASE_PROMOTION",
      problems,
    );
    if (
      !Array.isArray(report.promotion.unresolvedBlockerCodes) ||
      report.promotion.promotionEligible !== false ||
      !["NO_GO", "PENDING_FINAL_GATES"].includes(report.promotion.decision)
    ) {
      problems.push("RELEASE_PROMOTION_SNAPSHOT_INVALID");
    }
  }
  validateReleaseBindings(report, bindings, problems);
  if (forbiddenContent(JSON.stringify(report))) {
    problems.push("RELEASE_PII_OR_SECRET_RISK");
  }
  return [...new Set(problems)].sort();
}

export function fieldRehearsalProblems(report, bindings = {}) {
  const problems = [];
  if (!record(report) || report.schemaVersion !== 1) {
    return ["FIELD_SCHEMA_VERSION_INVALID"];
  }
  exactKeys(
    report,
    [
      "schemaVersion",
      "environment",
      "releaseSha",
      "releaseManifestSha256",
      "startedAt",
      "completedAt",
      "operator",
      "flows",
      "criteria",
      "training",
      "moderatedStudy",
      "decision",
    ],
    "FIELD",
    problems,
  );
  if (report.environment !== "staging") problems.push("FIELD_ENV_INVALID");
  if (!FULL_SHA.test(String(report.releaseSha ?? ""))) {
    problems.push("FIELD_RELEASE_SHA_INVALID");
  }
  if (!SHA256.test(String(report.releaseManifestSha256 ?? ""))) {
    problems.push("FIELD_RELEASE_MANIFEST_DIGEST_INVALID");
  }
  if (!SAFE_REF.test(String(report.operator ?? ""))) {
    problems.push("FIELD_OPERATOR_INVALID");
  }
  const startedAt = instant(report.startedAt);
  const completedAt = instant(report.completedAt);
  if (!startedAt || !completedAt || completedAt <= startedAt) {
    problems.push("FIELD_WINDOW_INVALID");
  }
  validateFieldFlows(report.flows, startedAt, completedAt, problems);
  validateFieldCriteria(report.criteria, problems);
  validateTraining(report.training, startedAt, completedAt, problems);
  validateModeratedStudy(
    report.moderatedStudy,
    startedAt,
    completedAt,
    problems,
  );
  if (report.decision !== "GO") problems.push("FIELD_DECISION_NOT_GO");
  validateFieldBindings(report, bindings, problems);
  if (forbiddenContent(JSON.stringify(report))) {
    problems.push("FIELD_PII_OR_SECRET_RISK");
  }
  return [...new Set(problems)].sort();
}

/**
 * Valida um bloco `smoke` isolado com o MESMO validador usado no manifesto
 * REL-01. Existe para o runner `release:smoke` provar que o bloco que ele
 * emite e byte-compativel com o que o ensaio consome, sem duplicar regra.
 * Janela opcional: sem instantes, apenas forma/resultado sao julgados.
 */
export function smokeBlockProblems(
  smoke,
  releaseStartedAt = null,
  releaseFinishedAt = null,
) {
  const problems = [];
  validateSmoke(smoke, releaseStartedAt, releaseFinishedAt, problems);
  return [...new Set(problems)].sort();
}

export function canonicalEvidenceDigest(value) {
  return `sha256:${createHash("sha256")
    .update(`${canonicalJson(value)}\n`)
    .digest("hex")}`;
}

/** Digest dos bytes exatos persistidos. Mudanca de um unico byte invalida a cadeia. */
export function byteEvidenceDigest(source) {
  if (!(typeof source === "string" || ArrayBuffer.isView(source))) {
    throw new TypeError("evidence source must be a string or byte view");
  }
  return `sha256:${createHash("sha256").update(source).digest("hex")}`;
}

/**
 * Reabre os logs declarados pelo REL-00 e recalcula o digest dos bytes. O
 * evidence.json sela o catalogo, mas nao pode ser a propria fonte de verdade
 * para o conteudo dos artefatos que afirma ter executado.
 */
export async function localPhaseArtifactProblems(
  localEvidence,
  { readArtifact } = {},
) {
  if (typeof readArtifact !== "function") {
    return ["RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_READER_REQUIRED"];
  }
  const candidateSha = String(localEvidence?.candidate?.sha ?? "");
  const phases = localEvidence?.phases;
  if (!FULL_SHA.test(candidateSha) || !Array.isArray(phases)) {
    return ["RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_BINDING_INVALID"];
  }

  const problems = [];
  if (phases.length !== REL00_REQUIRED_PHASES.length) {
    problems.push("RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_CATALOG_INVALID");
  }
  for (const [index, phaseName] of REL00_REQUIRED_PHASES.entries()) {
    const phase = phases[index];
    const expectedRef = localPhaseLogRef(candidateSha, index, phaseName);
    if (
      !record(phase) ||
      phase.name !== phaseName ||
      phase.candidateSha !== candidateSha ||
      phase.logRef !== expectedRef
    ) {
      problems.push(
        `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_PATH_INVALID:${phaseName}`,
      );
      continue;
    }
    if (!SHA256.test(String(phase.artifactSha256 ?? ""))) {
      problems.push(
        `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_DIGEST_INVALID:${phaseName}`,
      );
      continue;
    }

    let source;
    try {
      source = await readArtifact(expectedRef);
    } catch {
      problems.push(
        `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_MISSING:${phaseName}`,
      );
      continue;
    }
    if (!isByteSource(source)) {
      problems.push(
        `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_SOURCE_INVALID:${phaseName}`,
      );
      continue;
    }
    if (byteEvidenceDigest(source) !== phase.artifactSha256) {
      problems.push(
        `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_DIGEST_MISMATCH:${phaseName}`,
      );
    }
  }
  return [...new Set(problems)].sort();
}

/**
 * A forma JSON prova qual deployment staging foi selecionado; esta etapa
 * assíncrona prova que o Git SHA desse deployment existe e pertence à linha do
 * candidato. Os CLIs REL/FIELD chamam este helper com o Git local, em vez de
 * confiar em booleanos preenchidos pelo operador no relatório.
 */
export async function stagingRollbackAncestryProblems(
  report,
  bindings,
  { commitExists, isAncestor } = {},
) {
  if (typeof commitExists !== "function" || typeof isAncestor !== "function") {
    return ["RELEASE_STAGING_ROLLBACK_ANCESTRY_CHECK_REQUIRED"];
  }
  const candidateManifest = bindings?.candidateManifest;
  const stagingRailwayInventory = bindings?.stagingRailwayInventory;
  if (
    !record(candidateManifest) ||
    !record(stagingRailwayInventory) ||
    !FULL_SHA.test(String(report?.candidateSha ?? ""))
  ) {
    return ["RELEASE_STAGING_ROLLBACK_ANCESTRY_BINDING_INVALID"];
  }
  const classification = classifyRollbackTargets(
    candidateManifest,
    stagingRailwayInventory,
    {
      inventoryEnvironment: "staging",
      redeployTargetRef: "currentDeployment",
    },
  );
  if (
    classification.problems.length > 0 ||
    classification.buildOnlyServices.length > 0 ||
    classification.absentServices.length > 0
  ) {
    return ["RELEASE_STAGING_ROLLBACK_ANCESTRY_BINDING_INVALID"];
  }
  const problems = [];
  for (const target of classification.targets) {
    let exists = false;
    try {
      exists = await commitExists(target.gitSha);
    } catch {
      exists = false;
    }
    if (!exists) {
      problems.push(`RELEASE_STAGING_ROLLBACK_SHA_NOT_FOUND:${target.service}`);
      continue;
    }
    let ancestor = false;
    try {
      ancestor = await isAncestor(target.gitSha, report.candidateSha);
    } catch {
      ancestor = false;
    }
    if (!ancestor) {
      problems.push(
        `RELEASE_STAGING_ROLLBACK_SHA_NOT_ANCESTOR:${target.service}`,
      );
    }
  }
  return [...new Set(problems)].sort();
}

/**
 * Prende os três artefatos versionados aos blobs do SHA candidato. Digests
 * autoconsistentes em arquivos fornecidos pelo operador não bastam: os bytes
 * precisam ser exatamente os que o Git publicou no caminho canônico.
 */
export async function candidateTreeSourceProblems(
  report,
  bindings,
  { readBlob } = {},
) {
  if (typeof readBlob !== "function") {
    return ["RELEASE_CANDIDATE_TREE_READER_REQUIRED"];
  }
  if (!FULL_SHA.test(String(report?.candidateSha ?? ""))) {
    return ["RELEASE_CANDIDATE_TREE_SHA_INVALID"];
  }
  const artifacts = [
    {
      path: "restaurant-os/docs/releases/rel-00-beta-candidate.json",
      source: bindings?.candidateManifestSource,
      code: "RELEASE_CANDIDATE_MANIFEST_NOT_FROM_CANDIDATE_TREE",
    },
    {
      path: "restaurant-os/docs/releases/full-capability-sandbox.json",
      source: bindings?.sandboxProfileSource,
      code: "RELEASE_FULL_SANDBOX_NOT_FROM_CANDIDATE_TREE",
    },
    {
      path: "restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json",
      source: bindings?.candidateRailwayInventorySource,
      code: "RELEASE_CANDIDATE_INVENTORY_NOT_FROM_CANDIDATE_TREE",
    },
  ];
  const problems = [];
  for (const artifact of artifacts) {
    if (!ArrayBuffer.isView(artifact.source)) {
      problems.push(artifact.code);
      continue;
    }
    let treeSource;
    try {
      treeSource = await readBlob(report.candidateSha, artifact.path);
    } catch {
      problems.push(artifact.code);
      continue;
    }
    if (
      !ArrayBuffer.isView(treeSource) ||
      !byteSourceBuffer(treeSource).equals(byteSourceBuffer(artifact.source))
    ) {
      problems.push(artifact.code);
    }
  }
  return [...new Set(problems)].sort();
}

function validateReleaseBindings(report, bindings, problems) {
  if (!record(bindings)) {
    problems.push("RELEASE_BINDINGS_REQUIRED");
    return;
  }
  const {
    candidateManifest,
    candidateManifestSource,
    candidateRailwayInventory,
    candidateRailwayInventorySource,
    sandboxProfile,
    sandboxProfileSource,
    localEvidence,
    stagingRailwayInventory,
    stagingRailwayInventorySource,
  } = bindings;
  const localEvidenceSource = bindings.localEvidenceSource;

  if (!record(candidateManifest)) {
    problems.push("RELEASE_CANDIDATE_MANIFEST_REQUIRED");
  } else {
    if (candidateManifestProblems(candidateManifest).length > 0) {
      problems.push("RELEASE_CANDIDATE_MANIFEST_INVALID");
    }
    if (!sourceMatchesValue(candidateManifestSource, candidateManifest)) {
      problems.push("RELEASE_CANDIDATE_MANIFEST_SOURCE_MISMATCH");
    }
  }
  if (!isByteSource(candidateManifestSource)) {
    problems.push("RELEASE_CANDIDATE_MANIFEST_SOURCE_REQUIRED");
  } else if (
    byteEvidenceDigest(candidateManifestSource) !==
    report?.evidence?.candidateManifestSha256
  ) {
    problems.push("RELEASE_CANDIDATE_MANIFEST_DIGEST_MISMATCH");
  }
  if (!record(sandboxProfile)) {
    problems.push("RELEASE_FULL_SANDBOX_REQUIRED");
  } else {
    if (fullCapabilitySandboxProblems(sandboxProfile).length > 0) {
      problems.push("RELEASE_FULL_SANDBOX_INVALID");
    }
    if (!sourceMatchesValue(sandboxProfileSource, sandboxProfile)) {
      problems.push("RELEASE_FULL_SANDBOX_SOURCE_MISMATCH");
    }
  }
  if (!isByteSource(sandboxProfileSource)) {
    problems.push("RELEASE_FULL_SANDBOX_SOURCE_REQUIRED");
  } else if (
    byteEvidenceDigest(sandboxProfileSource) !==
    report?.evidence?.fullCapabilitySandboxSha256
  ) {
    problems.push("RELEASE_FULL_SANDBOX_DIGEST_MISMATCH");
  }
  if (!record(localEvidence)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_REQUIRED");
  } else if (!sourceMatchesValue(localEvidenceSource, localEvidence)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_SOURCE_MISMATCH");
  }
  if (!isByteSource(localEvidenceSource)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_SOURCE_REQUIRED");
  } else if (
    byteEvidenceDigest(localEvidenceSource) !==
    report?.evidence?.localEvidenceSha256
  ) {
    problems.push("RELEASE_LOCAL_EVIDENCE_DIGEST_MISMATCH");
  }

  if (!record(candidateRailwayInventory)) {
    problems.push("RELEASE_CANDIDATE_RAILWAY_INVENTORY_REQUIRED");
  } else {
    if (railwayInventoryProblems(candidateRailwayInventory).length > 0) {
      problems.push("RELEASE_CANDIDATE_RAILWAY_INVENTORY_INVALID");
    }
    if (
      !sourceMatchesValue(
        candidateRailwayInventorySource,
        candidateRailwayInventory,
      )
    ) {
      problems.push("RELEASE_CANDIDATE_RAILWAY_INVENTORY_SOURCE_MISMATCH");
    }
  }
  if (!isByteSource(candidateRailwayInventorySource)) {
    problems.push("RELEASE_CANDIDATE_RAILWAY_INVENTORY_SOURCE_REQUIRED");
  } else {
    const inventoryDigest = byteEvidenceDigest(candidateRailwayInventorySource);
    if (inventoryDigest !== report?.evidence?.candidateRailwayInventorySha256) {
      problems.push("RELEASE_CANDIDATE_RAILWAY_INVENTORY_DIGEST_MISMATCH");
    }
    if (
      inventoryDigest !== candidateManifest?.railwayInventoryBinding?.sha256
    ) {
      problems.push("RELEASE_CANDIDATE_INVENTORY_BINDING_MISMATCH");
    }
  }
  if (
    record(candidateManifest) &&
    record(candidateRailwayInventory) &&
    record(sandboxProfile) &&
    isByteSource(candidateRailwayInventorySource)
  ) {
    const candidateBindingProblems = candidateInventoryBindingProblems({
      manifest: candidateManifest,
      inventory: candidateRailwayInventory,
      inventoryText: candidateRailwayInventorySource,
      sandboxProfile,
    });
    if (candidateBindingProblems.length > 0) {
      problems.push("RELEASE_CANDIDATE_BINDINGS_INVALID");
    }
  }

  if (!record(stagingRailwayInventory)) {
    problems.push("RELEASE_STAGING_RAILWAY_INVENTORY_REQUIRED");
  } else {
    if (
      railwayInventoryProblems(stagingRailwayInventory, {
        expectedEnvironment: "staging",
      }).length > 0
    ) {
      problems.push("RELEASE_STAGING_RAILWAY_INVENTORY_INVALID");
    }
    if (
      !sourceMatchesValue(
        stagingRailwayInventorySource,
        stagingRailwayInventory,
      )
    ) {
      problems.push("RELEASE_STAGING_RAILWAY_INVENTORY_SOURCE_MISMATCH");
    }
    if (stagingRailwayInventory.state !== "AUTHENTICATED_COMPLETE") {
      problems.push("RELEASE_STAGING_RAILWAY_INVENTORY_INCOMPLETE");
    }
  }
  if (!isByteSource(stagingRailwayInventorySource)) {
    problems.push("RELEASE_STAGING_RAILWAY_INVENTORY_SOURCE_REQUIRED");
  } else if (
    byteEvidenceDigest(stagingRailwayInventorySource) !==
    report?.evidence?.stagingRailwayInventorySha256
  ) {
    problems.push("RELEASE_STAGING_RAILWAY_INVENTORY_DIGEST_MISMATCH");
  }

  if (
    record(candidateRailwayInventory) &&
    record(stagingRailwayInventory) &&
    candidateRailwayInventory.environment?.id ===
      stagingRailwayInventory.environment?.id
  ) {
    problems.push("RELEASE_RAILWAY_ENVIRONMENTS_MUST_DIFFER");
  }

  if (
    record(candidateRailwayInventory) &&
    record(stagingRailwayInventory) &&
    candidateRailwayInventory.project?.id !== null &&
    candidateRailwayInventory.project?.id !==
      stagingRailwayInventory.project?.id
  ) {
    problems.push("RELEASE_RAILWAY_PROJECT_MISMATCH");
  }

  if (
    record(candidateRailwayInventory) &&
    record(stagingRailwayInventory) &&
    candidateRailwayInventory.environment?.name ===
      stagingRailwayInventory.environment?.name
  ) {
    problems.push("RELEASE_RAILWAY_ENVIRONMENT_NAME_COLLISION");
  }

  if (
    record(stagingRailwayInventory) &&
    stagingRailwayInventory.repositoryHead !== report.candidateSha
  ) {
    problems.push("RELEASE_STAGING_INVENTORY_HEAD_MISMATCH");
  }
  if (record(stagingRailwayInventory)) {
    const stagingCapturedAt = instant(stagingRailwayInventory.capturedAt);
    const releaseStartedAt = instant(report.startedAt);
    if (
      !stagingCapturedAt ||
      !releaseStartedAt ||
      stagingCapturedAt > releaseStartedAt ||
      releaseStartedAt - stagingCapturedAt > STAGING_INVENTORY_MAX_AGE_MS
    ) {
      problems.push("RELEASE_STAGING_RAILWAY_INVENTORY_CAPTURE_INVALID");
    }
  }

  if (
    !record(candidateManifest) ||
    !record(sandboxProfile) ||
    !record(localEvidence) ||
    !record(candidateRailwayInventory) ||
    !record(stagingRailwayInventory)
  ) {
    return;
  }

  if (forbiddenContent(JSON.stringify(stagingRailwayInventory))) {
    problems.push("RELEASE_STAGING_RAILWAY_INVENTORY_PII_OR_SECRET_RISK");
  }
  if (forbiddenContent(JSON.stringify(candidateRailwayInventory))) {
    problems.push("RELEASE_CANDIDATE_RAILWAY_INVENTORY_PII_OR_SECRET_RISK");
  }

  if (
    canonicalJson(report.promotion) !==
    canonicalJson({
      decision: candidateManifest.promotion?.decision,
      promotionEligible: candidateManifest.promotion?.promotionEligible,
      unresolvedBlockerCodes: candidateManifest.promotion?.blockerCodes,
    })
  ) {
    problems.push("RELEASE_PROMOTION_SNAPSHOT_MISMATCH");
  }
  if (
    report.promotion?.promotionEligible !== false ||
    !["NO_GO", "PENDING_FINAL_GATES"].includes(report.promotion?.decision)
  ) {
    problems.push("RELEASE_PROMOTION_SNAPSHOT_INVALID");
  }
  validateLocalReleaseEvidence(localEvidence, problems);
  if (forbiddenContent(JSON.stringify(candidateManifest))) {
    problems.push("RELEASE_CANDIDATE_MANIFEST_PII_OR_SECRET_RISK");
  }
  if (forbiddenContent(JSON.stringify(localEvidence))) {
    problems.push("RELEASE_LOCAL_EVIDENCE_PII_OR_SECRET_RISK");
  }
  if (report.releaseId !== candidateManifest.releaseId) {
    problems.push("RELEASE_ID_CANDIDATE_MISMATCH");
  }
  if (localEvidence.releaseId !== candidateManifest.releaseId) {
    problems.push("RELEASE_LOCAL_EVIDENCE_RELEASE_ID_MISMATCH");
  }

  const localCandidate = localEvidence.candidate;
  if (!record(localCandidate)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_CANDIDATE_INVALID");
    return;
  }
  if (localCandidate.sha !== report.candidateSha) {
    problems.push("RELEASE_LOCAL_EVIDENCE_CANDIDATE_SHA_MISMATCH");
  }
  if (localCandidate.branch !== candidateManifest.candidate?.branch) {
    problems.push("RELEASE_LOCAL_EVIDENCE_BRANCH_MISMATCH");
  }
  if (
    localCandidate.migrationPolicyBaseSha !== report.migrationPolicyBaseSha ||
    localCandidate.migrationPolicyBaseSha !==
      candidateManifest.migrationPolicy?.baseSha
  ) {
    problems.push("RELEASE_LOCAL_EVIDENCE_BASE_SHA_MISMATCH");
  }
  if (
    report.migrationPolicyBaseSha !== candidateManifest.migrationPolicy?.baseSha
  ) {
    problems.push("RELEASE_CANDIDATE_MANIFEST_BASE_SHA_MISMATCH");
  }

  const localSchema = localCandidate.schema;
  if (!record(localSchema)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_SCHEMA_INVALID");
  } else {
    exactKeys(
      localSchema,
      [
        "migrationCount",
        "migrationHead",
        "schemaFingerprint",
        "datamodelFingerprint",
      ],
      "RELEASE_LOCAL_EVIDENCE_SCHEMA",
      problems,
    );
    if (
      localSchema.migrationHead !== report.migrationHead ||
      localSchema.migrationHead !==
        candidateManifest.schemaActual?.migrationHead
    ) {
      problems.push("RELEASE_LOCAL_EVIDENCE_MIGRATION_HEAD_MISMATCH");
    }
    if (
      localSchema.migrationCount !==
      candidateManifest.schemaActual?.migrationCount
    ) {
      problems.push("RELEASE_LOCAL_EVIDENCE_MIGRATION_COUNT_MISMATCH");
    }
    if (
      localSchema.schemaFingerprint !== report.evidence?.schemaFingerprint ||
      localSchema.schemaFingerprint !==
        candidateManifest.schemaActual?.schemaFingerprint
    ) {
      problems.push("RELEASE_LOCAL_EVIDENCE_SCHEMA_FINGERPRINT_MISMATCH");
    }
    if (
      !SHA256.test(String(localSchema.datamodelFingerprint ?? "")) ||
      localSchema.datamodelFingerprint !==
        report.evidence?.datamodelFingerprint ||
      localSchema.datamodelFingerprint !==
        candidateManifest.schemaActual?.datamodelFingerprint
    ) {
      problems.push("RELEASE_LOCAL_EVIDENCE_DATAMODEL_FINGERPRINT_MISMATCH");
    }
  }
  if (
    report.migrationHead !== candidateManifest.schemaActual?.migrationHead ||
    report.evidence?.schemaFingerprint !==
      candidateManifest.schemaActual?.schemaFingerprint
  ) {
    problems.push("RELEASE_CANDIDATE_MANIFEST_SCHEMA_MISMATCH");
  }
  if (
    !SHA256.test(String(localEvidence.programTruthDigest ?? "")) ||
    localEvidence.programTruthDigest !== report.evidence?.programTruthDigest
  ) {
    problems.push("RELEASE_PROGRAM_TRUTH_DIGEST_MISMATCH");
  }
  if (
    canonicalJson(report.featureFlags) !==
    canonicalJson(candidateManifest.betaProfile)
  ) {
    problems.push("RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH");
  }
  if (
    canonicalJson(report.runtimePrerequisites) !==
      canonicalJson(candidateManifest.runtimePrerequisites) ||
    canonicalJson(localEvidence.runtimePrerequisites) !==
      canonicalJson(candidateManifest.runtimePrerequisites)
  ) {
    problems.push("RELEASE_RUNTIME_PREREQUISITES_MISMATCH");
  }
  if (
    canonicalJson(localEvidence.promotion) !==
    canonicalJson({
      decision: candidateManifest.promotion?.decision,
      promotionEligible: candidateManifest.promotion?.promotionEligible,
      blockerCodes: candidateManifest.promotion?.blockerCodes,
    })
  ) {
    problems.push("RELEASE_LOCAL_EVIDENCE_PROMOTION_MISMATCH");
  }
  if (
    localCandidate.railwayInventory?.state !==
      candidateRailwayInventory.state ||
    localCandidate.railwayInventory?.repositoryHead !==
      candidateRailwayInventory.repositoryHead ||
    localCandidate.railwayInventory?.sha256 !==
      candidateManifest.railwayInventoryBinding?.sha256
  ) {
    problems.push("RELEASE_LOCAL_EVIDENCE_INVENTORY_MISMATCH");
  }
}

function validateFieldBindings(report, bindings, problems) {
  if (!record(bindings)) {
    problems.push("FIELD_BINDINGS_REQUIRED");
    return;
  }
  const { releaseReport, releaseBindings } = bindings;
  const releaseReportSource = bindings.releaseReportSource;
  if (!record(releaseReport)) {
    problems.push("FIELD_RELEASE_MANIFEST_REQUIRED");
    return;
  }
  if (!sourceMatchesValue(releaseReportSource, releaseReport)) {
    problems.push("FIELD_RELEASE_MANIFEST_SOURCE_MISMATCH");
  }
  if (!isByteSource(releaseReportSource)) {
    problems.push("FIELD_RELEASE_MANIFEST_SOURCE_REQUIRED");
  } else if (
    byteEvidenceDigest(releaseReportSource) !== report.releaseManifestSha256
  ) {
    problems.push("FIELD_RELEASE_MANIFEST_DIGEST_MISMATCH");
  }
  if (releaseRehearsalProblems(releaseReport, releaseBindings).length > 0) {
    problems.push("FIELD_RELEASE_MANIFEST_NOT_VALIDATED");
  }
  if (report.releaseSha !== releaseReport.candidateSha) {
    problems.push("FIELD_RELEASE_SHA_MISMATCH");
  }
  const fieldStartedAt = instant(report.startedAt);
  const releaseFinishedAt = instant(releaseReport.finishedAt);
  if (
    fieldStartedAt &&
    releaseFinishedAt &&
    fieldStartedAt < releaseFinishedAt
  ) {
    problems.push("FIELD_STARTED_BEFORE_RELEASE_COMPLETED");
  }
  const backupVerifiedAt = instant(releaseReport.backup?.verifiedAt);
  const fieldBackupAge = Number(report.criteria?.backupAgeHours);
  if (fieldStartedAt && backupVerifiedAt) {
    const measuredAge = (fieldStartedAt - backupVerifiedAt) / 3_600_000;
    if (
      measuredAge < 0 ||
      measuredAge >= 25 ||
      !Number.isFinite(fieldBackupAge) ||
      Math.abs(measuredAge - fieldBackupAge) > 0.02
    ) {
      problems.push("FIELD_BACKUP_AGE_RELEASE_MISMATCH");
    }
  }
}

function sourceMatchesValue(source, value) {
  if (!isByteSource(source)) return false;
  try {
    const parsed = JSON.parse(byteSourceText(source));
    return canonicalJson(parsed) === canonicalJson(value);
  } catch {
    return false;
  }
}

function isByteSource(source) {
  return typeof source === "string" || ArrayBuffer.isView(source);
}

function byteSourceBuffer(source) {
  return typeof source === "string"
    ? Buffer.from(source, "utf8")
    : Buffer.from(source.buffer, source.byteOffset, source.byteLength);
}

function byteSourceText(source) {
  return typeof source === "string"
    ? source
    : byteSourceBuffer(source).toString("utf8");
}

function validateLocalReleaseEvidence(localEvidence, problems) {
  exactKeys(
    localEvidence,
    [
      "schemaVersion",
      "releaseId",
      "gate",
      "candidate",
      "validationScope",
      "promotion",
      "startedAt",
      "finishedAt",
      "result",
      "programTruthDigest",
      "runtimePrerequisites",
      "failedPhase",
      "runner",
      "worktreeAllowlist",
      "manifest",
      "phases",
      "coverage",
    ],
    "RELEASE_LOCAL_EVIDENCE",
    problems,
  );
  if (
    localEvidence.schemaVersion !== 2 ||
    localEvidence.gate !== "REL-00-candidate-verification" ||
    localEvidence.validationScope !== "LOCAL_CANDIDATE_VERIFICATION" ||
    localEvidence.result !== "PASS" ||
    localEvidence.failedPhase !== null
  ) {
    problems.push("RELEASE_LOCAL_EVIDENCE_NOT_PASS");
  }
  if (!OPAQUE_REF.test(String(localEvidence.releaseId ?? ""))) {
    problems.push("RELEASE_LOCAL_EVIDENCE_RELEASE_ID_INVALID");
  }
  const startedAt = instant(localEvidence.startedAt);
  const finishedAt = instant(localEvidence.finishedAt);
  if (!startedAt || !finishedAt || finishedAt < startedAt) {
    problems.push("RELEASE_LOCAL_EVIDENCE_WINDOW_INVALID");
  }
  if (!SHA256.test(String(localEvidence.programTruthDigest ?? ""))) {
    problems.push("RELEASE_LOCAL_EVIDENCE_PROGRAM_TRUTH_INVALID");
  }
  validateRuntimePrerequisites(
    localEvidence.runtimePrerequisites,
    problems,
    "RELEASE_LOCAL_EVIDENCE_RUNTIME_PREREQUISITES",
  );

  const candidate = localEvidence.candidate;
  if (!record(candidate)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_CANDIDATE_INVALID");
  } else {
    exactKeys(
      candidate,
      ["sha", "branch", "migrationPolicyBaseSha", "railwayInventory", "schema"],
      "RELEASE_LOCAL_EVIDENCE_CANDIDATE",
      problems,
    );
    if (
      !FULL_SHA.test(String(candidate.sha ?? "")) ||
      !FULL_SHA.test(String(candidate.migrationPolicyBaseSha ?? "")) ||
      !SAFE_GIT_BRANCH.test(String(candidate.branch ?? ""))
    ) {
      problems.push("RELEASE_LOCAL_EVIDENCE_CANDIDATE_INVALID");
    }
    validateLocalSchema(candidate.schema, problems);
    if (!record(candidate.railwayInventory)) {
      problems.push("RELEASE_LOCAL_EVIDENCE_INVENTORY_INVALID");
    } else {
      exactKeys(
        candidate.railwayInventory,
        ["repositoryHead", "sha256", "state"],
        "RELEASE_LOCAL_EVIDENCE_INVENTORY",
        problems,
      );
      if (
        !FULL_SHA.test(
          String(candidate.railwayInventory.repositoryHead ?? ""),
        ) ||
        !SHA256.test(String(candidate.railwayInventory.sha256 ?? "")) ||
        !["AUTHENTICATED_PARTIAL", "AUTHENTICATED_COMPLETE"].includes(
          candidate.railwayInventory.state,
        )
      ) {
        problems.push("RELEASE_LOCAL_EVIDENCE_INVENTORY_INVALID");
      }
    }
  }

  if (!record(localEvidence.promotion)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_PROMOTION_INVALID");
  } else {
    exactKeys(
      localEvidence.promotion,
      ["blockerCodes", "decision", "promotionEligible"],
      "RELEASE_LOCAL_EVIDENCE_PROMOTION",
      problems,
    );
    if (
      !["NO_GO", "PENDING_FINAL_GATES"].includes(
        localEvidence.promotion.decision,
      ) ||
      localEvidence.promotion.promotionEligible !== false ||
      !Array.isArray(localEvidence.promotion.blockerCodes)
    ) {
      problems.push("RELEASE_LOCAL_EVIDENCE_PROMOTION_INVALID");
    }
  }

  const runner = localEvidence.runner;
  if (!record(runner)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_RUNNER_INVALID");
  } else {
    exactKeys(
      runner,
      ["node", "pnpm", "platform", "arch"],
      "RELEASE_LOCAL_EVIDENCE_RUNNER",
      problems,
    );
    for (const key of ["node", "pnpm", "platform", "arch"]) {
      if (!safeToolValue(runner[key])) {
        problems.push(`RELEASE_LOCAL_EVIDENCE_RUNNER_VALUE_INVALID:${key}`);
      }
    }
  }
  if (
    !Array.isArray(localEvidence.worktreeAllowlist) ||
    localEvidence.worktreeAllowlist.length !== 1 ||
    localEvidence.worktreeAllowlist[0] !==
      "restaurant-os/.claude/settings.local.json"
  ) {
    problems.push("RELEASE_LOCAL_EVIDENCE_WORKTREE_ALLOWLIST_INVALID");
  }
  if (localEvidence.manifest !== "docs/releases/rel-00-beta-candidate.json") {
    problems.push("RELEASE_LOCAL_EVIDENCE_MANIFEST_PATH_INVALID");
  }
  validateLocalPhases(
    localEvidence.phases,
    candidate?.sha,
    startedAt,
    finishedAt,
    problems,
  );
  validateCoverage(localEvidence.coverage, problems);
}

function validateLocalSchema(schema, problems) {
  if (!record(schema)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_SCHEMA_INVALID");
    return;
  }
  exactKeys(
    schema,
    [
      "migrationCount",
      "migrationHead",
      "schemaFingerprint",
      "datamodelFingerprint",
    ],
    "RELEASE_LOCAL_EVIDENCE_SCHEMA",
    problems,
  );
  if (
    !Number.isSafeInteger(schema.migrationCount) ||
    schema.migrationCount < 1 ||
    !OPAQUE_REF.test(String(schema.migrationHead ?? "")) ||
    !FINGERPRINT.test(String(schema.schemaFingerprint ?? "")) ||
    !SHA256.test(String(schema.datamodelFingerprint ?? ""))
  ) {
    problems.push("RELEASE_LOCAL_EVIDENCE_SCHEMA_INVALID");
  }
}

function validateLocalPhases(
  phases,
  candidateSha,
  evidenceStartedAt,
  evidenceFinishedAt,
  problems,
) {
  if (!Array.isArray(phases)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_PHASES_INVALID");
    return;
  }
  const names = phases.map((phase) => phase?.name);
  if (
    names.length !== REL00_REQUIRED_PHASES.length ||
    names.some((name, index) => name !== REL00_REQUIRED_PHASES[index]) ||
    new Set(names).size !== names.length
  ) {
    problems.push("RELEASE_LOCAL_EVIDENCE_PHASE_CATALOG_INVALID");
  }
  let previousFinishedAt = evidenceStartedAt;
  for (const [index, phase] of phases.entries()) {
    if (!record(phase)) {
      problems.push("RELEASE_LOCAL_EVIDENCE_PHASE_INVALID");
      continue;
    }
    const phaseName = REL00_REQUIRED_PHASES.includes(phase.name)
      ? phase.name
      : "unknown";
    exactKeys(
      phase,
      [
        "name",
        "candidateSha",
        "startedAt",
        "finishedAt",
        "status",
        "exitCode",
        "tool",
        "artifactSha256",
        "testSummary",
        "logRef",
        "failure",
      ],
      `RELEASE_LOCAL_EVIDENCE_PHASE:${phaseName}`,
      problems,
    );
    if (
      !REL00_REQUIRED_PHASES.includes(phaseName) ||
      phase.candidateSha !== candidateSha ||
      phase.status !== "PASS" ||
      phase.exitCode !== 0 ||
      phase.failure !== null
    ) {
      problems.push(`RELEASE_LOCAL_EVIDENCE_PHASE_NOT_PASS:${phaseName}`);
    }
    const startedAt = instant(phase.startedAt);
    const finishedAt = instant(phase.finishedAt);
    if (
      !startedAt ||
      !finishedAt ||
      finishedAt < startedAt ||
      (evidenceStartedAt && startedAt < evidenceStartedAt) ||
      (evidenceFinishedAt && finishedAt > evidenceFinishedAt) ||
      (previousFinishedAt && startedAt < previousFinishedAt)
    ) {
      problems.push(`RELEASE_LOCAL_EVIDENCE_PHASE_WINDOW_INVALID:${phaseName}`);
    }
    if (finishedAt) previousFinishedAt = finishedAt;
    validatePhaseTool(phase.tool, phaseName, problems);
    if (!SHA256.test(String(phase.artifactSha256 ?? ""))) {
      problems.push(
        `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_INVALID:${phaseName}`,
      );
    }
    const expectedLog = localPhaseLogRef(candidateSha, index, phaseName);
    if (phase.logRef !== expectedLog) {
      problems.push(`RELEASE_LOCAL_EVIDENCE_PHASE_LOG_INVALID:${phaseName}`);
    }
    validateTestSummary(phase.testSummary, phaseName, problems);
  }
}

function validatePhaseTool(tool, phaseName, problems) {
  if (!record(tool)) {
    problems.push(`RELEASE_LOCAL_EVIDENCE_PHASE_TOOL_INVALID:${phaseName}`);
    return;
  }
  exactKeys(
    tool,
    ["name", "version"],
    `RELEASE_LOCAL_EVIDENCE_PHASE_TOOL:${phaseName}`,
    problems,
  );
  if (!safeToolValue(tool.name) || !safeToolValue(tool.version)) {
    problems.push(`RELEASE_LOCAL_EVIDENCE_PHASE_TOOL_INVALID:${phaseName}`);
  }
}

function validateTestSummary(summary, phaseName, problems) {
  if (!record(summary)) {
    problems.push(
      `RELEASE_LOCAL_EVIDENCE_PHASE_TEST_SUMMARY_INVALID:${phaseName}`,
    );
    return;
  }
  exactKeys(
    summary,
    ["status", "passed", "failed", "skipped", "total"],
    `RELEASE_LOCAL_EVIDENCE_PHASE_TEST_SUMMARY:${phaseName}`,
    problems,
  );
  const values = [
    summary.passed,
    summary.failed,
    summary.skipped,
    summary.total,
  ];
  if (summary.status === "NOT_APPLICABLE") {
    if (values.some((value) => value !== null)) {
      problems.push(
        `RELEASE_LOCAL_EVIDENCE_PHASE_TEST_SUMMARY_INVALID:${phaseName}`,
      );
    }
    return;
  }
  if (
    summary.status !== "PASS" ||
    values.some((value) => !Number.isSafeInteger(value) || value < 0) ||
    summary.failed !== 0 ||
    summary.skipped !== 0 ||
    summary.total !== summary.passed + summary.failed + summary.skipped
  ) {
    problems.push(
      `RELEASE_LOCAL_EVIDENCE_PHASE_TEST_SUMMARY_INVALID:${phaseName}`,
    );
  }
}

function validateCoverage(coverage, problems) {
  if (!record(coverage)) {
    problems.push("RELEASE_LOCAL_EVIDENCE_COVERAGE_INVALID");
    return;
  }
  exactKeys(
    coverage,
    ["included", "deferred", "excluded"],
    "RELEASE_LOCAL_EVIDENCE_COVERAGE",
    problems,
  );
  for (const key of ["included", "deferred", "excluded"]) {
    if (
      !Array.isArray(coverage[key]) ||
      coverage[key].length === 0 ||
      coverage[key].some(
        (entry) =>
          typeof entry !== "string" || entry.length < 3 || entry.length > 200,
      )
    ) {
      problems.push(`RELEASE_LOCAL_EVIDENCE_COVERAGE_INVALID:${key}`);
    }
  }
}

function safeToolValue(value) {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 120 &&
    /^[A-Za-z0-9][A-Za-z0-9+_.:/-]*$/u.test(value)
  );
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function localPhaseLogRef(candidateSha, index, phaseName) {
  return (
    `artifacts/release/${candidateSha}/logs/` +
    `${String(index + 1).padStart(2, "0")}-${phaseName}.log`
  );
}

/**
 * Validates the restricted report emitted by `db-backup restore`. The backup
 * instant is derived from the measured RPO at restore start, then aged again at
 * preflight time; checking only `verifiedAt` would let an old dump look fresh
 * after a recent restore.
 */
export function restoreReportProblems(
  report,
  now = new Date(),
  environment = "production",
) {
  const problems = [];
  if (!record(report) || report.schemaVersion !== 1) {
    return ["BACKUP_REPORT_SCHEMA_INVALID"];
  }
  exactKeys(
    report,
    [
      "schemaVersion",
      "status",
      "drillId",
      "backupId",
      "environment",
      "manifestKey",
      "objectKey",
      "gitSha",
      "migration",
      "postgresServerVersion",
      "pgDumpVersion",
      "recipientFingerprint",
      "plaintextBytes",
      "encryptedBytes",
      "plaintextSha256",
      "encryptedSha256",
      "startedAt",
      "dataRestoredAt",
      "verifiedAt",
      "finishedAt",
      "rpoHours",
      "dataRestoreSeconds",
      "rtoSeconds",
      "totalDrillSeconds",
      "restoreListEntries",
      "sentinels",
      "migrationsMatch",
      "sentinelsMatch",
      "financialCatalogSha256",
      "financialFingerprintSha256",
      "financialMetricsCompared",
      "financialFingerprintMatch",
    ],
    "BACKUP_REPORT",
    problems,
  );
  if (report.status !== "VERIFIED") problems.push("BACKUP_REPORT_NOT_VERIFIED");
  if (report.environment !== environment)
    problems.push("BACKUP_REPORT_ENV_MISMATCH");
  if (!/^[a-f0-9-]{36}$/u.test(String(report.backupId ?? ""))) {
    problems.push("BACKUP_REPORT_ID_INVALID");
  }
  if (!FULL_SHA.test(String(report.gitSha ?? ""))) {
    problems.push("BACKUP_REPORT_SHA_INVALID");
  }
  if (!/^[a-f0-9]{64}$/u.test(String(report.encryptedSha256 ?? ""))) {
    problems.push("BACKUP_REPORT_CIPHERTEXT_DIGEST_INVALID");
  }
  const restoreStartedAt = instant(report.startedAt);
  const verifiedAt = instant(report.verifiedAt);
  const rpoHours = Number(report.rpoHours);
  const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
  if (
    !restoreStartedAt ||
    !verifiedAt ||
    verifiedAt < restoreStartedAt ||
    !Number.isFinite(rpoHours) ||
    rpoHours < 0 ||
    !Number.isFinite(nowMs) ||
    nowMs < verifiedAt
  ) {
    problems.push("BACKUP_REPORT_TIMELINE_INVALID");
  } else {
    const backupFinishedAt = restoreStartedAt - rpoHours * 3_600_000;
    const ageHours = (nowMs - backupFinishedAt) / 3_600_000;
    if (ageHours < 0 || ageHours >= 25) {
      problems.push("BACKUP_REPORT_STALE");
    }
  }
  for (const key of [
    "migrationsMatch",
    "sentinelsMatch",
    "financialFingerprintMatch",
  ]) {
    if (report[key] !== true)
      problems.push(`BACKUP_REPORT_CHECK_FAILED:${key}`);
  }
  if (
    !Number.isSafeInteger(report.restoreListEntries) ||
    report.restoreListEntries <= 0 ||
    !Number.isFinite(report.rtoSeconds) ||
    report.rtoSeconds <= 0
  ) {
    problems.push("BACKUP_REPORT_RESTORE_PROOF_INVALID");
  }
  if (forbiddenContent(JSON.stringify(report))) {
    problems.push("BACKUP_REPORT_PII_OR_SECRET_RISK");
  }
  return [...new Set(problems)].sort();
}

function validateFeatureFlags(flags, problems) {
  if (!record(flags)) {
    problems.push("RELEASE_FEATURE_FLAGS_INVALID");
    return;
  }
  exactKeys(
    flags,
    Object.keys(BETA_PROFILE),
    "RELEASE_FEATURE_FLAGS",
    problems,
  );
  for (const [key, expected] of Object.entries(BETA_PROFILE)) {
    if (flags[key] !== expected) {
      problems.push(`RELEASE_FEATURE_FLAG_MISMATCH:${key}`);
    }
  }
}

function validateRuntimePrerequisites(
  prerequisites,
  problems,
  prefix = "RELEASE_RUNTIME_PREREQUISITES",
) {
  if (!record(prerequisites)) {
    problems.push(`${prefix}_INVALID`);
    return;
  }
  exactKeys(prerequisites, ["PUBLIC_STORE_ENABLED"], prefix, problems);
  if (prerequisites.PUBLIC_STORE_ENABLED !== "true") {
    problems.push(`${prefix}_MISMATCH:PUBLIC_STORE_ENABLED`);
  }
}

function validateBackup(backup, releaseStartedAt, problems) {
  if (!record(backup)) {
    problems.push("RELEASE_BACKUP_INVALID");
    return;
  }
  exactKeys(
    backup,
    [
      "backupId",
      "manifestSha256",
      "ciphertextSha256",
      "verifiedAt",
      "ageHours",
      "restoreDrillEvidenceRef",
    ],
    "RELEASE_BACKUP",
    problems,
  );
  if (!OPAQUE_REF.test(String(backup.backupId ?? ""))) {
    problems.push("RELEASE_BACKUP_ID_INVALID");
  }
  for (const key of ["manifestSha256", "ciphertextSha256"]) {
    if (!SHA256.test(String(backup[key] ?? ""))) {
      problems.push(`RELEASE_BACKUP_DIGEST_INVALID:${key}`);
    }
  }
  if (!OPAQUE_REF.test(String(backup.restoreDrillEvidenceRef ?? ""))) {
    problems.push("RELEASE_RESTORE_EVIDENCE_INVALID");
  }
  const verifiedAt = instant(backup.verifiedAt);
  const ageHours = Number(backup.ageHours);
  if (
    !verifiedAt ||
    !releaseStartedAt ||
    verifiedAt > releaseStartedAt ||
    !Number.isFinite(ageHours) ||
    ageHours < 0 ||
    ageHours >= 25
  ) {
    problems.push("RELEASE_BACKUP_FRESHNESS_INVALID");
    return;
  }
  const measured = (releaseStartedAt - verifiedAt) / 3_600_000;
  if (Math.abs(measured - ageHours) > 0.02) {
    problems.push("RELEASE_BACKUP_AGE_MISMATCH");
  }
}

function validateEvidence(evidence, problems) {
  if (!record(evidence)) {
    problems.push("RELEASE_EVIDENCE_INVALID");
    return;
  }
  exactKeys(
    evidence,
    [
      "localEvidenceSha256",
      "localEvidenceRef",
      "candidateManifestSha256",
      "fullCapabilitySandboxSha256",
      "candidateRailwayInventorySha256",
      "stagingRailwayInventorySha256",
      "programTruthDigest",
      "schemaFingerprint",
      "datamodelFingerprint",
    ],
    "RELEASE_EVIDENCE",
    problems,
  );
  for (const key of [
    "localEvidenceSha256",
    "candidateManifestSha256",
    "fullCapabilitySandboxSha256",
    "candidateRailwayInventorySha256",
    "stagingRailwayInventorySha256",
    "programTruthDigest",
  ]) {
    if (!SHA256.test(String(evidence[key] ?? ""))) {
      problems.push(`RELEASE_EVIDENCE_DIGEST_INVALID:${key}`);
    }
  }
  if (!FINGERPRINT.test(String(evidence.schemaFingerprint ?? ""))) {
    problems.push("RELEASE_SCHEMA_FINGERPRINT_INVALID");
  }
  if (!SHA256.test(String(evidence.datamodelFingerprint ?? ""))) {
    problems.push("RELEASE_DATAMODEL_FINGERPRINT_INVALID");
  }
  if (!OPAQUE_REF.test(String(evidence.localEvidenceRef ?? ""))) {
    problems.push("RELEASE_EVIDENCE_REF_INVALID");
  }
}

function validateServices(services, candidateSha, problems) {
  if (!record(services)) {
    problems.push("RELEASE_SERVICES_INVALID");
    return;
  }
  exactKeys(
    RELEASE_SERVICE_DISPOSITIONS,
    RELEASE_SERVICES,
    "RELEASE_SERVICE_PLAN",
    problems,
  );
  exactKeys(services, RELEASE_SERVICES, "RELEASE_SERVICES", problems);
  for (const service of RELEASE_SERVICES) {
    const value = services[service];
    if (!record(value)) {
      problems.push(`RELEASE_SERVICE_INVALID:${service}`);
      continue;
    }
    exactKeys(
      value,
      [
        "disposition",
        "beforeDeploymentId",
        "afterDeploymentId",
        "publishedSha",
        "expectedConfigFingerprint",
        "configFingerprint",
        "health",
        "evidenceRef",
      ],
      `RELEASE_SERVICE:${service}`,
      problems,
    );
    for (const key of ["beforeDeploymentId", "afterDeploymentId"]) {
      if (!OPAQUE_REF.test(String(value[key] ?? ""))) {
        problems.push(`RELEASE_DEPLOYMENT_ID_INVALID:${service}:${key}`);
      }
    }
    const expectedDisposition = RELEASE_SERVICE_DISPOSITIONS[service];
    if (value.disposition !== expectedDisposition) {
      problems.push(`RELEASE_SERVICE_DISPOSITION_MISMATCH:${service}`);
    }
    if (expectedDisposition === "DEPLOYED") {
      if (value.beforeDeploymentId === value.afterDeploymentId) {
        problems.push(`RELEASE_DEPLOYMENT_NOT_ADVANCED:${service}`);
      }
      if (value.publishedSha !== candidateSha) {
        problems.push(`RELEASE_PUBLISHED_SHA_MISMATCH:${service}`);
      }
      validateServiceFingerprint(
        service,
        value.expectedConfigFingerprint,
        problems,
        "EXPECTED",
      );
      validateServiceFingerprint(service, value.configFingerprint, problems);
      if (value.expectedConfigFingerprint !== value.configFingerprint) {
        problems.push(`RELEASE_SERVICE_CONFIG_FINGERPRINT_MISMATCH:${service}`);
      }
    } else {
      if (value.beforeDeploymentId !== value.afterDeploymentId) {
        problems.push(`RELEASE_UNCHANGED_DEPLOYMENT_DRIFT:${service}`);
      }
      if (value.publishedSha !== null) {
        problems.push(`RELEASE_UNCHANGED_SHA_NOT_NULL:${service}`);
      }
      if (value.configFingerprint !== null) {
        problems.push(`RELEASE_UNCHANGED_FINGERPRINT_NOT_NULL:${service}`);
      }
      if (value.expectedConfigFingerprint !== null) {
        problems.push(
          `RELEASE_UNCHANGED_EXPECTED_FINGERPRINT_NOT_NULL:${service}`,
        );
      }
    }
    if (value.health !== "PASS") {
      problems.push(`RELEASE_SERVICE_HEALTH_NOT_PASS:${service}`);
    }
    if (!OPAQUE_REF.test(String(value.evidenceRef ?? ""))) {
      problems.push(`RELEASE_SERVICE_EVIDENCE_INVALID:${service}`);
    }
  }
}

function validateServiceFingerprint(
  service,
  fingerprint,
  problems,
  kind = "OBSERVED",
) {
  if (
    (BACKEND_IDENTITY_SERVICES.has(service) &&
      !BACKEND_FINGERPRINT.test(String(fingerprint ?? ""))) ||
    (FRONTEND_IDENTITY_SERVICES.has(service) &&
      !FRONTEND_FINGERPRINT.test(String(fingerprint ?? ""))) ||
    (SOURCE_IDENTITY_SERVICES.has(service) && fingerprint !== null)
  ) {
    problems.push(
      kind === "OBSERVED"
        ? `RELEASE_SERVICE_FINGERPRINT_INVALID:${service}`
        : `RELEASE_SERVICE_EXPECTED_FINGERPRINT_INVALID:${service}`,
    );
  }
}

function validateSmoke(smoke, releaseStartedAt, releaseFinishedAt, problems) {
  if (!record(smoke)) {
    problems.push("RELEASE_SMOKE_INVALID");
    return;
  }
  exactKeys(smoke, RELEASE_SMOKE_SURFACES, "RELEASE_SMOKE", problems);
  for (const surface of RELEASE_SMOKE_SURFACES) {
    const value = smoke[surface];
    if (!record(value)) {
      problems.push(`RELEASE_SMOKE_SURFACE_INVALID:${surface}`);
      continue;
    }
    exactKeys(
      value,
      ["result", "observedAt", "evidenceRef"],
      `RELEASE_SMOKE:${surface}`,
      problems,
    );
    const observedAt = instant(value.observedAt);
    if (
      value.result !== "PASS" ||
      !observedAt ||
      (releaseStartedAt && observedAt < releaseStartedAt) ||
      (releaseFinishedAt && observedAt > releaseFinishedAt)
    ) {
      problems.push(`RELEASE_SMOKE_NOT_PASS:${surface}`);
    }
    if (!OPAQUE_REF.test(String(value.evidenceRef ?? ""))) {
      problems.push(`RELEASE_SMOKE_EVIDENCE_INVALID:${surface}`);
    }
  }
}

function validateRollback(
  rollback,
  services,
  candidateSha,
  bindings,
  releaseStartedAt,
  releaseFinishedAt,
  problems,
) {
  if (!record(rollback)) {
    problems.push("RELEASE_ROLLBACK_INVALID");
    return;
  }
  exactKeys(
    rollback,
    [
      "services",
      "nMinusOneSchemaCompatible",
      "startedAt",
      "finishedAt",
      "rtoMs",
      "publishedShaVerified",
      "smokeVerified",
      "result",
    ],
    "RELEASE_ROLLBACK",
    problems,
  );
  const candidateManifest = bindings?.candidateManifest;
  const railwayInventory = bindings?.stagingRailwayInventory;
  const classification =
    record(candidateManifest) && record(railwayInventory)
      ? classifyRollbackTargets(candidateManifest, railwayInventory, {
          inventoryEnvironment: "staging",
          // REL-01 volta ao snapshot imediatamente anterior da propria
          // staging. O targetRef do candidato descreve rollback production e
          // nunca pode selecionar history/IDs de outro ambiente.
          redeployTargetRef: "currentDeployment",
        })
      : null;
  if (!classification || classification.problems.length > 0) {
    problems.push("RELEASE_ROLLBACK_BINDING_INVALID");
  } else if (
    railwayInventory.state !== "AUTHENTICATED_COMPLETE" ||
    classification.buildOnlyServices.length > 0 ||
    classification.absentServices.length > 0
  ) {
    problems.push("RELEASE_ROLLBACK_TARGETS_NOT_EXECUTABLE");
  }
  if (!record(rollback.services)) {
    problems.push("RELEASE_ROLLBACK_DEPLOYMENTS_INVALID");
  } else {
    exactKeys(
      rollback.services,
      RELEASE_SERVICES,
      "RELEASE_ROLLBACK_DEPLOYMENTS",
      problems,
    );
    for (const service of RELEASE_SERVICES) {
      const value = rollback.services[service];
      if (!record(value)) {
        problems.push(`RELEASE_ROLLBACK_SERVICE_INVALID:${service}`);
        continue;
      }
      exactKeys(
        value,
        ["disposition", "deploymentId", "gitSha", "targetRef"],
        `RELEASE_ROLLBACK_SERVICE:${service}`,
        problems,
      );
      const rollbackPlan = candidateManifest?.services?.[service]?.rollback;
      const observed = railwayInventory?.services?.[service];
      const retained = rollbackPlan?.strategy === "RETAIN";
      const expectedDisposition = retained ? "RETAINED" : "ROLLED_BACK";
      if (value.disposition !== expectedDisposition) {
        problems.push(`RELEASE_ROLLBACK_DISPOSITION_MISMATCH:${service}`);
      }
      const releaseService = record(services?.[service])
        ? services[service]
        : null;
      if (retained) {
        if (
          value.deploymentId !== null ||
          value.gitSha !== null ||
          value.targetRef !== null
        ) {
          problems.push(`RELEASE_ROLLBACK_RETAIN_TARGET_INVALID:${service}`);
        }
      } else {
        const targetRef = "currentDeployment";
        const target = record(observed?.[targetRef])
          ? observed[targetRef]
          : null;
        if (
          !target ||
          value.targetRef !== targetRef ||
          value.deploymentId !== target.deploymentId ||
          value.gitSha !== target.gitSha ||
          releaseService?.beforeDeploymentId !== target.deploymentId
        ) {
          problems.push(`RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:${service}`);
        }
        if (value.gitSha === candidateSha) {
          problems.push(`RELEASE_ROLLBACK_SHA_NOT_N_MINUS_ONE:${service}`);
        }
      }
    }
  }
  const startedAt = instant(rollback.startedAt);
  const finishedAt = instant(rollback.finishedAt);
  const rtoMs = Number(rollback.rtoMs);
  if (
    !startedAt ||
    !finishedAt ||
    finishedAt <= startedAt ||
    (releaseStartedAt && startedAt < releaseStartedAt) ||
    (releaseFinishedAt && finishedAt > releaseFinishedAt)
  ) {
    problems.push("RELEASE_ROLLBACK_WINDOW_INVALID");
  }
  if (
    !Number.isSafeInteger(rtoMs) ||
    rtoMs <= 0 ||
    (startedAt &&
      finishedAt &&
      Math.abs(finishedAt - startedAt - rtoMs) > 1_000)
  ) {
    problems.push("RELEASE_ROLLBACK_RTO_INVALID");
  }
  if (
    rollback.nMinusOneSchemaCompatible !== true ||
    rollback.publishedShaVerified !== true ||
    rollback.smokeVerified !== true ||
    rollback.result !== "PASS"
  ) {
    problems.push("RELEASE_ROLLBACK_NOT_PASS");
  }
}

function validateFieldFlows(flows, startedAt, completedAt, problems) {
  if (!Array.isArray(flows) || flows.length !== FIELD_FLOWS.length) {
    problems.push("FIELD_FLOW_COUNT_INVALID");
    return;
  }
  const seen = new Set();
  for (const flow of flows) {
    if (!record(flow)) {
      problems.push("FIELD_FLOW_INVALID");
      continue;
    }
    const flowId = FIELD_FLOWS.includes(flow.id) ? flow.id : "unknown";
    exactKeys(
      flow,
      ["id", "result", "observedAt", "evidenceRef"],
      `FIELD_FLOW:${flowId}`,
      problems,
    );
    if (!FIELD_FLOWS.includes(flow.id) || seen.has(flow.id)) {
      problems.push(`FIELD_FLOW_ID_INVALID:${flowId}`);
    }
    seen.add(flow.id);
    const observedAt = instant(flow.observedAt);
    if (
      flow.result !== "PASS" ||
      !observedAt ||
      (startedAt && observedAt < startedAt) ||
      (completedAt && observedAt > completedAt)
    ) {
      problems.push(`FIELD_FLOW_NOT_PASS:${flowId}`);
    }
    if (!OPAQUE_REF.test(String(flow.evidenceRef ?? ""))) {
      problems.push(`FIELD_FLOW_EVIDENCE_INVALID:${flowId}`);
    }
  }
  for (const id of FIELD_FLOWS) {
    if (!seen.has(id)) problems.push(`FIELD_FLOW_MISSING:${id}`);
  }
}

function validateFieldCriteria(criteria, problems) {
  if (!record(criteria)) {
    problems.push("FIELD_CRITERIA_INVALID");
    return;
  }
  const zeroFields = [
    "crossTenantLeaks",
    "duplicateEffects",
    "totalDivergences",
    "unknownFinancialStates",
    "falseNormalEmptyStates",
    "openUnconditionalP0",
  ];
  const trueFields = [
    "alertsReceived",
    "rollbackExecutable",
    "restoreVerified",
  ];
  exactKeys(
    criteria,
    [...zeroFields, ...trueFields, "backupAgeHours"],
    "FIELD_CRITERIA",
    problems,
  );
  for (const key of zeroFields) {
    if (criteria[key] !== 0) problems.push(`FIELD_CRITERION_NONZERO:${key}`);
  }
  for (const key of trueFields) {
    if (criteria[key] !== true) problems.push(`FIELD_CRITERION_FALSE:${key}`);
  }
  if (
    !Number.isFinite(criteria.backupAgeHours) ||
    criteria.backupAgeHours < 0 ||
    criteria.backupAgeHours >= 25
  ) {
    problems.push("FIELD_BACKUP_AGE_INVALID");
  }
}

function validateTraining(training, startedAt, completedAt, problems) {
  if (!record(training)) {
    problems.push("FIELD_TRAINING_INVALID");
    return;
  }
  exactKeys(
    training,
    [
      "operatorRole",
      "completedAt",
      "comprehensionChecked",
      "emergencyChannelTested",
      "evidenceRef",
    ],
    "FIELD_TRAINING",
    problems,
  );
  const trainedAt = instant(training.completedAt);
  if (
    !SAFE_REF.test(String(training.operatorRole ?? "")) ||
    !trainedAt ||
    (startedAt && trainedAt < startedAt) ||
    (completedAt && trainedAt > completedAt) ||
    training.comprehensionChecked !== true ||
    training.emergencyChannelTested !== true ||
    !OPAQUE_REF.test(String(training.evidenceRef ?? ""))
  ) {
    problems.push("FIELD_TRAINING_NOT_PASS");
  }
}

function validateModeratedStudy(
  study,
  fieldStartedAt,
  fieldCompletedAt,
  problems,
) {
  if (!record(study)) {
    problems.push("FIELD_MODERATED_STUDY_REQUIRED");
    return;
  }
  exactKeys(
    study,
    [
      "participantCount",
      "cohorts",
      "startedAt",
      "completedAt",
      "taskCompletionRate",
      "totalUnderstandingRate",
      "operatorFailureVsEmptyRate",
      "financialOrPrivacyErrors",
      "accessibilityImpossibleTasks",
      "evidenceRef",
      "abandonmentEvidenceRef",
    ],
    "FIELD_MODERATED_STUDY",
    problems,
  );
  const participantCount = study.participantCount;
  if (
    !Number.isSafeInteger(participantCount) ||
    participantCount < 8 ||
    participantCount > 12
  ) {
    problems.push("FIELD_MODERATED_STUDY_PARTICIPANT_COUNT_INVALID");
  }

  const cohortMinimums = {
    age60Plus: 2,
    lowDigitalFamiliarity: 2,
    lowVision: 1,
    assistiveTechnologyOrKeyboard: 1,
    motorLimitation: 1,
    basicAndroidMobileNetwork: 1,
  };
  if (!record(study.cohorts)) {
    problems.push("FIELD_MODERATED_STUDY_COHORTS_INVALID");
  } else {
    exactKeys(
      study.cohorts,
      Object.keys(cohortMinimums),
      "FIELD_MODERATED_STUDY_COHORTS",
      problems,
    );
    for (const [cohort, minimum] of Object.entries(cohortMinimums)) {
      const count = study.cohorts[cohort];
      if (
        !Number.isSafeInteger(count) ||
        count < minimum ||
        (Number.isSafeInteger(participantCount) && count > participantCount)
      ) {
        problems.push(`FIELD_MODERATED_STUDY_COHORT_INVALID:${cohort}`);
      }
    }
  }

  const studyStartedAt = instant(study.startedAt);
  const studyCompletedAt = instant(study.completedAt);
  if (
    !studyStartedAt ||
    !studyCompletedAt ||
    studyCompletedAt <= studyStartedAt ||
    (fieldStartedAt && studyStartedAt < fieldStartedAt) ||
    (fieldCompletedAt && studyCompletedAt > fieldCompletedAt)
  ) {
    problems.push("FIELD_MODERATED_STUDY_WINDOW_INVALID");
  }
  if (!rateAtLeast(study.taskCompletionRate, 0.9)) {
    problems.push("FIELD_MODERATED_STUDY_COMPLETION_INVALID");
  }
  for (const key of ["totalUnderstandingRate", "operatorFailureVsEmptyRate"]) {
    if (study[key] !== 1) {
      problems.push(`FIELD_MODERATED_STUDY_RATE_NOT_TOTAL:${key}`);
    }
  }
  for (const key of [
    "financialOrPrivacyErrors",
    "accessibilityImpossibleTasks",
  ]) {
    if (study[key] !== 0) {
      problems.push(`FIELD_MODERATED_STUDY_NONZERO:${key}`);
    }
  }
  for (const key of ["evidenceRef", "abandonmentEvidenceRef"]) {
    if (!OPAQUE_REF.test(String(study[key] ?? ""))) {
      problems.push(`FIELD_MODERATED_STUDY_EVIDENCE_INVALID:${key}`);
    }
  }
}

function rateAtLeast(value, minimum) {
  return Number.isFinite(value) && value >= minimum && value <= 1;
}

function exactKeys(value, expected, prefix, problems) {
  if (!record(value)) {
    problems.push(`${prefix}_KEYS_INVALID`);
    return;
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (
    actual.length !== wanted.length ||
    actual.some((key, index) => key !== wanted[index])
  ) {
    problems.push(`${prefix}_KEYS_INVALID`);
  }
}

function instant(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)
  ) {
    return null;
  }
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : null;
}

function record(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (record(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function forbiddenContent(serialized) {
  return (
    /(?:https?:\/\/[^\s"}]*[?&](?:token|key|secret)=|bearer\s|postgres(?:ql)?:\/\/|redis(?:s)?:\/\/)/iu.test(
      serialized,
    ) ||
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu.test(serialized) ||
    /(?<![A-Za-z0-9])\+?55[ ()-]*\d{2}[ ()-]*\d{4,5}[ -]*\d{4}(?![A-Za-z0-9])/u.test(
      serialized,
    ) ||
    /["']?(?:password|secret|authorization|cookie|trackingToken|api[_-]?key|access[_-]?token|client[_-]?secret)["']?\s*[=:]/iu.test(
      serialized,
    ) ||
    /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})/u.test(
      serialized,
    )
  );
}
