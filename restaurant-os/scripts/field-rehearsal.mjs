#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  candidateTreeSourceProblems,
  canonicalEvidenceDigest,
  fieldRehearsalProblems,
  localPhaseArtifactProblems,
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
      template: "docs/field/field-01-rehearsal.template.json",
      runbook: "docs/runbooks/rel-01-field-01.md",
      requires: ["named-people", "staging", "devices", "alert-receiver"],
    })}\n`,
  );
} else if (mode === "verify") {
  const fieldPath = process.argv[3];
  const releaseManifestPath = process.argv[4];
  const localEvidencePath = process.argv[5];
  const candidateManifestPath = process.argv[6];
  const candidateRailwayInventoryPath = process.argv[7];
  const stagingRailwayInventoryPath = process.argv[8];
  const sandboxProfilePath = process.argv[9];
  const restoreReportPath = process.argv[10];
  const restoreBindingPath = process.argv[11];
  if (!fieldPath) fail("FIELD_EVIDENCE_PATH_REQUIRED");
  if (!releaseManifestPath) fail("RELEASE_MANIFEST_PATH_REQUIRED");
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
  if (process.argv.length > 12) fail("FIELD_ARGUMENT_COUNT_INVALID");
  const fieldSource = await readRequired(fieldPath, "fieldEvidence");
  const releaseReportSource = await readRequired(
    releaseManifestPath,
    "releaseManifest",
  );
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
    parse(fieldSource, "fieldEvidence"),
    1,
    "fieldEvidence",
  );
  const releaseReport = requireSchema(
    parse(releaseReportSource, "releaseManifest"),
    2,
    "releaseManifest",
  );
  const restoreEvidence = await readRestoreEvidence(
    restoreReportPath,
    restoreBindingPath,
    report.startedAt,
  );
  const releaseBindings = {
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
  const problems = fieldRehearsalProblems(report, {
    releaseReport,
    releaseReportSource,
    releaseBindings,
  });
  const phaseArtifactProblems = await localPhaseArtifactProblems(
    releaseBindings.localEvidence,
    {
      readArtifact: async (ref) => readFile(resolve(projectRoot, ref)),
    },
  );
  if (phaseArtifactProblems.length > 0) {
    problems.push("FIELD_RELEASE_LOCAL_PHASE_ARTIFACTS_NOT_VALIDATED");
    problems.push(...phaseArtifactProblems);
  }
  const git = createGitRunner({ cwd: repositoryRoot });
  const treeProblems = await candidateTreeSourceProblems(
    releaseReport,
    releaseBindings,
    {
      readBlob: async (sha, path) => git.bytes(["show", `${sha}:${path}`]),
    },
  );
  if (treeProblems.length > 0) {
    problems.push("FIELD_RELEASE_CANDIDATE_TREE_NOT_VALIDATED");
    problems.push(...treeProblems);
  }
  const ancestryProblems = await stagingRollbackAncestryProblems(
    releaseReport,
    releaseBindings,
    {
      commitExists: async (sha) =>
        (await git.exitCode(["cat-file", "-e", `${sha}^{commit}`])) === 0,
      isAncestor: async (ancestor, descendant) =>
        (await git.exitCode([
          "merge-base",
          "--is-ancestor",
          ancestor,
          descendant,
        ])) === 0,
    },
  );
  if (ancestryProblems.length > 0) {
    problems.push("FIELD_RELEASE_ROLLBACK_ANCESTRY_NOT_VALIDATED");
    problems.push(...ancestryProblems);
  }
  if (problems.length > 0) {
    process.stderr.write(`${JSON.stringify({ status: "NO_GO", problems })}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `${JSON.stringify({
        status: "FIELD_STRUCTURE_VALID",
        externalEvidenceAttestation: "UNVERIFIED_OPAQUE_REFERENCES",
        releaseSha: report.releaseSha,
        flows: report.flows.length,
        promotionDecision: releaseReport.promotion.decision,
        promotionEligible: releaseReport.promotion.promotionEligible,
        unresolvedBlockerCodes: releaseReport.promotion.unresolvedBlockerCodes,
        releaseManifestSha256: report.releaseManifestSha256,
        restoreEvidenceStatus: restoreEvidence.assessment.status,
        restoreEvidenceAttestation:
          restoreEvidence.assessment.externalEvidenceAttestation,
        restoreReportSha256: releaseReport.backup.restoreReportSha256,
        restoreBindingSha256: releaseReport.backup.restoreBindingSha256,
        digest: canonicalEvidenceDigest(report),
      })}\n`,
    );
  }
} else {
  fail("FIELD_EVIDENCE_MODE_INVALID");
}

async function readRequired(path, input) {
  try {
    return await readFile(path);
  } catch {
    fail("FIELD_INPUT_READ_FAILED", { input });
  }
}

function parse(source, input) {
  try {
    return parseStrictJsonBytes(source, input);
  } catch {
    fail("FIELD_INPUT_JSON_INVALID", { input });
  }
}

function requireSchema(value, schemaVersion, input) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.schemaVersion !== schemaVersion
  ) {
    fail("FIELD_INPUT_SCHEMA_INVALID", { input });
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
    fail("FIELD_RESTORE_EVIDENCE_READ_FAILED", {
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
