import { createHash } from "node:crypto";
import { lstat, open } from "node:fs/promises";
import { join, parse, resolve, sep } from "node:path";

import { SENTINEL_KEYS } from "./manifest.mjs";

const MAX_REPORT_BYTES = 256 * 1024;
const MAX_BINDING_BYTES = 64 * 1024;
const MAX_RECEIPT_BYTES = 256 * 1024;
const READ_CHUNK_BYTES = 64 * 1024;
const RESTORE_REPORT_SCHEMA_VERSION = 2;
const RESTORE_BINDING_SCHEMA_VERSION = 2;
const VERIFIED_RECEIPT_SCHEMA_VERSION = 2;

const FULL_SHA = /^[a-f0-9]{40}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const SAFE_KEY = /^[A-Za-z0-9._/-]+$/u;
const SAFE_MIGRATION = /^\d{14}_[a-z0-9_]{1,160}$/u;
const POSTGRES_SERVER_VERSION =
  /^(?:PostgreSQL )?\d{1,3}(?:\.\d{1,3}){1,2}(?: \([A-Za-z0-9][A-Za-z0-9 ._+~:/-]{0,150}\))?$/u;
const PG_DUMP_VERSION =
  /^pg_dump \(PostgreSQL\) \d{1,3}(?:\.\d{1,3}){1,2}(?: \([A-Za-z0-9][A-Za-z0-9 ._+~:/-]{0,120}\))?$/u;
const RECEIPT_ID = /^[a-z0-9][a-z0-9._:-]{2,127}$/u;
const RECEIPT_ISSUER = /^[a-z0-9][a-z0-9.-]{2,127}$/u;
const RECIPIENT_FINGERPRINT = /^sha256:[a-f0-9]{24}$/u;
const STORAGE_AUTHORITY = /^sha256:[a-f0-9]{64}$/u;
const CANONICAL_OBJECT_KEY =
  /^mawall-(production|staging)\/(daily|weekly|monthly)\/(\d{4})\/(0[1-9]|1[0-2])\/(\d{4})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3])([0-5]\d)([0-5]\d)Z_([a-f0-9]{40})_([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.dump\.age$/u;
const BRAZIL_PHONE =
  /(?<![A-Za-z0-9])\+?55[ ()-]*\d{2}[ ()-]*\d{4,5}[ -]*\d{4}(?![A-Za-z0-9])/u;
const PHONE_EXEMPT_REPORT_KEYS = new Set([
  "drillId",
  "backupId",
  "manifestKey",
  "manifestSha256",
  "storageAuthority",
  "objectKey",
  "backupStartedAt",
  "backupFinishedAt",
  "gitSha",
  "migration",
  "recipientFingerprint",
  "plaintextSha256",
  "encryptedSha256",
  "startedAt",
  "dataRestoreStartedAt",
  "dataRestoredAt",
  "verifiedAt",
  "finishedAt",
  "financialCatalogSha256",
  "financialFingerprintSha256",
]);

const REPORT_KEYS = Object.freeze([
  "schemaVersion",
  "status",
  "drillId",
  "backupId",
  "environment",
  "manifestKey",
  "manifestSha256",
  "storageAuthority",
  "objectKey",
  "backupStartedAt",
  "backupFinishedAt",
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
  "dataRestoreStartedAt",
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
]);

const BINDING_KEYS = Object.freeze([
  "schemaVersion",
  "reportSha256",
  "candidateSha",
  "environment",
  "drillId",
  "backupId",
  "migration",
  "manifestKey",
  "manifestSha256",
  "storageAuthority",
  "objectKey",
  "backupStartedAt",
  "backupFinishedAt",
  "dataRestoreStartedAt",
  "recipientFingerprint",
  "plaintextBytes",
  "encryptedBytes",
  "plaintextSha256",
  "encryptedSha256",
  "financialCatalogSha256",
  "financialFingerprintSha256",
]);

const VERIFIED_RECEIPT_KEYS = Object.freeze([
  "schemaVersion",
  "status",
  "receiptId",
  "issuer",
  "verifiedAt",
  "reportSha256",
  "candidateSha",
  "environment",
  "drillId",
  "backupId",
  "migration",
  "manifestKey",
  "manifestSha256",
  "storageAuthority",
  "objectKey",
  "backupStartedAt",
  "backupFinishedAt",
  "dataRestoreStartedAt",
  "recipientFingerprint",
  "plaintextBytes",
  "encryptedBytes",
  "plaintextSha256",
  "encryptedSha256",
  "financialCatalogSha256",
  "financialFingerprintSha256",
]);

export class RestoreEvidenceError extends Error {
  constructor(code) {
    super(code);
    this.name = "RestoreEvidenceError";
    this.code = code;
  }
}

/**
 * Reads the actual file through one descriptor and rejects symlinks, oversized
 * inputs and concurrent mutation. The SHA-256 calculated by the assessor is
 * therefore over the exact bytes it parsed, not over a caller-provided object.
 */
export async function readStableEvidenceFile(
  path,
  { kind = "EVIDENCE", maximumBytes = MAX_REPORT_BYTES } = {},
) {
  if (typeof path !== "string" || path.length === 0) {
    throw new RestoreEvidenceError(`${kind}_PATH_INVALID`);
  }

  const absolutePath = resolve(path);
  await assertNoSymbolicPathComponents(absolutePath, kind);

  let pathStat;
  try {
    pathStat = await lstat(absolutePath, { bigint: true });
  } catch {
    throw new RestoreEvidenceError(`${kind}_READ_FAILED`);
  }
  if (pathStat.isSymbolicLink()) {
    throw new RestoreEvidenceError(`${kind}_SYMLINK_FORBIDDEN`);
  }
  if (!pathStat.isFile()) {
    throw new RestoreEvidenceError(`${kind}_NOT_REGULAR_FILE`);
  }
  assertBoundedSize(pathStat.size, maximumBytes, kind);

  let handle;
  try {
    handle = await open(absolutePath, "r");
    await assertNoSymbolicPathComponents(absolutePath, kind);
    const openedBefore = await handle.stat({ bigint: true });
    if (!sameFile(pathStat, openedBefore)) {
      throw new RestoreEvidenceError(`${kind}_CHANGED_DURING_READ`);
    }
    const declaredSize = Number(openedBefore.size);
    const bytes = Buffer.allocUnsafe(declaredSize);
    let offset = 0;
    while (offset < declaredSize) {
      const length = Math.min(READ_CHUNK_BYTES, declaredSize - offset);
      const { bytesRead } = await handle.read(bytes, offset, length, offset);
      if (bytesRead === 0) {
        throw new RestoreEvidenceError(`${kind}_CHANGED_DURING_READ`);
      }
      offset += bytesRead;
    }
    const openedAfter = await handle.stat({ bigint: true });
    if (!sameFile(openedBefore, openedAfter)) {
      throw new RestoreEvidenceError(`${kind}_CHANGED_DURING_READ`);
    }
    assertBoundedSize(BigInt(bytes.byteLength), maximumBytes, kind);
    return bytes;
  } catch (error) {
    if (error instanceof RestoreEvidenceError) throw error;
    throw new RestoreEvidenceError(`${kind}_READ_FAILED`);
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export async function readRestoreEvidenceBinding(path) {
  const artifact = await readRestoreEvidenceBindingArtifact(path);
  return artifact.binding;
}

/**
 * Reads and validates the canonical binding once, preserving the digest of the
 * exact bytes that produced the parsed value. Release consumers must not read
 * the binding a second time merely to calculate its digest: doing so would
 * reopen a substitution window between validation and provenance binding.
 */
export async function readRestoreEvidenceBindingArtifact(path) {
  const bytes = await readStableEvidenceFile(path, {
    kind: "RESTORE_BINDING",
    maximumBytes: MAX_BINDING_BYTES,
  });
  const binding = parseJsonBytes(bytes, "RESTORE_BINDING");
  if (!bytes.equals(canonicalBindingBytes(binding))) {
    throw new RestoreEvidenceError("RESTORE_BINDING_ENCODING_NON_CANONICAL");
  }
  return Object.freeze({
    binding: Object.freeze({ ...binding }),
    descriptor: Object.freeze({
      sha256: sha256(bytes),
      bytes: bytes.byteLength,
    }),
  });
}

/**
 * Release-oriented boundary for the two local restore artifacts. Each file is
 * opened through one stable descriptor, and the returned binding digest is
 * over the exact canonical bytes used by the assessment.
 */
export async function assessRestoreEvidenceArtifacts({
  reportPath,
  bindingPath,
  now = new Date(),
}) {
  const [reportBytes, bindingArtifact] = await Promise.all([
    readStableEvidenceFile(reportPath, {
      kind: "RESTORE_REPORT",
      maximumBytes: MAX_REPORT_BYTES,
    }),
    readRestoreEvidenceBindingArtifact(bindingPath),
  ]);
  const assessment = await assessRestoreEvidenceBytes({
    reportBytes,
    binding: bindingArtifact.binding,
    now,
  });
  return Object.freeze({
    assessment,
    binding: bindingArtifact.binding,
    bindingDescriptor: bindingArtifact.descriptor,
  });
}

/**
 * File-oriented release boundary for a restore report. A local binding is
 * deliberately not an attestation: it only proves that the bytes and declared
 * expectations agree. Trust can be raised only by a separately supplied
 * verifier that validates an external receipt and returns bound claims.
 */
export async function assessRestoreEvidenceFile({
  reportPath,
  binding,
  now = new Date(),
  receiptPath = null,
  verifyExternalReceipt = null,
}) {
  const reportBytes = await readStableEvidenceFile(reportPath, {
    kind: "RESTORE_REPORT",
    maximumBytes: MAX_REPORT_BYTES,
  });
  const receiptBytes = receiptPath
    ? await readStableEvidenceFile(receiptPath, {
        kind: "EXTERNAL_RECEIPT",
        maximumBytes: MAX_RECEIPT_BYTES,
      })
    : null;
  return assessRestoreEvidenceBytes({
    reportBytes,
    binding,
    now,
    receiptBytes,
    verifyExternalReceipt,
  });
}

export async function assessRestoreEvidenceBytes({
  reportBytes,
  binding,
  now = new Date(),
  receiptBytes = null,
  verifyExternalReceipt = null,
}) {
  const problems = [];
  const attestationProblems = [];
  const bytes = asBoundedBuffer(
    reportBytes,
    MAX_REPORT_BYTES,
    "RESTORE_REPORT",
    problems,
  );
  const reportSha256 = bytes ? sha256(bytes) : null;
  const report = bytes
    ? parseJsonBytesForAssessment(bytes, "RESTORE_REPORT", problems)
    : null;
  if (report && !bytes.equals(canonicalReportBytes(report))) {
    problems.push("RESTORE_REPORT_ENCODING_NON_CANONICAL");
  }
  if (bytes && restoreReportHasForbiddenContent(bytes, report)) {
    problems.push("RESTORE_REPORT_PII_OR_SECRET_RISK");
  }
  const nowMs = assessmentInstant(now);

  validateBinding(binding, reportSha256, problems);
  validateReport(report, binding, nowMs, problems);

  const localStructureValid = problems.length === 0;
  let receipt = null;
  let externalEvidenceAttestation = "ATTESTATION_UNVERIFIED";
  const suppliedReceipt = asOptionalBoundedBuffer(
    receiptBytes,
    MAX_RECEIPT_BYTES,
    "EXTERNAL_RECEIPT",
    attestationProblems,
  );

  if (!suppliedReceipt) {
    attestationProblems.push("EXTERNAL_RECEIPT_MISSING");
  } else if (typeof verifyExternalReceipt !== "function") {
    attestationProblems.push("EXTERNAL_RECEIPT_VERIFIER_MISSING");
  } else if (!localStructureValid) {
    attestationProblems.push("LOCAL_STRUCTURE_INVALID");
  } else {
    const context = receiptContext(report, binding, reportSha256);
    let verifiedClaims;
    try {
      verifiedClaims = await verifyExternalReceipt(
        Buffer.from(suppliedReceipt),
        Object.freeze({ ...context }),
      );
    } catch {
      attestationProblems.push("EXTERNAL_RECEIPT_VERIFICATION_FAILED");
    }
    if (verifiedClaims === undefined) {
      attestationProblems.push("EXTERNAL_RECEIPT_CLAIMS_INVALID");
    } else {
      validateVerifiedReceiptClaims(
        verifiedClaims,
        context,
        report,
        nowMs,
        attestationProblems,
      );
      if (attestationProblems.length === 0) {
        externalEvidenceAttestation = "ATTESTATION_VERIFIED";
        receipt = Object.freeze({
          sha256: sha256(suppliedReceipt),
          bytes: suppliedReceipt.byteLength,
          receiptId: verifiedClaims.receiptId,
          issuer: verifiedClaims.issuer,
          verifiedAt: verifiedClaims.verifiedAt,
        });
      }
    }
  }

  const uniqueProblems = uniqueSorted(problems);
  const uniqueAttestationProblems = uniqueSorted(attestationProblems);
  const reportDescriptor =
    bytes && reportSha256
      ? {
          sha256: reportSha256,
          bytes: bytes.byteLength,
          ...(uniqueProblems.length === 0 && report
            ? {
                drillId: report.drillId,
                backupId: report.backupId,
                candidateSha: report.gitSha,
                migration: report.migration,
                backupStartedAt: report.backupStartedAt,
                backupFinishedAt: report.backupFinishedAt,
                startedAt: report.startedAt,
                dataRestoreStartedAt: report.dataRestoreStartedAt,
                finishedAt: report.finishedAt,
                rpoHours: report.rpoHours,
                rtoSeconds: report.rtoSeconds,
              }
            : {}),
        }
      : null;
  return Object.freeze({
    schemaVersion: 1,
    status:
      uniqueProblems.length === 0 ? "STRUCTURE_VALID" : "STRUCTURE_INVALID",
    externalEvidenceAttestation,
    releaseDecision: "NO_GO",
    assessedAt:
      Number.isFinite(nowMs) && nowMs >= 0
        ? new Date(nowMs).toISOString()
        : null,
    report: reportDescriptor ? Object.freeze(reportDescriptor) : null,
    receipt,
    problems: uniqueProblems,
    attestationProblems: uniqueAttestationProblems,
  });
}

function validateBinding(binding, reportSha256, problems) {
  if (!record(binding)) {
    problems.push("RESTORE_BINDING_SCHEMA_INVALID");
    return;
  }
  exactKeys(binding, BINDING_KEYS, "RESTORE_BINDING", problems);
  if (binding.schemaVersion !== RESTORE_BINDING_SCHEMA_VERSION) {
    problems.push("RESTORE_BINDING_SCHEMA_INVALID");
  }
  for (const key of [
    "reportSha256",
    "manifestSha256",
    "plaintextSha256",
    "encryptedSha256",
    "financialCatalogSha256",
    "financialFingerprintSha256",
  ]) {
    if (!stringMatches(binding[key], SHA256)) {
      problems.push(`RESTORE_BINDING_DIGEST_INVALID:${key}`);
    }
  }
  if (binding.reportSha256 !== reportSha256) {
    problems.push("RESTORE_REPORT_SHA256_MISMATCH");
  }
  if (!stringMatches(binding.candidateSha, FULL_SHA)) {
    problems.push("RESTORE_BINDING_CANDIDATE_SHA_INVALID");
  }
  if (!new Set(["production", "staging"]).has(binding.environment)) {
    problems.push("RESTORE_BINDING_ENVIRONMENT_INVALID");
  }
  for (const key of ["drillId", "backupId"]) {
    if (!stringMatches(binding[key], UUID)) {
      problems.push(`RESTORE_BINDING_ID_INVALID:${key}`);
    }
  }
  if (!validMigrationName(binding.migration)) {
    problems.push("RESTORE_BINDING_MIGRATION_INVALID");
  }
  for (const key of ["manifestKey", "objectKey"]) {
    if (!safeObjectKey(binding[key])) {
      problems.push(`RESTORE_BINDING_OBJECT_KEY_INVALID:${key}`);
    }
  }
  for (const key of [
    "backupStartedAt",
    "backupFinishedAt",
    "dataRestoreStartedAt",
  ]) {
    if (!Number.isFinite(canonicalIsoString(binding[key]))) {
      problems.push(`RESTORE_BINDING_TIMESTAMP_INVALID:${key}`);
    }
  }
  if (!stringMatches(binding.recipientFingerprint, RECIPIENT_FINGERPRINT)) {
    problems.push("RESTORE_BINDING_RECIPIENT_FINGERPRINT_INVALID");
  }
  if (!stringMatches(binding.storageAuthority, STORAGE_AUTHORITY)) {
    problems.push("RESTORE_BINDING_STORAGE_AUTHORITY_INVALID");
  }
  for (const key of ["plaintextBytes", "encryptedBytes"]) {
    if (!Number.isSafeInteger(binding[key]) || binding[key] <= 0) {
      problems.push(`RESTORE_BINDING_SIZE_INVALID:${key}`);
    }
  }
}

function validateReport(report, binding, nowMs, problems) {
  if (!record(report)) {
    problems.push("RESTORE_REPORT_SCHEMA_INVALID");
    return;
  }
  exactKeys(report, REPORT_KEYS, "RESTORE_REPORT", problems);
  if (report.schemaVersion !== RESTORE_REPORT_SCHEMA_VERSION) {
    problems.push("RESTORE_REPORT_SCHEMA_INVALID");
  }
  if (report.status !== "VERIFIED") {
    problems.push("RESTORE_REPORT_STATUS_INVALID");
  }
  if (!new Set(["production", "staging"]).has(report.environment)) {
    problems.push("RESTORE_REPORT_ENVIRONMENT_INVALID");
  }
  for (const key of ["drillId", "backupId"]) {
    if (!stringMatches(report[key], UUID)) {
      problems.push(`RESTORE_REPORT_ID_INVALID:${key}`);
    }
  }
  if (!stringMatches(report.gitSha, FULL_SHA)) {
    problems.push("RESTORE_REPORT_CANDIDATE_SHA_INVALID");
  }
  if (!validMigrationName(report.migration)) {
    problems.push("RESTORE_REPORT_MIGRATION_INVALID");
  }
  for (const key of ["manifestKey", "objectKey"]) {
    if (!safeObjectKey(report[key])) {
      problems.push(`RESTORE_REPORT_OBJECT_KEY_INVALID:${key}`);
    }
  }
  validateObjectKeyPair(report, problems);
  if (!stringMatches(report.manifestSha256, SHA256)) {
    problems.push("RESTORE_REPORT_MANIFEST_DIGEST_INVALID");
  }
  if (!stringMatches(report.storageAuthority, STORAGE_AUTHORITY)) {
    problems.push("RESTORE_REPORT_STORAGE_AUTHORITY_INVALID");
  }
  if (!stringMatches(report.postgresServerVersion, POSTGRES_SERVER_VERSION)) {
    problems.push("RESTORE_REPORT_TOOL_VERSION_INVALID:postgresServerVersion");
  }
  if (!stringMatches(report.pgDumpVersion, PG_DUMP_VERSION)) {
    problems.push("RESTORE_REPORT_TOOL_VERSION_INVALID:pgDumpVersion");
  }
  if (!stringMatches(report.recipientFingerprint, RECIPIENT_FINGERPRINT)) {
    problems.push("RESTORE_REPORT_RECIPIENT_FINGERPRINT_INVALID");
  }
  for (const key of ["plaintextBytes", "encryptedBytes"]) {
    if (!Number.isSafeInteger(report[key]) || report[key] <= 0) {
      problems.push(`RESTORE_REPORT_SIZE_INVALID:${key}`);
    }
  }
  for (const key of [
    "plaintextSha256",
    "encryptedSha256",
    "financialCatalogSha256",
    "financialFingerprintSha256",
  ]) {
    if (!stringMatches(report[key], SHA256)) {
      problems.push(`RESTORE_REPORT_DIGEST_INVALID:${key}`);
    }
  }
  validateSentinels(report.sentinels, problems);
  for (const key of [
    "migrationsMatch",
    "sentinelsMatch",
    "financialFingerprintMatch",
  ]) {
    if (report[key] !== true) {
      problems.push(`RESTORE_REPORT_CHECK_FAILED:${key}`);
    }
  }
  for (const key of ["restoreListEntries", "financialMetricsCompared"]) {
    if (!Number.isSafeInteger(report[key]) || report[key] <= 0) {
      problems.push(`RESTORE_REPORT_COUNT_INVALID:${key}`);
    }
  }
  validateTimeline(report, nowMs, problems);
  validateReportBinding(report, binding, problems);
}

function validateTimeline(report, nowMs, problems) {
  const backupStartedAt = canonicalIsoString(report.backupStartedAt);
  const backupFinishedAt = canonicalIsoString(report.backupFinishedAt);
  const startedAt = canonicalIsoString(report.startedAt);
  const dataRestoreStartedAt = canonicalIsoString(report.dataRestoreStartedAt);
  const dataRestoredAt = canonicalIsoString(report.dataRestoredAt);
  const verifiedAt = canonicalIsoString(report.verifiedAt);
  const finishedAt = canonicalIsoString(report.finishedAt);
  if (
    !Number.isFinite(backupStartedAt) ||
    !Number.isFinite(backupFinishedAt) ||
    !Number.isFinite(startedAt) ||
    !Number.isFinite(dataRestoreStartedAt) ||
    !Number.isFinite(dataRestoredAt) ||
    !Number.isFinite(verifiedAt) ||
    !Number.isFinite(finishedAt) ||
    !Number.isFinite(nowMs) ||
    backupStartedAt > backupFinishedAt ||
    backupFinishedAt > startedAt ||
    startedAt > dataRestoreStartedAt ||
    dataRestoreStartedAt > dataRestoredAt ||
    dataRestoredAt > verifiedAt ||
    verifiedAt !== finishedAt ||
    finishedAt > nowMs
  ) {
    problems.push("RESTORE_REPORT_TIMELINE_INVALID");
    return;
  }

  const rpoHours = report.rpoHours;
  const rtoSeconds = report.rtoSeconds;
  const totalDrillSeconds = report.totalDrillSeconds;
  const dataRestoreSeconds = report.dataRestoreSeconds;
  const measuredRpoMilliseconds = startedAt - backupFinishedAt;
  if (
    !finiteWithin(rpoHours, 0, 24) ||
    measuredRpoMilliseconds > 24 * 3_600_000
  ) {
    problems.push("RESTORE_REPORT_RPO_EXCEEDED");
  } else {
    const measuredRpoHours = roundHours(measuredRpoMilliseconds);
    if (rpoHours !== measuredRpoHours) {
      problems.push("RESTORE_REPORT_RPO_TIMESTAMP_MISMATCH");
    }
  }
  const backupAgeHours = (nowMs - backupFinishedAt) / 3_600_000;
  if (backupAgeHours < 0 || backupAgeHours >= 25) {
    problems.push("RESTORE_REPORT_STALE");
  }
  const migrationAt = migrationInstant(report.migration);
  if (!Number.isFinite(migrationAt) || migrationAt > backupFinishedAt) {
    problems.push("RESTORE_REPORT_MIGRATION_TIMELINE_INVALID");
  }
  const measuredRtoMilliseconds = finishedAt - startedAt;
  if (
    !finiteWithin(rtoSeconds, 0.01, 3_600) ||
    measuredRtoMilliseconds > 3_600_000
  ) {
    problems.push("RESTORE_REPORT_RTO_EXCEEDED");
  }
  if (
    !finiteWithin(totalDrillSeconds, 0.01, 3_600) ||
    totalDrillSeconds !== rtoSeconds
  ) {
    problems.push("RESTORE_REPORT_TOTAL_DURATION_INVALID");
  }
  const measuredRtoSeconds = roundSeconds(measuredRtoMilliseconds);
  if (Number.isFinite(rtoSeconds) && rtoSeconds !== measuredRtoSeconds) {
    problems.push("RESTORE_REPORT_RTO_TIMESTAMP_MISMATCH");
  }
  const measuredDataRestoreSeconds = roundSeconds(
    dataRestoredAt - dataRestoreStartedAt,
  );
  if (
    !Number.isFinite(dataRestoreSeconds) ||
    dataRestoreSeconds <= 0 ||
    dataRestoreSeconds !== measuredDataRestoreSeconds ||
    dataRestoreSeconds > rtoSeconds
  ) {
    problems.push("RESTORE_REPORT_DATA_DURATION_INVALID");
  }
}

function validateReportBinding(report, binding, problems) {
  if (!record(binding)) return;
  const pairs = [
    ["environment", "environment"],
    ["drillId", "drillId"],
    ["backupId", "backupId"],
    ["gitSha", "candidateSha"],
    ["migration", "migration"],
    ["manifestKey", "manifestKey"],
    ["manifestSha256", "manifestSha256"],
    ["storageAuthority", "storageAuthority"],
    ["objectKey", "objectKey"],
    ["backupStartedAt", "backupStartedAt"],
    ["backupFinishedAt", "backupFinishedAt"],
    ["dataRestoreStartedAt", "dataRestoreStartedAt"],
    ["recipientFingerprint", "recipientFingerprint"],
    ["plaintextBytes", "plaintextBytes"],
    ["encryptedBytes", "encryptedBytes"],
    ["plaintextSha256", "plaintextSha256"],
    ["encryptedSha256", "encryptedSha256"],
    ["financialCatalogSha256", "financialCatalogSha256"],
    ["financialFingerprintSha256", "financialFingerprintSha256"],
  ];
  for (const [reportKey, bindingKey] of pairs) {
    if (report[reportKey] !== binding[bindingKey]) {
      problems.push(`RESTORE_REPORT_BINDING_MISMATCH:${bindingKey}`);
    }
  }
}

function validateObjectKeyPair(report, problems) {
  if (!safeObjectKey(report.objectKey) || !safeObjectKey(report.manifestKey)) {
    return;
  }
  const match = CANONICAL_OBJECT_KEY.exec(report.objectKey);
  const timestamp = match
    ? `${match[5]}-${match[6]}-${match[7]}T${match[8]}:${match[9]}:${match[10]}.000Z`
    : null;
  const keyTimestamp = canonicalIsoString(timestamp);
  const backupStartedAt = canonicalIsoString(report.backupStartedAt);
  if (
    !match ||
    match[1] !== report.environment ||
    match[3] !== match[5] ||
    match[4] !== match[6] ||
    !Number.isFinite(keyTimestamp) ||
    !Number.isFinite(backupStartedAt) ||
    keyTimestamp !== Math.floor(backupStartedAt / 1_000) * 1_000 ||
    match[11] !== report.gitSha ||
    match[12] !== report.backupId ||
    report.objectKey.replace(/\.dump\.age$/u, ".manifest.json") !==
      report.manifestKey
  ) {
    problems.push("RESTORE_REPORT_OBJECT_PAIR_INVALID");
  }
}

function validateSentinels(sentinels, problems) {
  if (!record(sentinels)) {
    problems.push("RESTORE_REPORT_SENTINELS_INVALID");
    return;
  }
  exactKeys(sentinels, SENTINEL_KEYS, "RESTORE_REPORT_SENTINELS", problems);
  for (const key of SENTINEL_KEYS) {
    if (typeof sentinels[key] !== "string" || !/^\d+$/u.test(sentinels[key])) {
      problems.push(`RESTORE_REPORT_SENTINEL_INVALID:${key}`);
    }
  }
}

function receiptContext(report, binding, reportSha256) {
  return Object.freeze({
    reportSha256,
    candidateSha: binding.candidateSha,
    environment: report.environment,
    drillId: report.drillId,
    backupId: report.backupId,
    migration: report.migration,
    manifestKey: report.manifestKey,
    manifestSha256: report.manifestSha256,
    storageAuthority: report.storageAuthority,
    objectKey: report.objectKey,
    backupStartedAt: report.backupStartedAt,
    backupFinishedAt: report.backupFinishedAt,
    dataRestoreStartedAt: report.dataRestoreStartedAt,
    recipientFingerprint: report.recipientFingerprint,
    plaintextBytes: report.plaintextBytes,
    encryptedBytes: report.encryptedBytes,
    plaintextSha256: report.plaintextSha256,
    encryptedSha256: report.encryptedSha256,
    financialCatalogSha256: report.financialCatalogSha256,
    financialFingerprintSha256: report.financialFingerprintSha256,
  });
}

function validateVerifiedReceiptClaims(
  claims,
  context,
  report,
  nowMs,
  problems,
) {
  if (!record(claims)) {
    problems.push("EXTERNAL_RECEIPT_CLAIMS_INVALID");
    return;
  }
  exactKeys(claims, VERIFIED_RECEIPT_KEYS, "EXTERNAL_RECEIPT_CLAIMS", problems);
  if (
    claims.schemaVersion !== VERIFIED_RECEIPT_SCHEMA_VERSION ||
    claims.status !== "VERIFIED"
  ) {
    problems.push("EXTERNAL_RECEIPT_CLAIMS_INVALID");
  }
  if (!stringMatches(claims.receiptId, RECEIPT_ID)) {
    problems.push("EXTERNAL_RECEIPT_ID_INVALID");
  }
  if (!stringMatches(claims.issuer, RECEIPT_ISSUER)) {
    problems.push("EXTERNAL_RECEIPT_ISSUER_INVALID");
  }
  const verifiedAt = canonicalIsoString(claims.verifiedAt);
  const finishedAt = canonicalIsoString(report.finishedAt);
  if (
    !Number.isFinite(verifiedAt) ||
    verifiedAt < finishedAt ||
    verifiedAt > nowMs
  ) {
    problems.push("EXTERNAL_RECEIPT_TIMELINE_INVALID");
  }
  for (const [key, expected] of Object.entries(context)) {
    if (claims[key] !== expected) {
      problems.push(`EXTERNAL_RECEIPT_BINDING_MISMATCH:${key}`);
    }
  }
}

async function assertNoSymbolicPathComponents(path, kind) {
  const root = parse(path).root;
  const parts = path.slice(root.length).split(sep).filter(Boolean);
  let cursor = root;
  for (const part of parts) {
    cursor = join(cursor, part);
    let stat;
    try {
      stat = await lstat(cursor, { bigint: true });
    } catch {
      throw new RestoreEvidenceError(`${kind}_READ_FAILED`);
    }
    if (stat.isSymbolicLink()) {
      throw new RestoreEvidenceError(`${kind}_SYMLINK_FORBIDDEN`);
    }
  }
}

function parseJsonBytes(bytes, prefix) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new RestoreEvidenceError(`${prefix}_UTF8_INVALID`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new RestoreEvidenceError(`${prefix}_JSON_INVALID`);
  }
}

function canonicalReportBytes(value) {
  const ordered = orderedRecord(value, REPORT_KEYS);
  if (record(ordered.sentinels)) {
    ordered.sentinels = orderedRecord(ordered.sentinels, SENTINEL_KEYS);
  }
  return jsonBytes(ordered);
}

function canonicalBindingBytes(value) {
  return jsonBytes(orderedRecord(value, BINDING_KEYS));
}

function orderedRecord(value, keys) {
  if (!record(value)) return value;
  const ordered = {};
  for (const key of keys) {
    if (Object.hasOwn(value, key)) ordered[key] = value[key];
  }
  return ordered;
}

function jsonBytes(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function parseJsonBytesForAssessment(bytes, prefix, problems) {
  try {
    return parseJsonBytes(bytes, prefix);
  } catch (error) {
    problems.push(
      error instanceof RestoreEvidenceError
        ? error.code
        : `${prefix}_JSON_INVALID`,
    );
    return null;
  }
}

function asBoundedBuffer(value, maximumBytes, prefix, problems) {
  if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) {
    problems.push(`${prefix}_BYTES_INVALID`);
    return null;
  }
  if (
    !Number.isSafeInteger(value.byteLength) ||
    value.byteLength === 0 ||
    value.byteLength > maximumBytes
  ) {
    problems.push(`${prefix}_SIZE_INVALID`);
    return null;
  }
  return Buffer.from(value);
}

function asOptionalBoundedBuffer(value, maximumBytes, prefix, problems) {
  if (value === null || value === undefined) return null;
  return asBoundedBuffer(value, maximumBytes, prefix, problems);
}

function assertBoundedSize(size, maximumBytes, prefix) {
  if (size <= 0n || size > BigInt(maximumBytes)) {
    throw new RestoreEvidenceError(`${prefix}_SIZE_INVALID`);
  }
}

function sameFile(left, right) {
  return (
    left.isFile() &&
    right.isFile() &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function assessmentInstant(value) {
  if (value instanceof Date) return value.getTime();
  return canonicalIsoString(value);
}

function canonicalIsoString(value) {
  if (typeof value !== "string") return Number.NaN;
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return Number.NaN;
  if (new Date(milliseconds).toISOString() !== value) {
    return Number.NaN;
  }
  return milliseconds;
}

function migrationInstant(value) {
  if (!stringMatches(value, SAFE_MIGRATION)) return Number.NaN;
  const timestamp =
    `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T` +
    `${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}.000Z`;
  return canonicalIsoString(timestamp);
}

function validMigrationName(value) {
  return Number.isFinite(migrationInstant(value));
}

function stringMatches(value, pattern) {
  return typeof value === "string" && pattern.test(value);
}

function exactKeys(value, expected, prefix, problems) {
  if (!record(value)) {
    problems.push(`${prefix}_SCHEMA_INVALID`);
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

function restoreReportHasForbiddenContent(bytes, report) {
  const rawText = Buffer.from(bytes).toString("latin1");
  const parsedText = record(report) ? JSON.stringify(report) : "";
  for (const text of [rawText, parsedText]) {
    if (
      /(?:https?:\/\/[^\s"}]*[?&](?:token|key|secret)=|bearer\s|postgres(?:ql)?:\/\/|redis(?:s)?:\/\/)/iu.test(
        text,
      ) ||
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu.test(text) ||
      /["']?(?:password|secret|authorization|cookie|trackingToken|api[_-]?key|access[_-]?token|client[_-]?secret)["']?\s*[=:]/iu.test(
        text,
      ) ||
      /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})/u.test(
        text,
      )
    ) {
      return true;
    }
  }
  return reportContainsPhone(report);
}

function reportContainsPhone(value, path = []) {
  if (typeof value === "string") {
    const exemptTopLevelField =
      path.length === 1 && PHONE_EXEMPT_REPORT_KEYS.has(path[0]);
    return !exemptTopLevelField && BRAZIL_PHONE.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((entry, index) =>
      reportContainsPhone(entry, [...path, String(index)]),
    );
  }
  if (!record(value)) return false;
  return Object.entries(value).some(([key, entry]) =>
    reportContainsPhone(entry, [...path, key]),
  );
}

function safeObjectKey(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    SAFE_KEY.test(value) &&
    !value.startsWith("/") &&
    !value.includes("..") &&
    !value.includes("//")
  );
}

function finiteWithin(value, minimum, maximum) {
  return Number.isFinite(value) && value >= minimum && value <= maximum;
}

function roundHours(milliseconds) {
  return Math.round((milliseconds / 3_600_000) * 100) / 100;
}

function roundSeconds(milliseconds) {
  return Math.round(milliseconds / 10) / 100;
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function uniqueSorted(values) {
  return [...new Set(values)].sort();
}
