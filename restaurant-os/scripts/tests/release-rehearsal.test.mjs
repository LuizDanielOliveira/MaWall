import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { BETA_PROFILE, RELEASE_SERVICES } from "../lib/release-candidate.mjs";
import {
  FIELD_FLOWS,
  REL00_REQUIRED_PHASES,
  RELEASE_BASE_SHA,
  RELEASE_SERVICE_DISPOSITIONS,
  RELEASE_SMOKE_SURFACES,
  byteEvidenceDigest,
  canonicalEvidenceDigest,
  fieldRehearsalProblems,
  releaseRehearsalProblems,
  restoreReportProblems,
} from "../lib/release-rehearsal.mjs";

const SHA = "a".repeat(40);
const TARGET_SHA = "b".repeat(40);
const DIGEST = `sha256:${"c".repeat(64)}`;
const FINGERPRINT = "sha256:0123456789abcdef";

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
  report.rollback.targetSha = SHA;

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_DEPLOYMENT_NOT_ADVANCED:worker"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_SHA_NOT_N_MINUS_ONE"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_DISPOSITION_MISMATCH:worker"));
  assert.ok(
    problems.includes("RELEASE_ROLLBACK_DISPOSITION_MISMATCH:redpanda"),
  );
  assert.ok(problems.includes("RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:redpanda"));
});

test("anchors rollback to the versioned candidate base SHA", () => {
  const randomTarget = releaseReport();
  randomTarget.rollback.targetSha = TARGET_SHA;
  assert.ok(
    releaseProblems(randomTarget).includes("RELEASE_ROLLBACK_SHA_MISMATCH"),
  );

  const forgedBase = releaseReport();
  forgedBase.baseSha = TARGET_SHA;
  forgedBase.rollback.targetSha = TARGET_SHA;
  assert.ok(releaseProblems(forgedBase).includes("RELEASE_BASE_SHA_MISMATCH"));

  const candidateTarget = releaseReport();
  candidateTarget.rollback.targetSha = candidateTarget.candidateSha;
  const candidateProblems = releaseProblems(candidateTarget);
  assert.ok(candidateProblems.includes("RELEASE_ROLLBACK_SHA_MISMATCH"));
  assert.ok(candidateProblems.includes("RELEASE_ROLLBACK_SHA_NOT_N_MINUS_ONE"));
});

test("REL-01 template pins the reviewed base and rollback target", () => {
  const template = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/releases/rel-01-rehearsal.template.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(template.baseSha, RELEASE_BASE_SHA);
  assert.equal(template.rollback.targetSha, RELEASE_BASE_SHA);
  assert.deepEqual(template.runtimePrerequisites, {
    PUBLIC_STORE_ENABLED: "true",
  });
  assert.equal(template.evidence.candidateManifestSha256, null);
  for (const service of RELEASE_SERVICES) {
    assert.equal(
      Object.hasOwn(template.services[service], "expectedConfigFingerprint"),
      true,
      service,
    );
  }
  assert.equal(template.decision, "NO_GO");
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
  invalidReleaseFixture.bindings.releaseReport.decision = "NO_GO";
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

test("REL and FIELD CLIs open and revalidate every file in the chain", () => {
  const directory = mkdtempSync(join(tmpdir(), "mawall-rel-field-"));
  try {
    const releaseManifest = releaseReport();
    const releaseBinding = releaseBindings(releaseManifest);
    const releaseSource = jsonBytes(releaseManifest);
    const fieldEvidence = fieldReport();
    fieldEvidence.releaseManifestSha256 = byteEvidenceDigest(releaseSource);

    const releasePath = join(directory, "release.json");
    const localPath = join(directory, "rel00.json");
    const candidatePath = join(directory, "candidate.json");
    const fieldPath = join(directory, "field.json");
    writeFileSync(releasePath, releaseSource);
    writeFileSync(localPath, releaseBinding.localEvidenceSource);
    writeFileSync(candidatePath, releaseBinding.candidateManifestSource);
    writeFileSync(fieldPath, jsonBytes(fieldEvidence));

    const releaseResult = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../release-manifest.mjs", import.meta.url)),
        "verify",
        releasePath,
        localPath,
        candidatePath,
      ],
      { encoding: "utf8" },
    );
    assert.equal(releaseResult.status, 0, releaseResult.stderr);
    assert.equal(JSON.parse(releaseResult.stdout).status, "PASS");

    const fieldResult = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../field-rehearsal.mjs", import.meta.url)),
        "verify",
        fieldPath,
        releasePath,
        localPath,
        candidatePath,
      ],
      { encoding: "utf8" },
    );
    assert.equal(fieldResult.status, 0, fieldResult.stderr);
    assert.equal(JSON.parse(fieldResult.stdout).status, "PASS");
  } finally {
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
  candidateManifest.candidate.baseSha = report.baseSha;
  candidateManifest.schema.migrationHead = report.migrationHead;
  candidateManifest.schema.schemaFingerprint =
    report.evidence.schemaFingerprint;
  candidateManifest.betaProfile = { ...report.featureFlags };

  const localEvidence = {
    schemaVersion: 1,
    releaseId: candidateManifest.releaseId,
    gate: "REL-00-candidate-verification",
    candidate: {
      sha: report.candidateSha,
      branch: candidateManifest.candidate.branch,
      baseSha: report.baseSha,
      schema: {
        migrationHead: report.migrationHead,
        migrationCount: candidateManifest.schema.migrationCount,
        schemaFingerprint: report.evidence.schemaFingerprint,
        datamodelFingerprint: report.evidence.datamodelFingerprint,
      },
    },
    startedAt: "2026-08-12T10:00:00.000Z",
    finishedAt: "2026-08-12T11:00:00.000Z",
    result: "PASS",
    failedPhase: null,
    programTruthDigest: report.evidence.programTruthDigest,
    runtimePrerequisites: { ...report.runtimePrerequisites },
    runner: {
      node: "22.23.1",
      pnpm: "9.15.9",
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
    localEvidence,
    localEvidenceSource: jsonBytes(localEvidence),
  };
  report.evidence.localEvidenceSha256 = byteEvidenceDigest(
    bindings.localEvidenceSource,
  );
  report.evidence.candidateManifestSha256 = byteEvidenceDigest(
    bindings.candidateManifestSource,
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
    schemaVersion: 1,
    releaseId: "rel-00-beta-foundation",
    environment: "staging",
    candidateSha: SHA,
    baseSha: RELEASE_BASE_SHA,
    migrationHead: "20260812045000_pub01_public_order_idempotency",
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
      programTruthDigest: `sha256:${"f".repeat(64)}`,
      schemaFingerprint: FINGERPRINT,
      datamodelFingerprint: `sha256:${"9".repeat(64)}`,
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
      targetSha: RELEASE_BASE_SHA,
      services: rollbackEvidence(),
      nMinusOneSchemaCompatible: true,
      startedAt: "2026-08-12T12:40:00.000Z",
      finishedAt: "2026-08-12T12:45:00.000Z",
      rtoMs: 300_000,
      publishedShaVerified: true,
      smokeVerified: true,
      result: "PASS",
    },
    decision: "GO",
  };
}

function serviceEvidence() {
  return Object.fromEntries(
    RELEASE_SERVICES.map((service, index) => {
      const disposition = RELEASE_SERVICE_DISPOSITIONS[service];
      const beforeDeploymentId = `before-${service}-${index}`;
      return [
        service,
        {
          disposition,
          beforeDeploymentId,
          afterDeploymentId:
            disposition === "DEPLOYED"
              ? `after-${service}-${index}`
              : beforeDeploymentId,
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
          deploymentId: deployed
            ? services[service].beforeDeploymentId
            : services[service].afterDeploymentId,
        },
      ];
    }),
  );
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
