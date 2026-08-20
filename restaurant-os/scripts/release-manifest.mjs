#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  candidateTreeSourceProblems,
  canonicalEvidenceDigest,
  localPhaseArtifactProblems,
  releaseRehearsalProblems,
  stagingRollbackAncestryProblems,
} from "./lib/release-rehearsal.mjs";
import {
  createGitRunner,
  parseStrictJsonBytes,
} from "./lib/release-runner.mjs";
import {
  assessRestoreEvidenceArtifacts,
  RestoreEvidenceError,
} from "../services/db-backup/src/restore-evidence.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");

const mode = process.argv[2] ?? "plan";
if (mode === "plan") {
  process.stdout.write(
    `${JSON.stringify({
      status: "EXTERNAL_EXECUTION_REQUIRED",
      template: "docs/releases/rel-01-rehearsal.template.json",
      runbook: "docs/runbooks/rel-01-field-01.md",
      site: "EXCLUDED_BY_USER_SCOPE",
    })}\n`,
  );
} else if (mode === "verify") {
  const reportPath = process.argv[3];
  const localEvidencePath = process.argv[4];
  const candidateManifestPath = process.argv[5];
  const candidateRailwayInventoryPath = process.argv[6];
  const stagingRailwayInventoryPath = process.argv[7];
  const sandboxProfilePath = process.argv[8];
  const restoreReportPath = process.argv[9];
  const restoreBindingPath = process.argv[10];
  if (!reportPath) fail("RELEASE_MANIFEST_PATH_REQUIRED");
  if (!localEvidencePath) fail("REL00_EVIDENCE_PATH_REQUIRED");
  if (!candidateManifestPath) fail("CANDIDATE_MANIFEST_PATH_REQUIRED");
  if (!candidateRailwayInventoryPath) {
    fail("CANDIDATE_RAILWAY_INVENTORY_PATH_REQUIRED");
  }
  if (!stagingRailwayInventoryPath) {
    fail("STAGING_RAILWAY_INVENTORY_PATH_REQUIRED");
  }
  if (!sandboxProfilePath) fail("FULL_SANDBOX_PATH_REQUIRED");
  if (!restoreReportPath) fail("RESTORE_REPORT_PATH_REQUIRED");
  if (!restoreBindingPath) fail("RESTORE_BINDING_PATH_REQUIRED");
  if (process.argv.length > 11) fail("RELEASE_ARGUMENT_COUNT_INVALID");
  const reportSource = await readRequired(reportPath, "releaseManifest");
  const localEvidenceSource = await readRequired(
    localEvidencePath,
    "rel00Evidence",
  );
  const candidateManifestSource = await readRequired(
    candidateManifestPath,
    "candidateManifest",
  );
  const candidateRailwayInventorySource = await readRequired(
    candidateRailwayInventoryPath,
    "candidateRailwayInventory",
  );
  const stagingRailwayInventorySource = await readRequired(
    stagingRailwayInventoryPath,
    "stagingRailwayInventory",
  );
  const sandboxProfileSource = await readRequired(
    sandboxProfilePath,
    "fullCapabilitySandbox",
  );
  const report = requireSchema(
    parse(reportSource, "releaseManifest"),
    2,
    "releaseManifest",
  );
  const restoreEvidence = await readRestoreEvidence(
    restoreReportPath,
    restoreBindingPath,
    report.startedAt,
  );
  const bindings = {
    localEvidence: parse(localEvidenceSource, "rel00Evidence"),
    localEvidenceSource,
    candidateManifest: parse(candidateManifestSource, "candidateManifest"),
    candidateManifestSource,
    candidateRailwayInventory: parse(
      candidateRailwayInventorySource,
      "candidateRailwayInventory",
    ),
    candidateRailwayInventorySource,
    stagingRailwayInventory: parse(
      stagingRailwayInventorySource,
      "stagingRailwayInventory",
    ),
    stagingRailwayInventorySource,
    sandboxProfile: parse(sandboxProfileSource, "fullCapabilitySandbox"),
    sandboxProfileSource,
    restoreEvidence,
  };
  const problems = releaseRehearsalProblems(report, bindings);
  problems.push(
    ...(await localPhaseArtifactProblems(bindings.localEvidence, {
      readArtifact: async (ref) => readFile(resolve(projectRoot, ref)),
    })),
  );
  const git = createGitRunner({ cwd: repositoryRoot });
  problems.push(
    ...(await candidateTreeSourceProblems(report, bindings, {
      readBlob: async (sha, path) => git.bytes(["show", `${sha}:${path}`]),
    })),
  );
  problems.push(
    ...(await stagingRollbackAncestryProblems(report, bindings, {
      commitExists: async (sha) =>
        (await git.exitCode(["cat-file", "-e", `${sha}^{commit}`])) === 0,
      isAncestor: async (ancestor, descendant) =>
        (await git.exitCode([
          "merge-base",
          "--is-ancestor",
          ancestor,
          descendant,
        ])) === 0,
    })),
  );
  if (problems.length > 0) {
    process.stderr.write(`${JSON.stringify({ status: "NO_GO", problems })}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `${JSON.stringify({
        status: "REHEARSAL_STRUCTURE_VALID",
        externalEvidenceAttestation: "UNVERIFIED_OPAQUE_REFERENCES",
        releaseId: report.releaseId,
        candidateSha: report.candidateSha,
        promotionDecision: report.promotion.decision,
        promotionEligible: report.promotion.promotionEligible,
        unresolvedBlockerCodes: report.promotion.unresolvedBlockerCodes,
        localEvidenceSha256: report.evidence.localEvidenceSha256,
        candidateManifestSha256: report.evidence.candidateManifestSha256,
        fullCapabilitySandboxSha256:
          report.evidence.fullCapabilitySandboxSha256,
        candidateRailwayInventorySha256:
          report.evidence.candidateRailwayInventorySha256,
        stagingRailwayInventorySha256:
          report.evidence.stagingRailwayInventorySha256,
        restoreEvidenceStatus: restoreEvidence.assessment.status,
        restoreEvidenceAttestation:
          restoreEvidence.assessment.externalEvidenceAttestation,
        restoreReportSha256: report.backup.restoreReportSha256,
        restoreBindingSha256: report.backup.restoreBindingSha256,
        digest: canonicalEvidenceDigest(report),
      })}\n`,
    );
  }
} else {
  fail("RELEASE_MANIFEST_MODE_INVALID");
}

async function readRequired(path, input) {
  try {
    return await readFile(path);
  } catch {
    fail("RELEASE_INPUT_READ_FAILED", { input });
  }
}

function parse(source, input) {
  try {
    return parseStrictJsonBytes(source, input);
  } catch {
    fail("RELEASE_INPUT_JSON_INVALID", { input });
  }
}

function requireSchema(value, schemaVersion, input) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.schemaVersion !== schemaVersion
  ) {
    fail("RELEASE_INPUT_SCHEMA_INVALID", { input });
  }
  return value;
}

async function readRestoreEvidence(reportPath, bindingPath, assessedAt) {
  try {
    return await assessRestoreEvidenceArtifacts({
      reportPath,
      bindingPath,
      now: new Date(assessedAt),
    });
  } catch (error) {
    fail("RELEASE_RESTORE_EVIDENCE_READ_FAILED", {
      input:
        error instanceof RestoreEvidenceError &&
        error.code.startsWith("RESTORE_BINDING")
          ? "restoreBinding"
          : "restoreReport",
      reason:
        error instanceof RestoreEvidenceError
          ? error.code
          : "RESTORE_EVIDENCE_READ_FAILED",
    });
  }
}

function fail(code, details = {}) {
  process.stderr.write(
    `${JSON.stringify({ status: "NO_GO", code, ...details })}\n`,
  );
  process.exit(1);
}
