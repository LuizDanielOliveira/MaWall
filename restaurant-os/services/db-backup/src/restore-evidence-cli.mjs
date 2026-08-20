#!/usr/bin/env node

import {
  assessRestoreEvidenceFile,
  readRestoreEvidenceBinding,
  RestoreEvidenceError,
} from "./restore-evidence.mjs";

process.umask(0o077);

try {
  const options = parseArguments(process.argv.slice(2));
  const binding = await readRestoreEvidenceBinding(options.bindingPath);
  const assessment = await assessRestoreEvidenceFile({
    reportPath: options.reportPath,
    binding,
    receiptPath: options.receiptPath,
  });
  process.stdout.write(`${JSON.stringify(assessment)}\n`);
  if (
    assessment.status !== "STRUCTURE_VALID" ||
    assessment.externalEvidenceAttestation !== "ATTESTATION_VERIFIED"
  ) {
    process.exitCode = 2;
  }
} catch (error) {
  process.stderr.write(
    `${JSON.stringify({
      status: "STRUCTURE_INVALID",
      externalEvidenceAttestation: "ATTESTATION_UNVERIFIED",
      releaseDecision: "NO_GO",
      code:
        error instanceof RestoreEvidenceError
          ? error.code
          : "RESTORE_EVIDENCE_ARGUMENT_INVALID",
    })}\n`,
  );
  process.exitCode = 1;
}

function parseArguments(args) {
  const allowed = new Set(["--report", "--binding", "--receipt"]);
  const values = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (
      !allowed.has(name) ||
      typeof value !== "string" ||
      value.length === 0 ||
      value.startsWith("--") ||
      values.has(name)
    ) {
      throw new RestoreEvidenceError("RESTORE_EVIDENCE_ARGUMENT_INVALID");
    }
    values.set(name, value);
  }
  if (!values.has("--report") || !values.has("--binding")) {
    throw new RestoreEvidenceError("RESTORE_EVIDENCE_ARGUMENT_INVALID");
  }
  return Object.freeze({
    reportPath: values.get("--report"),
    bindingPath: values.get("--binding"),
    receiptPath: values.get("--receipt") ?? null,
  });
}
