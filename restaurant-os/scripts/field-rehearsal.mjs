#!/usr/bin/env node

import { readFile } from "node:fs/promises";

import {
  canonicalEvidenceDigest,
  fieldRehearsalProblems,
} from "./lib/release-rehearsal.mjs";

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
  if (!fieldPath) fail("FIELD_EVIDENCE_PATH_REQUIRED");
  if (!releaseManifestPath) fail("RELEASE_MANIFEST_PATH_REQUIRED");
  if (!localEvidencePath) fail("REL00_EVIDENCE_PATH_REQUIRED");
  if (!candidateManifestPath) fail("CANDIDATE_MANIFEST_PATH_REQUIRED");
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
  const report = parse(fieldSource, "fieldEvidence");
  const releaseReport = parse(releaseReportSource, "releaseManifest");
  const problems = fieldRehearsalProblems(report, {
    releaseReport,
    releaseReportSource,
    releaseBindings: {
      localEvidence: parse(localEvidenceSource, "rel00Evidence"),
      localEvidenceSource,
      candidateManifest: parse(candidateManifestSource, "candidateManifest"),
      candidateManifestSource,
    },
  });
  if (problems.length > 0) {
    process.stderr.write(`${JSON.stringify({ status: "NO_GO", problems })}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `${JSON.stringify({
        status: "PASS",
        releaseSha: report.releaseSha,
        flows: report.flows.length,
        releaseManifestSha256: report.releaseManifestSha256,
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
    return JSON.parse(
      Buffer.isBuffer(source) ? source.toString("utf8") : source,
    );
  } catch {
    fail("FIELD_INPUT_JSON_INVALID", { input });
  }
}

function fail(code, details = {}) {
  process.stderr.write(
    `${JSON.stringify({ status: "NO_GO", code, ...details })}\n`,
  );
  process.exit(1);
}
