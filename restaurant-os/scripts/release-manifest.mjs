#!/usr/bin/env node

import { readFile } from "node:fs/promises";

import {
  canonicalEvidenceDigest,
  releaseRehearsalProblems,
} from "./lib/release-rehearsal.mjs";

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
  if (!reportPath) fail("RELEASE_MANIFEST_PATH_REQUIRED");
  if (!localEvidencePath) fail("REL00_EVIDENCE_PATH_REQUIRED");
  if (!candidateManifestPath) fail("CANDIDATE_MANIFEST_PATH_REQUIRED");
  const reportSource = await readRequired(reportPath, "releaseManifest");
  const localEvidenceSource = await readRequired(
    localEvidencePath,
    "rel00Evidence",
  );
  const candidateManifestSource = await readRequired(
    candidateManifestPath,
    "candidateManifest",
  );
  const report = parse(reportSource, "releaseManifest");
  const problems = releaseRehearsalProblems(report, {
    localEvidence: parse(localEvidenceSource, "rel00Evidence"),
    localEvidenceSource,
    candidateManifest: parse(candidateManifestSource, "candidateManifest"),
    candidateManifestSource,
  });
  if (problems.length > 0) {
    process.stderr.write(`${JSON.stringify({ status: "NO_GO", problems })}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `${JSON.stringify({
        status: "PASS",
        releaseId: report.releaseId,
        candidateSha: report.candidateSha,
        localEvidenceSha256: report.evidence.localEvidenceSha256,
        candidateManifestSha256: report.evidence.candidateManifestSha256,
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
    return JSON.parse(
      Buffer.isBuffer(source) ? source.toString("utf8") : source,
    );
  } catch {
    fail("RELEASE_INPUT_JSON_INVALID", { input });
  }
}

function fail(code, details = {}) {
  process.stderr.write(
    `${JSON.stringify({ status: "NO_GO", code, ...details })}\n`,
  );
  process.exit(1);
}
