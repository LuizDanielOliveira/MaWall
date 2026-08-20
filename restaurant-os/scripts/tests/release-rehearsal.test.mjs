import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";

import { BETA_PROFILE, RELEASE_SERVICES } from "../lib/release-candidate.mjs";
import {
  FIELD_FLOWS,
  REL00_REQUIRED_PHASES,
  RELEASE_SERVICE_DISPOSITIONS,
  RELEASE_SMOKE_SURFACES,
  byteEvidenceDigest,
  candidateTreeSourceProblems,
  canonicalEvidenceDigest,
  fieldRehearsalProblems,
  localPhaseArtifactProblems,
  releaseRehearsalProblems,
  restoreReportProblems,
  stagingRollbackAncestryProblems,
} from "../lib/release-rehearsal.mjs";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SHA = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: REPOSITORY_ROOT,
  encoding: "utf8",
}).trim();
const TARGET_SHA = execFileSync("git", ["rev-parse", "HEAD^"], {
  cwd: REPOSITORY_ROOT,
  encoding: "utf8",
}).trim();
const MIGRATION_BASE_SHA = "1dcb53badf370fe3274e380974d97daae2b584f4";
const DIGEST = `sha256:${"c".repeat(64)}`;
const MIGRATION_HEAD = "20260818050000_cartao_online_politica_e_trilho";
const FINGERPRINT = "sha256:534648fcd839b823";
const DATAMODEL_FINGERPRINT =
  "sha256:bf9edc28232bda477f28e86f04b13bc6e891c2467ea71e48122ea60b8bbf0f7d";

test("accepts a complete staging release and measured rollback", () => {
  const report = releaseReport();
  assert.deepEqual(releaseProblems(report), []);
  const publishedFingerprints = Object.values(report.services)
    .map((service) => service.configFingerprint)
    .filter((value) => value !== null);
  assert.equal(
    new Set(publishedFingerprints).size,
    publishedFingerprints.length,
  );
  assert.equal(report.services["db-backup"].configFingerprint, null);
  assert.equal(report.services.redpanda.disposition, "UNCHANGED");
});

test("refuses stale backup, missing service and secret-bearing evidence", () => {
  const report = releaseReport();
  report.backup.verifiedAt = "2026-08-10T00:00:00.000Z";
  report.backup.ageHours = 60;
  delete report.services.api;
  report.executedBy = "Bearer secret-value";

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_BACKUP_FRESHNESS_INVALID"));
  assert.ok(problems.includes("RELEASE_SERVICES_KEYS_INVALID"));
  assert.ok(problems.includes("RELEASE_PII_OR_SECRET_RISK"));
});

test("rejects dispositions outside the versioned candidate plan", () => {
  const report = releaseReport();
  report.services.api.disposition = "UNCHANGED";
  report.services.api.afterDeploymentId =
    report.services.api.beforeDeploymentId;
  report.services.api.publishedSha = null;
  report.services.api.configFingerprint = null;
  report.services.redpanda.disposition = "DEPLOYED";
  report.services.redpanda.afterDeploymentId = "after-redpanda-forbidden";
  report.services.redpanda.publishedSha = SHA;

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_SERVICE_DISPOSITION_MISMATCH:api"));
  assert.ok(problems.includes("RELEASE_SERVICE_DISPOSITION_MISMATCH:redpanda"));
});

test("validates service-specific identity shapes instead of one global fingerprint", () => {
  const report = releaseReport();
  report.configFingerprint = FINGERPRINT;
  report.services.api.configFingerprint = "sha256:0123456789abcdef";
  report.services.web.configFingerprint = "0123456789abcdef";
  report.services["db-backup"].configFingerprint = "0123456789abcdef";
  report.services["db-backup"].publishedSha = TARGET_SHA;
  report.services.redpanda.publishedSha = SHA;
  report.services.redpanda.configFingerprint = "sha256:0123456789abcdef";

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_KEYS_INVALID"));
  assert.ok(problems.includes("RELEASE_SERVICE_FINGERPRINT_INVALID:api"));
  assert.ok(problems.includes("RELEASE_SERVICE_FINGERPRINT_INVALID:web"));
  assert.ok(problems.includes("RELEASE_SERVICE_FINGERPRINT_INVALID:db-backup"));
  assert.ok(problems.includes("RELEASE_PUBLISHED_SHA_MISMATCH:db-backup"));
  assert.ok(problems.includes("RELEASE_UNCHANGED_SHA_NOT_NULL:redpanda"));
  assert.ok(
    problems.includes("RELEASE_UNCHANGED_FINGERPRINT_NOT_NULL:redpanda"),
  );
});

test("rejects deployment and rollback evidence that do not align", () => {
  const report = releaseReport();
  report.services.worker.afterDeploymentId =
    report.services.worker.beforeDeploymentId;
  report.rollback.services.api.deploymentId = "wrong-api-deployment";
  report.rollback.services.worker.disposition = "RETAINED";
  report.rollback.services.worker.deploymentId =
    report.services.worker.afterDeploymentId;
  report.rollback.services.redpanda.disposition = "ROLLED_BACK";
  report.rollback.services.redpanda.deploymentId = "wrong-redpanda-deployment";
  report.rollback.services.api.gitSha = SHA;

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_DEPLOYMENT_NOT_ADVANCED:worker"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_SHA_NOT_N_MINUS_ONE:api"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_DISPOSITION_MISMATCH:worker"));
  assert.ok(
    problems.includes("RELEASE_ROLLBACK_DISPOSITION_MISMATCH:redpanda"),
  );
  assert.ok(
    problems.includes("RELEASE_ROLLBACK_RETAIN_TARGET_INVALID:redpanda"),
  );
});

test("separa a base da policy de migrations dos rollbacks por servico", () => {
  const randomTarget = releaseReport();
  randomTarget.rollback.services.api.gitSha = "c".repeat(40);
  assert.ok(
    releaseProblems(randomTarget).includes(
      "RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api",
    ),
  );

  const forgedBase = releaseReport();
  const forgedBindings = releaseBindings(forgedBase);
  forgedBase.migrationPolicyBaseSha = TARGET_SHA;
  assert.ok(
    releaseRehearsalProblems(forgedBase, forgedBindings).includes(
      "RELEASE_CANDIDATE_MANIFEST_BASE_SHA_MISMATCH",
    ),
  );

  const candidateTarget = releaseReport();
  candidateTarget.rollback.services.api.gitSha = candidateTarget.candidateSha;
  const candidateProblems = releaseProblems(candidateTarget);
  assert.ok(
    candidateProblems.includes("RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api"),
  );
  assert.ok(
    candidateProblems.includes("RELEASE_ROLLBACK_SHA_NOT_N_MINUS_ONE:api"),
  );
});

test("REL-01 template separa policy de migration e rollback observado", () => {
  const template = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/releases/rel-01-rehearsal.template.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(template.schemaVersion, 2);
  assert.equal(template.migrationPolicyBaseSha, MIGRATION_BASE_SHA);
  assert.equal(Object.hasOwn(template.rollback, "targetSha"), false);
  assert.deepEqual(template.runtimePrerequisites, {
    PUBLIC_STORE_ENABLED: "true",
  });
  assert.equal(template.evidence.candidateManifestSha256, null);
  assert.equal(template.evidence.fullCapabilitySandboxSha256, null);
  assert.equal(template.evidence.candidateRailwayInventorySha256, null);
  assert.equal(template.evidence.stagingRailwayInventorySha256, null);
  assert.deepEqual(template.featureFlags, BETA_PROFILE);
  for (const service of RELEASE_SERVICES) {
    assert.equal(
      Object.hasOwn(template.services[service], "expectedConfigFingerprint"),
      true,
      service,
    );
    assert.equal(
      template.rollback.services[service].targetRef,
      service === "redpanda" ? null : "currentDeployment",
    );
  }
  assert.equal(template.rehearsalResult, "PENDING");
  assert.equal(template.promotion.decision, "NO_GO");
  assert.equal(template.promotion.promotionEligible, false);
  assert.ok(template.promotion.unresolvedBlockerCodes.length > 0);
});

test("accepts all FIELD-01 flows with zero violated invariants", () => {
  assert.deepEqual(fieldProblems(fieldReport()), []);
});

test("FIELD-01 template starts fail-closed with a training evidence slot", () => {
  const template = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/field/field-01-rehearsal.template.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(template.decision, "NO_GO");
  assert.equal(template.training.evidenceRef, null);
  assert.equal(template.moderatedStudy.participantCount, null);
});

test("FIELD-01 cannot claim GO with a duplicate effect or missing flow", () => {
  const report = fieldReport();
  report.criteria.duplicateEffects = 1;
  report.flows.pop();

  const problems = fieldProblems(report);
  assert.ok(problems.includes("FIELD_CRITERION_NONZERO:duplicateEffects"));
  assert.ok(problems.includes("FIELD_FLOW_COUNT_INVALID"));
});

test("REL-01 binds the exact REL-00 bytes, candidate SHA, branch and schema", () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);

  report.evidence.localEvidenceSha256 = flipLastNibble(
    report.evidence.localEvidenceSha256,
  );
  assert.ok(
    releaseRehearsalProblems(report, bindings).includes(
      "RELEASE_LOCAL_EVIDENCE_DIGEST_MISMATCH",
    ),
  );

  const shaReport = releaseReport();
  const shaBindings = releaseBindings(shaReport);
  shaReport.candidateSha = TARGET_SHA;
  assert.ok(
    releaseRehearsalProblems(shaReport, shaBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_CANDIDATE_SHA_MISMATCH",
    ),
  );

  const branchReport = releaseReport();
  const branchBindings = releaseBindings(branchReport);
  branchBindings.localEvidence.candidate.branch = "codex/forged-branch";
  refreshLocalEvidenceSource(branchReport, branchBindings);
  assert.ok(
    releaseRehearsalProblems(branchReport, branchBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_BRANCH_MISMATCH",
    ),
  );

  const schemaReport = releaseReport();
  const schemaBindings = releaseBindings(schemaReport);
  schemaBindings.localEvidence.candidate.schema.migrationHead =
    "20260812045001_forged_head";
  refreshLocalEvidenceSource(schemaReport, schemaBindings);
  assert.ok(
    releaseRehearsalProblems(schemaReport, schemaBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_MIGRATION_HEAD_MISMATCH",
    ),
  );

  const datamodelReport = releaseReport();
  const datamodelBindings = releaseBindings(datamodelReport);
  datamodelBindings.localEvidence.candidate.schema.datamodelFingerprint = `sha256:${"7".repeat(64)}`;
  refreshLocalEvidenceSource(datamodelReport, datamodelBindings);
  assert.ok(
    releaseRehearsalProblems(datamodelReport, datamodelBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_DATAMODEL_FINGERPRINT_MISMATCH",
    ),
  );
});

test("REL-01 binds Program Truth and keeps every smoke inside the release window", () => {
  const truthReport = releaseReport();
  const truthBindings = releaseBindings(truthReport);
  truthBindings.localEvidence.programTruthDigest = `sha256:${"1".repeat(64)}`;
  refreshLocalEvidenceSource(truthReport, truthBindings);
  assert.ok(
    releaseRehearsalProblems(truthReport, truthBindings).includes(
      "RELEASE_PROGRAM_TRUTH_DIGEST_MISMATCH",
    ),
  );

  const smokeReport = releaseReport();
  smokeReport.smoke.api.observedAt = "2026-08-12T11:59:59.999Z";
  assert.ok(
    releaseProblems(smokeReport).includes("RELEASE_SMOKE_NOT_PASS:api"),
  );
});

test("REL-01 binds candidate bytes, release id, runtime prerequisites and expected config", () => {
  const digestReport = releaseReport();
  const digestBindings = releaseBindings(digestReport);
  digestReport.evidence.candidateManifestSha256 = flipLastNibble(
    digestReport.evidence.candidateManifestSha256,
  );
  assert.ok(
    releaseRehearsalProblems(digestReport, digestBindings).includes(
      "RELEASE_CANDIDATE_MANIFEST_DIGEST_MISMATCH",
    ),
  );

  const idReport = releaseReport();
  idReport.releaseId = "forged-release-id";
  assert.ok(
    releaseProblems(idReport).includes("RELEASE_ID_CANDIDATE_MISMATCH"),
  );

  const runtimeReport = releaseReport();
  runtimeReport.runtimePrerequisites.PUBLIC_STORE_ENABLED = "false";
  assert.ok(
    releaseProblems(runtimeReport).includes(
      "RELEASE_RUNTIME_PREREQUISITES_MISMATCH:PUBLIC_STORE_ENABLED",
    ),
  );
  assert.ok(
    releaseProblems(runtimeReport).includes(
      "RELEASE_RUNTIME_PREREQUISITES_MISMATCH",
    ),
  );

  const configReport = releaseReport();
  configReport.services.api.expectedConfigFingerprint = "ffffffffffffffff";
  assert.ok(
    releaseProblems(configReport).includes(
      "RELEASE_SERVICE_CONFIG_FINGERPRINT_MISMATCH:api",
    ),
  );
});

test("REL-01 exige snapshot staging fresco e anterior ao inicio", () => {
  const exactlyOneHour = releaseReport();
  const exactlyBindings = releaseBindings(exactlyOneHour);
  exactlyBindings.stagingRailwayInventory.capturedAt =
    "2026-08-12T11:00:00.000Z";
  refreshStagingInventorySource(exactlyOneHour, exactlyBindings);
  assert.deepEqual(
    releaseRehearsalProblems(exactlyOneHour, exactlyBindings),
    [],
  );

  const stale = releaseReport();
  const staleBindings = releaseBindings(stale);
  staleBindings.stagingRailwayInventory.capturedAt = "2026-08-12T10:59:59.999Z";
  refreshStagingInventorySource(stale, staleBindings);
  assert.ok(
    releaseRehearsalProblems(stale, staleBindings).includes(
      "RELEASE_STAGING_RAILWAY_INVENTORY_CAPTURE_INVALID",
    ),
  );

  const future = releaseReport();
  const futureBindings = releaseBindings(future);
  futureBindings.stagingRailwayInventory.capturedAt =
    "2026-08-12T12:00:00.001Z";
  refreshStagingInventorySource(future, futureBindings);
  assert.ok(
    releaseRehearsalProblems(future, futureBindings).includes(
      "RELEASE_STAGING_RAILWAY_INVENTORY_CAPTURE_INVALID",
    ),
  );
});

test("REL-01 usa staging-before mesmo se production selecionar outro targetRef", () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  bindings.candidateManifest.services.api.rollback.targetRef =
    "previousSuccessfulDeployment";
  bindings.candidateManifestSource = jsonBytes(bindings.candidateManifest);
  report.evidence.candidateManifestSha256 = byteEvidenceDigest(
    bindings.candidateManifestSource,
  );
  assert.deepEqual(releaseRehearsalProblems(report, bindings), []);

  report.rollback.services.api.targetRef = "previousSuccessfulDeployment";
  report.rollback.services.api.deploymentId =
    bindings.stagingRailwayInventory.services.api.previousSuccessfulDeployment.deploymentId;
  report.rollback.services.api.gitSha =
    bindings.stagingRailwayInventory.services.api.previousSuccessfulDeployment.gitSha;
  assert.ok(
    releaseRehearsalProblems(report, bindings).includes(
      "RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api",
    ),
  );
});

test("REL-01 prova existencia e ancestralidade dos SHAs de rollback staging", async () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  assert.deepEqual(
    await stagingRollbackAncestryProblems(report, bindings, {
      commitExists: async () => true,
      isAncestor: async () => true,
    }),
    [],
  );
  assert.ok(
    (
      await stagingRollbackAncestryProblems(report, bindings, {
        commitExists: async () => false,
        isAncestor: async () => true,
      })
    ).includes("RELEASE_STAGING_ROLLBACK_SHA_NOT_FOUND:api"),
  );
  assert.ok(
    (
      await stagingRollbackAncestryProblems(report, bindings, {
        commitExists: async () => true,
        isAncestor: async () => false,
      })
    ).includes("RELEASE_STAGING_ROLLBACK_SHA_NOT_ANCESTOR:api"),
  );
});

test("REL-01 aceita somente artefatos vindos dos paths canonicos do candidate tree", async () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  const byPath = new Map([
    [
      "restaurant-os/docs/releases/rel-00-beta-candidate.json",
      bindings.candidateManifestSource,
    ],
    [
      "restaurant-os/docs/releases/full-capability-sandbox.json",
      bindings.sandboxProfileSource,
    ],
    [
      "restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json",
      bindings.candidateRailwayInventorySource,
    ],
  ]);
  assert.deepEqual(
    await candidateTreeSourceProblems(report, bindings, {
      readBlob: async (_sha, path) => byPath.get(path),
    }),
    [],
  );
  assert.ok(
    (
      await candidateTreeSourceProblems(report, bindings, {
        readBlob: async (_sha, path) =>
          path.endsWith("rel-00-beta-candidate.json")
            ? Buffer.from("{}\n", "utf8")
            : byPath.get(path),
      })
    ).includes("RELEASE_CANDIDATE_MANIFEST_NOT_FROM_CANDIDATE_TREE"),
  );

  const candidatePath =
    "restaurant-os/docs/releases/rel-00-beta-candidate.json";
  const invalidUtf8TreeBytes = Buffer.from([
    0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d, 0x0a,
  ]);
  const normalizedReplacementBytes = Buffer.from([
    0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xef, 0xbf, 0xbd, 0x22, 0x7d, 0x0a,
  ]);
  const adversarialBindings = {
    ...bindings,
    candidateManifestSource: normalizedReplacementBytes,
  };
  assert.ok(
    (
      await candidateTreeSourceProblems(report, adversarialBindings, {
        readBlob: async (_sha, path) =>
          path === candidatePath ? invalidUtf8TreeBytes : byPath.get(path),
      })
    ).includes("RELEASE_CANDIDATE_MANIFEST_NOT_FROM_CANDIDATE_TREE"),
  );
  assert.ok(
    (
      await candidateTreeSourceProblems(report, bindings, {
        readBlob: async (_sha, path) => byPath.get(path).toString("utf8"),
      })
    ).includes("RELEASE_CANDIDATE_MANIFEST_NOT_FROM_CANDIDATE_TREE"),
  );
});

test("REL-00 evidence requires the exact ordered all-green phase catalog", () => {
  const missingReport = releaseReport();
  const missingBindings = releaseBindings(missingReport);
  missingBindings.localEvidence.phases.splice(4, 1);
  refreshLocalEvidenceSource(missingReport, missingBindings);
  assert.ok(
    releaseRehearsalProblems(missingReport, missingBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_PHASE_CATALOG_INVALID",
    ),
  );

  const forgedReport = releaseReport();
  const forgedBindings = releaseBindings(forgedReport);
  const phase = forgedBindings.localEvidence.phases[6];
  phase.status = "PASS";
  phase.exitCode = 0;
  phase.candidateSha = TARGET_SHA;
  phase.tool.version = "Bearer definitely-not-a-version";
  phase.artifactSha256 = "sha256:bad";
  phase.logRef = "elsewhere.log";
  phase.testSummary = {
    status: "PASS",
    passed: 9,
    failed: 0,
    skipped: 1,
    total: 10,
  };
  phase.finishedAt = "2026-08-12T09:00:00.000Z";
  forgedBindings.localEvidence.unexpected = "person@example.com";
  refreshLocalEvidenceSource(forgedReport, forgedBindings);
  const problems = releaseRehearsalProblems(forgedReport, forgedBindings);
  for (const code of [
    `RELEASE_LOCAL_EVIDENCE_PHASE_NOT_PASS:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_TOOL_INVALID:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_INVALID:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_LOG_INVALID:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_TEST_SUMMARY_INVALID:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_WINDOW_INVALID:${phase.name}`,
    "RELEASE_LOCAL_EVIDENCE_KEYS_INVALID",
    "RELEASE_LOCAL_EVIDENCE_PII_OR_SECRET_RISK",
  ]) {
    assert.ok(problems.includes(code), code);
  }
});

test("REL-00 reopens every canonical phase log and verifies its exact bytes", async () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  const artifacts = new Map();
  for (const phase of bindings.localEvidence.phases) {
    const source = Buffer.from(`verified bytes for ${phase.name}\n`, "utf8");
    artifacts.set(phase.logRef, source);
    phase.artifactSha256 = byteEvidenceDigest(source);
  }
  const opened = [];
  const readArtifact = async (ref) => {
    opened.push(ref);
    if (!artifacts.has(ref)) throw new Error("missing phase artifact");
    return artifacts.get(ref);
  };

  assert.deepEqual(
    await localPhaseArtifactProblems(bindings.localEvidence, { readArtifact }),
    [],
  );
  assert.deepEqual(
    opened,
    bindings.localEvidence.phases.map(({ logRef }) => logRef),
  );

  const tamperedPhase = bindings.localEvidence.phases[4];
  artifacts.set(tamperedPhase.logRef, Buffer.from("tampered\n", "utf8"));
  assert.ok(
    (
      await localPhaseArtifactProblems(bindings.localEvidence, {
        readArtifact,
      })
    ).includes(
      `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_DIGEST_MISMATCH:${tamperedPhase.name}`,
    ),
  );

  artifacts.delete(bindings.localEvidence.phases[7].logRef);
  assert.ok(
    (
      await localPhaseArtifactProblems(bindings.localEvidence, {
        readArtifact,
      })
    ).includes(
      `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_MISSING:${bindings.localEvidence.phases[7].name}`,
    ),
  );

  const readsBeforeForgedRef = opened.length;
  bindings.localEvidence.phases[9].logRef = "../outside.log";
  assert.ok(
    (
      await localPhaseArtifactProblems(bindings.localEvidence, {
        readArtifact,
      })
    ).includes(
      `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_PATH_INVALID:${bindings.localEvidence.phases[9].name}`,
    ),
  );
  assert.equal(
    opened.length,
    readsBeforeForgedRef + REL00_REQUIRED_PHASES.length - 1,
  );
});

test("FIELD-01 binds the exact validated REL manifest and candidate SHA", () => {
  const digestFixture = fieldFixture(fieldReport());
  digestFixture.report.releaseManifestSha256 = flipLastNibble(
    digestFixture.report.releaseManifestSha256,
  );
  assert.ok(
    fieldRehearsalProblems(
      digestFixture.report,
      digestFixture.bindings,
    ).includes("FIELD_RELEASE_MANIFEST_DIGEST_MISMATCH"),
  );

  const shaFixture = fieldFixture(fieldReport());
  shaFixture.report.releaseSha = TARGET_SHA;
  assert.ok(
    fieldRehearsalProblems(shaFixture.report, shaFixture.bindings).includes(
      "FIELD_RELEASE_SHA_MISMATCH",
    ),
  );

  const invalidReleaseFixture = fieldFixture(fieldReport());
  invalidReleaseFixture.bindings.releaseReport.rehearsalResult = "FAIL";
  refreshReleaseReportSource(
    invalidReleaseFixture.report,
    invalidReleaseFixture.bindings,
  );
  assert.ok(
    fieldRehearsalProblems(
      invalidReleaseFixture.report,
      invalidReleaseFixture.bindings,
    ).includes("FIELD_RELEASE_MANIFEST_NOT_VALIDATED"),
  );
});

test("FIELD-01 requires the moderated 8-12 person accessibility study", () => {
  const missing = fieldReport();
  delete missing.moderatedStudy;
  assert.ok(fieldProblems(missing).includes("FIELD_MODERATED_STUDY_REQUIRED"));

  const weak = fieldReport();
  weak.moderatedStudy.participantCount = 7;
  weak.moderatedStudy.cohorts.lowVision = 0;
  weak.moderatedStudy.taskCompletionRate = 0.89;
  weak.moderatedStudy.totalUnderstandingRate = 0.99;
  weak.moderatedStudy.financialOrPrivacyErrors = 1;
  weak.moderatedStudy.startedAt = "2026-08-12T13:59:00.000Z";
  const problems = fieldProblems(weak);
  assert.ok(
    problems.includes("FIELD_MODERATED_STUDY_PARTICIPANT_COUNT_INVALID"),
  );
  assert.ok(
    problems.includes("FIELD_MODERATED_STUDY_COHORT_INVALID:lowVision"),
  );
  assert.ok(problems.includes("FIELD_MODERATED_STUDY_COMPLETION_INVALID"));
  assert.ok(
    problems.includes(
      "FIELD_MODERATED_STUDY_RATE_NOT_TOTAL:totalUnderstandingRate",
    ),
  );
  assert.ok(
    problems.includes("FIELD_MODERATED_STUDY_NONZERO:financialOrPrivacyErrors"),
  );
  assert.ok(problems.includes("FIELD_MODERATED_STUDY_WINDOW_INVALID"));

  const overCapacity = fieldReport();
  overCapacity.moderatedStudy.participantCount = 13;
  overCapacity.moderatedStudy.operatorFailureVsEmptyRate = 0.99;
  overCapacity.moderatedStudy.accessibilityImpossibleTasks = 1;
  overCapacity.moderatedStudy.evidenceRef = "bad ref with spaces";
  const overCapacityProblems = fieldProblems(overCapacity);
  assert.ok(
    overCapacityProblems.includes(
      "FIELD_MODERATED_STUDY_PARTICIPANT_COUNT_INVALID",
    ),
  );
  assert.ok(
    overCapacityProblems.includes(
      "FIELD_MODERATED_STUDY_RATE_NOT_TOTAL:operatorFailureVsEmptyRate",
    ),
  );
  assert.ok(
    overCapacityProblems.includes(
      "FIELD_MODERATED_STUDY_NONZERO:accessibilityImpossibleTasks",
    ),
  );
  assert.ok(
    overCapacityProblems.includes(
      "FIELD_MODERATED_STUDY_EVIDENCE_INVALID:evidenceRef",
    ),
  );
});

test("FIELD-01 binds backup age and requires opaque training evidence", () => {
  const backup = fieldReport();
  backup.criteria.backupAgeHours = 1;
  assert.ok(
    fieldProblems(backup).includes("FIELD_BACKUP_AGE_RELEASE_MISMATCH"),
  );

  const training = fieldReport();
  training.training.evidenceRef = "";
  assert.ok(fieldProblems(training).includes("FIELD_TRAINING_NOT_PASS"));
});

test("REL and FIELD CLIs revalidate local bytes without attesting opaque refs", () => {
  const directory = mkdtempSync(join(tmpdir(), "mawall-rel-field-"));
  let cleanupPhaseArtifacts = () => {};
  try {
    const releaseManifest = releaseReport();
    const releaseBinding = releaseBindings(releaseManifest);
    cleanupPhaseArtifacts = materializePhaseArtifacts(
      releaseManifest,
      releaseBinding,
    );
    const releaseSource = jsonBytes(releaseManifest);
    const fieldEvidence = fieldReport();
    fieldEvidence.releaseManifestSha256 = byteEvidenceDigest(releaseSource);

    const releasePath = join(directory, "release.json");
    const localPath = join(directory, "rel00.json");
    const candidatePath = join(directory, "candidate.json");
    const candidateInventoryPath = join(
      directory,
      "candidate-railway-inventory.json",
    );
    const stagingInventoryPath = join(
      directory,
      "staging-railway-inventory.json",
    );
    const sandboxPath = join(directory, "full-capability-sandbox.json");
    const fieldPath = join(directory, "field.json");
    writeFileSync(releasePath, releaseSource);
    writeFileSync(localPath, releaseBinding.localEvidenceSource);
    writeFileSync(candidatePath, releaseBinding.candidateManifestSource);
    writeFileSync(
      candidateInventoryPath,
      releaseBinding.candidateRailwayInventorySource,
    );
    writeFileSync(
      stagingInventoryPath,
      releaseBinding.stagingRailwayInventorySource,
    );
    writeFileSync(sandboxPath, releaseBinding.sandboxProfileSource);
    writeFileSync(fieldPath, jsonBytes(fieldEvidence));

    const releaseResult = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../release-manifest.mjs", import.meta.url)),
        "verify",
        releasePath,
        localPath,
        candidatePath,
        candidateInventoryPath,
        stagingInventoryPath,
        sandboxPath,
      ],
      { encoding: "utf8" },
    );
    assert.equal(releaseResult.status, 0, releaseResult.stderr);
    const releaseOutput = JSON.parse(releaseResult.stdout);
    assert.equal(releaseOutput.status, "REHEARSAL_STRUCTURE_VALID");
    assert.equal(
      releaseOutput.externalEvidenceAttestation,
      "UNVERIFIED_OPAQUE_REFERENCES",
    );
    assert.equal(releaseOutput.promotionDecision, "NO_GO");

    const fieldResult = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../field-rehearsal.mjs", import.meta.url)),
        "verify",
        fieldPath,
        releasePath,
        localPath,
        candidatePath,
        candidateInventoryPath,
        stagingInventoryPath,
        sandboxPath,
      ],
      { encoding: "utf8" },
    );
    assert.equal(fieldResult.status, 0, fieldResult.stderr);
    const fieldOutput = JSON.parse(fieldResult.stdout);
    assert.equal(fieldOutput.status, "FIELD_STRUCTURE_VALID");
    assert.equal(
      fieldOutput.externalEvidenceAttestation,
      "UNVERIFIED_OPAQUE_REFERENCES",
    );
    assert.equal(fieldOutput.promotionDecision, "NO_GO");
  } finally {
    cleanupPhaseArtifacts();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("REL and FIELD CLIs report missing inputs as sanitized structured JSON", () => {
  const releaseResult = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../release-manifest.mjs", import.meta.url)),
      "verify",
      "definitely-missing-release.json",
      "definitely-missing-rel00.json",
      "definitely-missing-candidate.json",
      "definitely-missing-candidate-inventory.json",
      "definitely-missing-staging-inventory.json",
      "definitely-missing-sandbox.json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(releaseResult.status, 1);
  assert.deepEqual(JSON.parse(releaseResult.stderr), {
    status: "NO_GO",
    code: "RELEASE_INPUT_READ_FAILED",
    input: "releaseManifest",
  });
  assert.doesNotMatch(releaseResult.stderr, /ENOENT|node:internal|at file:/u);

  const fieldResult = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../field-rehearsal.mjs", import.meta.url)),
      "verify",
      "definitely-missing-field.json",
      "definitely-missing-release.json",
      "definitely-missing-rel00.json",
      "definitely-missing-candidate.json",
      "definitely-missing-candidate-inventory.json",
      "definitely-missing-staging-inventory.json",
      "definitely-missing-sandbox.json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(fieldResult.status, 1);
  assert.deepEqual(JSON.parse(fieldResult.stderr), {
    status: "NO_GO",
    code: "FIELD_INPUT_READ_FAILED",
    input: "fieldEvidence",
  });
  assert.doesNotMatch(fieldResult.stderr, /ENOENT|node:internal|at file:/u);
});

test("canonical evidence digest is independent of object insertion order", () => {
  assert.equal(
    canonicalEvidenceDigest({ a: 1, b: { c: true, d: 2 } }),
    canonicalEvidenceDigest({ b: { d: 2, c: true }, a: 1 }),
  );
});

test("backup freshness uses the dump age, not only a recent restore timestamp", () => {
  const report = restoreReport();
  assert.deepEqual(
    restoreReportProblems(report, new Date("2026-08-12T13:00:00.000Z")),
    [],
  );

  report.rpoHours = 30;
  assert.ok(
    restoreReportProblems(
      report,
      new Date("2026-08-12T13:00:00.000Z"),
    ).includes("BACKUP_REPORT_STALE"),
  );
});

test("backup report rejects extra fields that could carry secrets or customer data", () => {
  const report = restoreReport();
  report.rawOutput = "unexpected content";
  assert.ok(
    restoreReportProblems(
      report,
      new Date("2026-08-12T13:00:00.000Z"),
    ).includes("BACKUP_REPORT_KEYS_INVALID"),
  );
});

function releaseProblems(report) {
  return releaseRehearsalProblems(report, releaseBindings(report));
}

function releaseBindings(report) {
  const candidateManifest = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/releases/rel-00-beta-candidate.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  report.promotion = {
    decision: candidateManifest.promotion.decision,
    promotionEligible: candidateManifest.promotion.promotionEligible,
    unresolvedBlockerCodes: [...candidateManifest.promotion.blockerCodes],
  };

  const candidateRailwayInventory = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/releases/rel-00-railway-inventory-2026-08-20.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const candidateRailwayInventorySource = jsonBytes(candidateRailwayInventory);
  const stagingRailwayInventory = completeRailwayInventory(report, {
    environment: "staging",
    environmentId: "90000000-0000-4000-8000-000000000003",
  });
  const stagingRailwayInventorySource = jsonBytes(stagingRailwayInventory);
  const sandboxProfile = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/releases/full-capability-sandbox.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const sandboxProfileSource = jsonBytes(sandboxProfile);

  const localEvidence = {
    schemaVersion: 2,
    releaseId: candidateManifest.releaseId,
    gate: "REL-00-candidate-verification",
    candidate: {
      sha: report.candidateSha,
      branch: candidateManifest.candidate.branch,
      migrationPolicyBaseSha: report.migrationPolicyBaseSha,
      schema: {
        migrationHead: report.migrationHead,
        migrationCount: candidateManifest.schemaActual.migrationCount,
        schemaFingerprint: report.evidence.schemaFingerprint,
        datamodelFingerprint: report.evidence.datamodelFingerprint,
      },
      railwayInventory: {
        state: candidateRailwayInventory.state,
        repositoryHead: candidateRailwayInventory.repositoryHead,
        sha256: candidateManifest.railwayInventoryBinding.sha256,
      },
    },
    validationScope: "LOCAL_CANDIDATE_VERIFICATION",
    promotion: {
      decision: candidateManifest.promotion.decision,
      promotionEligible: candidateManifest.promotion.promotionEligible,
      blockerCodes: candidateManifest.promotion.blockerCodes,
    },
    startedAt: "2026-08-12T10:00:00.000Z",
    finishedAt: "2026-08-12T11:00:00.000Z",
    result: "PASS",
    failedPhase: null,
    programTruthDigest: report.evidence.programTruthDigest,
    runtimePrerequisites: { ...report.runtimePrerequisites },
    runner: {
      node: "22.23.1",
      pnpm: "11.9.0",
      platform: "win32",
      arch: "x64",
    },
    worktreeAllowlist: ["restaurant-os/.claude/settings.local.json"],
    manifest: "docs/releases/rel-00-beta-candidate.json",
    phases: localPhaseEvidence(report.candidateSha),
    coverage: {
      included: ["full local release battery"],
      deferred: ["external staging execution"],
      excluded: ["SITE-01 by owner decision"],
    },
  };
  const bindings = {
    candidateManifest,
    candidateManifestSource: jsonBytes(candidateManifest),
    candidateRailwayInventory,
    candidateRailwayInventorySource,
    stagingRailwayInventory,
    stagingRailwayInventorySource,
    sandboxProfile,
    sandboxProfileSource,
    localEvidence,
    localEvidenceSource: jsonBytes(localEvidence),
  };
  report.evidence.localEvidenceSha256 = byteEvidenceDigest(
    bindings.localEvidenceSource,
  );
  report.evidence.candidateManifestSha256 = byteEvidenceDigest(
    bindings.candidateManifestSource,
  );
  report.evidence.fullCapabilitySandboxSha256 = byteEvidenceDigest(
    bindings.sandboxProfileSource,
  );
  report.evidence.candidateRailwayInventorySha256 = byteEvidenceDigest(
    bindings.candidateRailwayInventorySource,
  );
  report.evidence.stagingRailwayInventorySha256 = byteEvidenceDigest(
    bindings.stagingRailwayInventorySource,
  );
  return bindings;
}

function localPhaseEvidence(candidateSha) {
  return REL00_REQUIRED_PHASES.map((name, index) => {
    const startedAt = new Date(
      Date.parse("2026-08-12T10:00:00.000Z") + index * 60_000,
    ).toISOString();
    const finishedAt = new Date(Date.parse(startedAt) + 30_000).toISOString();
    return {
      name,
      candidateSha,
      startedAt,
      finishedAt,
      status: "PASS",
      exitCode: 0,
      tool: { name: "node", version: "22.23.1" },
      artifactSha256: `sha256:${String(index + 1).padStart(64, "0")}`,
      testSummary: {
        status: "NOT_APPLICABLE",
        passed: null,
        failed: null,
        skipped: null,
        total: null,
      },
      logRef: `artifacts/release/${candidateSha}/logs/${String(index + 1).padStart(2, "0")}-${name}.log`,
      failure: null,
    };
  });
}

function refreshLocalEvidenceSource(report, bindings) {
  bindings.localEvidenceSource = jsonBytes(bindings.localEvidence);
  report.evidence.localEvidenceSha256 = byteEvidenceDigest(
    bindings.localEvidenceSource,
  );
}

function materializePhaseArtifacts(report, bindings) {
  const releaseDirectory = join(
    PROJECT_ROOT,
    "artifacts",
    "release",
    report.candidateSha,
  );
  const releaseDirectoryExisted = existsSync(releaseDirectory);
  const createdFiles = [];
  for (const phase of bindings.localEvidence.phases) {
    const target = join(PROJECT_ROOT, ...phase.logRef.split("/"));
    let source;
    if (existsSync(target)) {
      source = readFileSync(target);
    } else {
      source = Buffer.from(`fixture log for ${phase.name}\n`, "utf8");
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
      createdFiles.push(target);
    }
    phase.artifactSha256 = byteEvidenceDigest(source);
  }
  refreshLocalEvidenceSource(report, bindings);

  return () => {
    if (!releaseDirectoryExisted) {
      rmSync(releaseDirectory, { recursive: true, force: true });
      return;
    }
    for (const target of createdFiles) rmSync(target, { force: true });
  };
}

function refreshStagingInventorySource(report, bindings) {
  bindings.stagingRailwayInventorySource = jsonBytes(
    bindings.stagingRailwayInventory,
  );
  report.evidence.stagingRailwayInventorySha256 = byteEvidenceDigest(
    bindings.stagingRailwayInventorySource,
  );
}

function fieldProblems(report) {
  const fixture = fieldFixture(report);
  return fieldRehearsalProblems(fixture.report, fixture.bindings);
}

function fieldFixture(report) {
  const releaseManifest = releaseReport();
  const releaseBindingsValue = releaseBindings(releaseManifest);
  const bindings = {
    releaseReport: releaseManifest,
    releaseReportSource: jsonBytes(releaseManifest),
    releaseBindings: releaseBindingsValue,
  };
  report.releaseManifestSha256 = byteEvidenceDigest(
    bindings.releaseReportSource,
  );
  return { report, bindings };
}

function refreshReleaseReportSource(report, bindings) {
  bindings.releaseReportSource = jsonBytes(bindings.releaseReport);
  report.releaseManifestSha256 = byteEvidenceDigest(
    bindings.releaseReportSource,
  );
}

function jsonBytes(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function flipLastNibble(digest) {
  return `${digest.slice(0, -1)}${digest.endsWith("0") ? "1" : "0"}`;
}

function releaseReport() {
  return {
    schemaVersion: 2,
    releaseId: "rel-00-beta-foundation",
    environment: "staging",
    candidateSha: SHA,
    migrationPolicyBaseSha: MIGRATION_BASE_SHA,
    migrationHead: MIGRATION_HEAD,
    featureFlags: { ...BETA_PROFILE },
    runtimePrerequisites: { PUBLIC_STORE_ENABLED: "true" },
    approvedBy: "release-approver",
    executedBy: "release-operator",
    startedAt: "2026-08-12T12:00:00.000Z",
    finishedAt: "2026-08-12T13:00:00.000Z",
    backup: {
      backupId: "BKP-20260812-001",
      manifestSha256: DIGEST,
      ciphertextSha256: `sha256:${"d".repeat(64)}`,
      verifiedAt: "2026-08-12T11:00:00.000Z",
      ageHours: 1,
      restoreDrillEvidenceRef: "EV-BKP-RESTORE-001",
    },
    evidence: {
      localEvidenceSha256: `sha256:${"e".repeat(64)}`,
      localEvidenceRef: "EV-REL00-VERIFY-001",
      candidateManifestSha256: `sha256:${"8".repeat(64)}`,
      fullCapabilitySandboxSha256: `sha256:${"6".repeat(64)}`,
      candidateRailwayInventorySha256: `sha256:${"7".repeat(64)}`,
      stagingRailwayInventorySha256: `sha256:${"5".repeat(64)}`,
      programTruthDigest: `sha256:${"f".repeat(64)}`,
      schemaFingerprint: FINGERPRINT,
      datamodelFingerprint: DATAMODEL_FINGERPRINT,
    },
    services: serviceEvidence(),
    smoke: Object.fromEntries(
      RELEASE_SMOKE_SURFACES.map((surface, index) => [
        surface,
        {
          result: "PASS",
          observedAt: `2026-08-12T12:${String(index + 10).padStart(2, "0")}:00.000Z`,
          evidenceRef: `EV-SMOKE-${surface.toUpperCase()}`,
        },
      ]),
    ),
    rollback: {
      services: rollbackEvidence(),
      nMinusOneSchemaCompatible: true,
      startedAt: "2026-08-12T12:40:00.000Z",
      finishedAt: "2026-08-12T12:45:00.000Z",
      rtoMs: 300_000,
      publishedShaVerified: true,
      smokeVerified: true,
      result: "PASS",
    },
    rehearsalResult: "PASS",
    promotion: {
      decision: "NO_GO",
      promotionEligible: false,
      unresolvedBlockerCodes: [],
    },
  };
}

function serviceEvidence() {
  return Object.fromEntries(
    RELEASE_SERVICES.map((service, index) => {
      const disposition = RELEASE_SERVICE_DISPOSITIONS[service];
      const beforeDeploymentId = uuidFor(1, index);
      return [
        service,
        {
          disposition,
          beforeDeploymentId,
          afterDeploymentId:
            disposition === "DEPLOYED" ? uuidFor(2, index) : beforeDeploymentId,
          publishedSha: disposition === "DEPLOYED" ? SHA : null,
          expectedConfigFingerprint: serviceFingerprint(service, index),
          configFingerprint: serviceFingerprint(service, index),
          health: "PASS",
          evidenceRef: `EV-SERVICE-${String(index + 1).padStart(2, "0")}`,
        },
      ];
    }),
  );
}

function rollbackEvidence() {
  const services = serviceEvidence();
  return Object.fromEntries(
    RELEASE_SERVICES.map((service) => {
      const deployed = RELEASE_SERVICE_DISPOSITIONS[service] === "DEPLOYED";
      return [
        service,
        {
          disposition: deployed ? "ROLLED_BACK" : "RETAINED",
          deploymentId: deployed ? services[service].beforeDeploymentId : null,
          gitSha: deployed ? TARGET_SHA : null,
          targetRef: deployed ? "currentDeployment" : null,
        },
      ];
    }),
  );
}

function completeRailwayInventory(
  report,
  {
    environment = "staging",
    environmentId = "90000000-0000-4000-8000-000000000003",
  } = {},
) {
  const fallbackServices = serviceEvidence();
  return {
    schemaVersion: 1,
    source: "railway-authenticated-cli-read-only",
    capturedAt: "2026-08-12T11:30:00.000Z",
    repositoryHead: report.candidateSha,
    state: "AUTHENTICATED_COMPLETE",
    project: {
      name: "zoological-energy",
      id: "90000000-0000-4000-8000-000000000001",
    },
    environment: {
      name: environment,
      id: environmentId,
    },
    services: Object.fromEntries(
      RELEASE_SERVICES.map((service, index) => {
        if (service === "redpanda") {
          return [
            service,
            {
              railwayServiceName: "restaurant-os-kafka",
              railwayServiceId: uuidFor(3, index),
              observationState: "NO_GIT_DEPLOYMENT",
              currentDeployment: null,
              previousSuccessfulDeployment: null,
            },
          ];
        }
        return [
          service,
          {
            railwayServiceName: service,
            railwayServiceId: uuidFor(3, index),
            observationState: "DEPLOYMENT_SUCCESS",
            currentDeployment: {
              deploymentId:
                report.services[service]?.beforeDeploymentId ??
                fallbackServices[service].beforeDeploymentId,
              gitSha: TARGET_SHA,
            },
            previousSuccessfulDeployment: {
              deploymentId: uuidFor(4, index),
              gitSha: "c".repeat(40),
            },
          },
        ];
      }),
    ),
  };
}

function uuidFor(prefix, index) {
  return `${prefix}0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
}

function serviceFingerprint(service, index) {
  if (
    [
      "db-backup",
      "db-backup-watchdog",
      "redpanda",
      "synthetic-monitor",
    ].includes(service)
  ) {
    return null;
  }
  const fingerprint = String(index + 1).padStart(16, "0");
  return ["menu", "web"].includes(service)
    ? `sha256:${fingerprint}`
    : fingerprint;
}

function fieldReport() {
  return {
    schemaVersion: 1,
    environment: "staging",
    releaseSha: SHA,
    releaseManifestSha256: DIGEST,
    startedAt: "2026-08-12T14:00:00.000Z",
    completedAt: "2026-08-12T16:00:00.000Z",
    operator: "pilot-operator",
    flows: FIELD_FLOWS.map((id, index) => ({
      id,
      result: "PASS",
      observedAt: `2026-08-12T15:${String(index).padStart(2, "0")}:00.000Z`,
      evidenceRef: `EV-FIELD-${String(index + 1).padStart(2, "0")}`,
    })),
    criteria: {
      crossTenantLeaks: 0,
      duplicateEffects: 0,
      totalDivergences: 0,
      unknownFinancialStates: 0,
      falseNormalEmptyStates: 0,
      openUnconditionalP0: 0,
      alertsReceived: true,
      rollbackExecutable: true,
      restoreVerified: true,
      backupAgeHours: 3,
    },
    training: {
      operatorRole: "restaurant-shift-lead",
      completedAt: "2026-08-12T15:30:00.000Z",
      comprehensionChecked: true,
      emergencyChannelTested: true,
      evidenceRef: "EV-TRAINING-001",
    },
    moderatedStudy: {
      participantCount: 10,
      cohorts: {
        age60Plus: 2,
        lowDigitalFamiliarity: 2,
        lowVision: 1,
        assistiveTechnologyOrKeyboard: 1,
        motorLimitation: 1,
        basicAndroidMobileNetwork: 1,
      },
      startedAt: "2026-08-12T14:15:00.000Z",
      completedAt: "2026-08-12T15:45:00.000Z",
      taskCompletionRate: 0.9,
      totalUnderstandingRate: 1,
      operatorFailureVsEmptyRate: 1,
      financialOrPrivacyErrors: 0,
      accessibilityImpossibleTasks: 0,
      evidenceRef: "EV-STUDY-AGGREGATE-001",
      abandonmentEvidenceRef: "EV-STUDY-ABANDONMENT-001",
    },
    decision: "GO",
  };
}

function restoreReport() {
  return {
    schemaVersion: 1,
    status: "VERIFIED",
    drillId: "123e4567-e89b-42d3-a456-426614174001",
    backupId: "123e4567-e89b-42d3-a456-426614174000",
    environment: "production",
    manifestKey: "mawall-production/manifests/latest.json",
    objectKey: "mawall-production/daily/2026-08/backup.age",
    gitSha: SHA,
    migration: "20260812045000_pub01_public_order_idempotency",
    postgresServerVersion: "16.14",
    pgDumpVersion: "16.14",
    recipientFingerprint: "age1-recipient-fingerprint",
    plaintextBytes: 4096,
    encryptedBytes: 4352,
    plaintextSha256: "e".repeat(64),
    encryptedSha256: "d".repeat(64),
    startedAt: "2026-08-12T12:00:00.000Z",
    dataRestoredAt: "2026-08-12T12:05:00.000Z",
    verifiedAt: "2026-08-12T12:10:00.000Z",
    finishedAt: "2026-08-12T12:10:00.000Z",
    rpoHours: 1,
    dataRestoreSeconds: 300,
    rtoSeconds: 600,
    totalDrillSeconds: 600,
    restoreListEntries: 42,
    sentinels: { counts: { Tenant: 1 } },
    migrationsMatch: true,
    sentinelsMatch: true,
    financialCatalogSha256: "f".repeat(64),
    financialFingerprintSha256: "a".repeat(64),
    financialMetricsCompared: 352,
    financialFingerprintMatch: true,
  };
}
