import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

import {
  assessRestoreEvidenceArtifacts,
  assessRestoreEvidenceBytes,
  assessRestoreEvidenceFile,
  readRestoreEvidenceBindingArtifact,
  readRestoreEvidenceBinding,
  readStableEvidenceFile,
} from "../src/restore-evidence.mjs";

const NOW = new Date("2026-08-12T08:00:00.000Z");
const CANDIDATE_SHA = "0123456789abcdef0123456789abcdef01234567";
const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const DRILL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const MIGRATION = "20260811000100_release_candidate";
const OBJECT_KEY =
  `mawall-production/daily/2026/08/20260812T061500Z_` +
  `${CANDIDATE_SHA}_${BACKUP_ID}.dump.age`;
const MANIFEST_KEY = OBJECT_KEY.replace(/\.dump\.age$/u, ".manifest.json");

test("reopens the report file, binds its exact bytes and stays externally unverified", async (t) => {
  const directory = await temporaryDirectory(t);
  const report = validReport();
  const reportBytes = encode(report);
  const reportPath = join(directory, "restore-report.json");
  await writeFile(reportPath, reportBytes);

  const assessment = await assessRestoreEvidenceFile({
    reportPath,
    binding: validBinding(reportBytes),
    now: NOW,
  });

  assert.equal(assessment.status, "STRUCTURE_VALID");
  assert.equal(
    assessment.externalEvidenceAttestation,
    "ATTESTATION_UNVERIFIED",
  );
  assert.equal(assessment.releaseDecision, "NO_GO");
  assert.equal(assessment.report.sha256, sha256(reportBytes));
  assert.equal(assessment.report.bytes, reportBytes.byteLength);
  assert.equal(assessment.report.backupStartedAt, report.backupStartedAt);
  assert.equal(assessment.report.backupFinishedAt, report.backupFinishedAt);
  assert.equal(
    assessment.report.dataRestoreStartedAt,
    report.dataRestoreStartedAt,
  );
  assert.deepEqual(assessment.problems, []);
  assert.deepEqual(assessment.attestationProblems, [
    "EXTERNAL_RECEIPT_MISSING",
  ]);
});

test("release boundary returns the digest of the exact canonical binding bytes", async (t) => {
  const directory = await temporaryDirectory(t);
  const reportBytes = encode(validReport());
  const bindingBytes = encode(validBinding(reportBytes));
  const reportPath = join(directory, "restore-report.json");
  const bindingPath = join(directory, "restore-binding.json");
  await Promise.all([
    writeFile(reportPath, reportBytes),
    writeFile(bindingPath, bindingBytes),
  ]);

  const artifact = await readRestoreEvidenceBindingArtifact(bindingPath);
  assert.equal(artifact.descriptor.sha256, sha256(bindingBytes));
  assert.equal(artifact.descriptor.bytes, bindingBytes.byteLength);
  assert.equal(artifact.binding.reportSha256, sha256(reportBytes));

  const evidence = await assessRestoreEvidenceArtifacts({
    reportPath,
    bindingPath,
    now: NOW,
  });
  assert.equal(evidence.assessment.status, "STRUCTURE_VALID");
  assert.equal(
    evidence.assessment.externalEvidenceAttestation,
    "ATTESTATION_UNVERIFIED",
  );
  assert.equal(evidence.assessment.releaseDecision, "NO_GO");
  assert.equal(evidence.assessment.report.sha256, sha256(reportBytes));
  assert.equal(evidence.bindingDescriptor.sha256, sha256(bindingBytes));
  assert.equal(evidence.binding.reportSha256, sha256(reportBytes));
});

test("the binding is over exact canonical bytes, not only equivalent parsed JSON", async (t) => {
  const directory = await temporaryDirectory(t);
  const originalBytes = encode(validReport());
  const changedBytes = Buffer.concat([originalBytes, Buffer.from("\n")]);
  const reportPath = join(directory, "restore-report.json");
  await writeFile(reportPath, changedBytes);

  const assessment = await assessRestoreEvidenceFile({
    reportPath,
    binding: validBinding(changedBytes),
    now: NOW,
  });

  assert.equal(assessment.status, "STRUCTURE_INVALID");
  assert.ok(
    assessment.problems.includes("RESTORE_REPORT_ENCODING_NON_CANONICAL"),
  );
  assert.equal(assessment.releaseDecision, "NO_GO");
});

test("candidate, times, sizes, identities and every digest are explicitly bound", async () => {
  const report = validReport();
  const reportBytes = encode(report);
  const mutations = [
    ["candidateSha", "fedcba9876543210fedcba9876543210fedcba98"],
    ["migration", "20260811000101_other_candidate"],
    ["drillId", "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff"],
    ["backupId", "22222222-3333-4444-8555-666666666666"],
    ["backupStartedAt", "2026-08-12T06:14:59.000Z"],
    ["backupFinishedAt", "2026-08-12T06:15:01.000Z"],
    ["dataRestoreStartedAt", "2026-08-12T07:10:01.000Z"],
    ["manifestSha256", "5".repeat(64)],
    ["storageAuthority", `sha256:${"4".repeat(64)}`],
    ["recipientFingerprint", `sha256:${"9".repeat(24)}`],
    ["plaintextBytes", 1_234_568],
    ["encryptedBytes", 1_234_790],
    ["plaintextSha256", "9".repeat(64)],
    ["encryptedSha256", "8".repeat(64)],
    ["financialCatalogSha256", "7".repeat(64)],
    ["financialFingerprintSha256", "6".repeat(64)],
  ];

  for (const [key, value] of mutations) {
    const binding = { ...validBinding(reportBytes), [key]: value };
    const assessment = await assessRestoreEvidenceBytes({
      reportBytes,
      binding,
      now: NOW,
    });
    assert.equal(assessment.status, "STRUCTURE_INVALID", key);
    assert.ok(
      assessment.problems.includes(`RESTORE_REPORT_BINDING_MISMATCH:${key}`),
      `${key}: ${assessment.problems.join(",")}`,
    );
  }
});

test("schema and restored sentinels are exact and cannot carry opaque extra fields", async () => {
  const extraReport = { ...validReport(), rawOutput: "self asserted" };
  const extraBytes = encode(extraReport);
  const extraAssessment = await assessRestoreEvidenceBytes({
    reportBytes: extraBytes,
    binding: validBinding(extraBytes),
    now: NOW,
  });
  assert.ok(extraAssessment.problems.includes("RESTORE_REPORT_KEYS_INVALID"));

  const missingSentinel = validReport();
  delete missingSentinel.sentinels.payments;
  const missingBytes = encode(missingSentinel);
  const missingAssessment = await assessRestoreEvidenceBytes({
    reportBytes: missingBytes,
    binding: validBinding(missingBytes),
    now: NOW,
  });
  assert.ok(
    missingAssessment.problems.includes(
      "RESTORE_REPORT_SENTINELS_KEYS_INVALID",
    ),
  );
  assert.ok(
    missingAssessment.problems.includes(
      "RESTORE_REPORT_SENTINEL_INVALID:payments",
    ),
  );
});

test("schema text fields and sentinels require primitive strings", async () => {
  const credentialLikePassword = ["SUPER", "SECRET", "PASSWORD"].join("_");
  const credentialLikePostgresUrl = new URL("postgresql://db.invalid/prod");
  credentialLikePostgresUrl.username = "admin";
  credentialLikePostgresUrl.password = credentialLikePassword;

  const reportCases = [
    ["schemaVersion", "2", "RESTORE_REPORT_SCHEMA_INVALID"],
    ["gitSha", [CANDIDATE_SHA], "RESTORE_REPORT_CANDIDATE_SHA_INVALID"],
    ["migration", [MIGRATION], "RESTORE_REPORT_MIGRATION_INVALID"],
    [
      "postgresServerVersion",
      ["PostgreSQL 18.4"],
      "RESTORE_REPORT_TOOL_VERSION_INVALID:postgresServerVersion",
    ],
    [
      "pgDumpVersion",
      { value: "pg_dump (PostgreSQL) 18.6" },
      "RESTORE_REPORT_TOOL_VERSION_INVALID:pgDumpVersion",
    ],
    [
      "postgresServerVersion",
      credentialLikePostgresUrl.toString(),
      "RESTORE_REPORT_TOOL_VERSION_INVALID:postgresServerVersion",
      credentialLikePassword,
    ],
    [
      "pgDumpVersion",
      "Bearer TOP_SECRET_PG_DUMP_VERSION",
      "RESTORE_REPORT_TOOL_VERSION_INVALID:pgDumpVersion",
      "TOP_SECRET_PG_DUMP_VERSION",
    ],
    [
      "recipientFingerprint",
      [`sha256:${"a".repeat(24)}`],
      "RESTORE_REPORT_RECIPIENT_FINGERPRINT_INVALID",
    ],
    [
      "manifestSha256",
      "f".repeat(63),
      "RESTORE_REPORT_MANIFEST_DIGEST_INVALID",
    ],
    [
      "storageAuthority",
      `sha256:${"0".repeat(63)}`,
      "RESTORE_REPORT_STORAGE_AUTHORITY_INVALID",
    ],
  ];

  for (const [key, value, problem, forbidden] of reportCases) {
    const report = { ...validReport(), [key]: value };
    const reportBytes = encode(report);
    const assessment = await assessRestoreEvidenceBytes({
      reportBytes,
      binding: validBinding(reportBytes),
      now: NOW,
    });
    assert.equal(assessment.status, "STRUCTURE_INVALID", key);
    assert.ok(
      assessment.problems.includes(problem),
      `${key}: ${assessment.problems.join(",")}`,
    );
    if (forbidden) {
      assert.doesNotMatch(
        JSON.stringify(assessment),
        new RegExp(forbidden, "u"),
      );
      assert.deepEqual(Object.keys(assessment.report), ["sha256", "bytes"]);
    }
  }

  const sentinelReport = validReport();
  sentinelReport.sentinels.payments = ["18"];
  const sentinelBytes = encode(sentinelReport);
  const sentinelAssessment = await assessRestoreEvidenceBytes({
    reportBytes: sentinelBytes,
    binding: validBinding(sentinelBytes),
    now: NOW,
  });
  assert.ok(
    sentinelAssessment.problems.includes(
      "RESTORE_REPORT_SENTINEL_INVALID:payments",
    ),
  );

  const canonicalBytes = encode(validReport());
  const bindingCases = [
    ["schemaVersion", "2", "RESTORE_BINDING_SCHEMA_INVALID"],
    ["candidateSha", [CANDIDATE_SHA], "RESTORE_BINDING_CANDIDATE_SHA_INVALID"],
    ["migration", [MIGRATION], "RESTORE_BINDING_MIGRATION_INVALID"],
    [
      "reportSha256",
      [sha256(canonicalBytes)],
      "RESTORE_BINDING_DIGEST_INVALID:reportSha256",
    ],
    [
      "manifestSha256",
      ["6".repeat(64)],
      "RESTORE_BINDING_DIGEST_INVALID:manifestSha256",
    ],
    [
      "storageAuthority",
      `sha256:${"7".repeat(63)}`,
      "RESTORE_BINDING_STORAGE_AUTHORITY_INVALID",
    ],
    [
      "recipientFingerprint",
      [`sha256:${"a".repeat(24)}`],
      "RESTORE_BINDING_RECIPIENT_FINGERPRINT_INVALID",
    ],
  ];
  for (const [key, value, problem] of bindingCases) {
    const assessment = await assessRestoreEvidenceBytes({
      reportBytes: canonicalBytes,
      binding: { ...validBinding(canonicalBytes), [key]: value },
      now: NOW,
    });
    assert.equal(assessment.status, "STRUCTURE_INVALID", key);
    assert.ok(
      assessment.problems.includes(problem),
      `${key}: ${assessment.problems.join(",")}`,
    );
  }
});

test("invalid UTF-8 and duplicate JSON keys fail before they can become evidence", async () => {
  const canonicalBytes = encode(validReport());
  const invalidUtf8 = Buffer.from([0x7b, 0x22, 0xc3, 0x28, 0x22, 0x7d]);
  const utf8Assessment = await assessRestoreEvidenceBytes({
    reportBytes: invalidUtf8,
    binding: validBinding(canonicalBytes),
    now: NOW,
  });
  assert.ok(utf8Assessment.problems.includes("RESTORE_REPORT_UTF8_INVALID"));

  const duplicateBytes = Buffer.from(
    canonicalBytes
      .toString("utf8")
      .replace(
        '  "schemaVersion": 2,',
        '  "schemaVersion": 2,\n  "schemaVersion": 2,',
      ),
    "utf8",
  );
  const duplicateAssessment = await assessRestoreEvidenceBytes({
    reportBytes: duplicateBytes,
    binding: validBinding(duplicateBytes),
    now: NOW,
  });
  assert.ok(
    duplicateAssessment.problems.includes(
      "RESTORE_REPORT_ENCODING_NON_CANONICAL",
    ),
  );
});

test("canonical report and binding bytes reject BOM and reordered keys", async (t) => {
  const report = validReport();
  const reorderedReport = {
    status: report.status,
    schemaVersion: report.schemaVersion,
    ...Object.fromEntries(
      Object.entries(report).filter(
        ([key]) => key !== "status" && key !== "schemaVersion",
      ),
    ),
  };
  const reorderedBytes = encode(reorderedReport);
  const reorderedAssessment = await assessRestoreEvidenceBytes({
    reportBytes: reorderedBytes,
    binding: validBinding(reorderedBytes),
    now: NOW,
  });
  assert.ok(
    reorderedAssessment.problems.includes(
      "RESTORE_REPORT_ENCODING_NON_CANONICAL",
    ),
  );

  const sentinelReordered = validReport();
  sentinelReordered.sentinels = Object.fromEntries(
    Object.entries(sentinelReordered.sentinels).reverse(),
  );
  const sentinelBytes = encode(sentinelReordered);
  const sentinelAssessment = await assessRestoreEvidenceBytes({
    reportBytes: sentinelBytes,
    binding: validBinding(sentinelBytes),
    now: NOW,
  });
  assert.ok(
    sentinelAssessment.problems.includes(
      "RESTORE_REPORT_ENCODING_NON_CANONICAL",
    ),
  );

  const bomBytes = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    encode(report),
  ]);
  const bomAssessment = await assessRestoreEvidenceBytes({
    reportBytes: bomBytes,
    binding: validBinding(encode(report)),
    now: NOW,
  });
  assert.equal(bomAssessment.status, "STRUCTURE_INVALID");
  assert.ok(
    bomAssessment.problems.includes("RESTORE_REPORT_ENCODING_NON_CANONICAL") ||
      bomAssessment.problems.includes("RESTORE_REPORT_JSON_INVALID"),
    bomAssessment.problems.join(","),
  );

  const binding = validBinding(encode(report));
  const reorderedBinding = {
    reportSha256: binding.reportSha256,
    schemaVersion: binding.schemaVersion,
    ...Object.fromEntries(
      Object.entries(binding).filter(
        ([key]) => key !== "reportSha256" && key !== "schemaVersion",
      ),
    ),
  };
  const directory = await temporaryDirectory(t);
  const bindingPath = join(directory, "reordered-binding.json");
  await writeFile(bindingPath, encode(reorderedBinding));
  await assert.rejects(readRestoreEvidenceBinding(bindingPath), {
    code: "RESTORE_BINDING_ENCODING_NON_CANONICAL",
  });
});

test("timeline, measured duration, RPO 24h and RTO 60m fail closed", async () => {
  const cases = [
    ["rpoHours", 24.01, "RESTORE_REPORT_RPO_EXCEEDED"],
    ["rtoSeconds", 3_600.01, "RESTORE_REPORT_RTO_EXCEEDED"],
    ["totalDrillSeconds", 1_799, "RESTORE_REPORT_TOTAL_DURATION_INVALID"],
    ["dataRestoreSeconds", 1_201, "RESTORE_REPORT_DATA_DURATION_INVALID"],
    [
      "startedAt",
      "2026-02-30T07:00:00.000Z",
      "RESTORE_REPORT_TIMELINE_INVALID",
    ],
    [
      "verifiedAt",
      "2026-08-12T07:29:59.000Z",
      "RESTORE_REPORT_TIMELINE_INVALID",
    ],
    [
      "dataRestoreStartedAt",
      "2026-08-12T07:20:01.000Z",
      "RESTORE_REPORT_TIMELINE_INVALID",
    ],
  ];

  for (const [key, value, expectedProblem] of cases) {
    const report = { ...validReport(), [key]: value };
    const bytes = encode(report);
    const assessment = await assessRestoreEvidenceBytes({
      reportBytes: bytes,
      binding: validBinding(bytes),
      now: NOW,
    });
    assert.equal(assessment.status, "STRUCTURE_INVALID", key);
    assert.ok(
      assessment.problems.includes(expectedProblem),
      `${key}: ${assessment.problems.join(",")}`,
    );
  }

  const boundary = withBackupWindow(
    {
      ...validReport(),
      startedAt: "2026-08-12T06:30:00.000Z",
      dataRestoreStartedAt: "2026-08-12T07:00:00.000Z",
      dataRestoredAt: "2026-08-12T07:20:00.000Z",
      verifiedAt: "2026-08-12T07:30:00.000Z",
      finishedAt: "2026-08-12T07:30:00.000Z",
      rpoHours: 23.99,
      dataRestoreSeconds: 1_200,
      rtoSeconds: 3_600,
      totalDrillSeconds: 3_600,
    },
    "2026-08-11T06:29:36.000Z",
    "2026-08-11T06:30:36.000Z",
  );
  const boundaryBytes = encode(boundary);
  const boundaryAssessment = await assessRestoreEvidenceBytes({
    reportBytes: boundaryBytes,
    binding: validBinding(boundaryBytes),
    now: new Date(boundary.finishedAt),
  });
  assert.equal(boundaryAssessment.status, "STRUCTURE_VALID");

  const rpoBoundary = withBackupWindow(
    {
      ...boundary,
      verifiedAt: "2026-08-12T07:29:59.000Z",
      finishedAt: "2026-08-12T07:29:59.000Z",
      rpoHours: 24,
      rtoSeconds: 3_599,
      totalDrillSeconds: 3_599,
    },
    "2026-08-11T06:29:00.000Z",
    "2026-08-11T06:30:00.000Z",
  );
  const rpoBoundaryBytes = encode(rpoBoundary);
  const rpoBoundaryAssessment = await assessRestoreEvidenceBytes({
    reportBytes: rpoBoundaryBytes,
    binding: validBinding(rpoBoundaryBytes),
    now: new Date(rpoBoundary.finishedAt),
  });
  assert.equal(rpoBoundaryAssessment.status, "STRUCTURE_VALID");
});

test("real timestamp deltas cannot cross strict RPO or RTO ceilings through rounding", async () => {
  const rpoOverByOneMillisecond = withBackupWindow(
    { ...validReport(), rpoHours: 24 },
    "2026-08-11T06:58:59.000Z",
    "2026-08-11T06:59:59.999Z",
  );
  const rpoBytes = encode(rpoOverByOneMillisecond);
  const rpoAssessment = await assessRestoreEvidenceBytes({
    reportBytes: rpoBytes,
    binding: validBinding(rpoBytes),
    now: new Date(rpoOverByOneMillisecond.finishedAt),
  });
  assert.equal(rpoAssessment.status, "STRUCTURE_INVALID");
  assert.ok(rpoAssessment.problems.includes("RESTORE_REPORT_RPO_EXCEEDED"));

  const rtoOverByOneMillisecond = {
    ...validReport(),
    verifiedAt: "2026-08-12T08:00:00.001Z",
    finishedAt: "2026-08-12T08:00:00.001Z",
    rtoSeconds: 3_600,
    totalDrillSeconds: 3_600,
  };
  const rtoBytes = encode(rtoOverByOneMillisecond);
  const rtoAssessment = await assessRestoreEvidenceBytes({
    reportBytes: rtoBytes,
    binding: validBinding(rtoBytes),
    now: new Date(rtoOverByOneMillisecond.finishedAt),
  });
  assert.equal(rtoAssessment.status, "STRUCTURE_INVALID");
  assert.ok(rtoAssessment.problems.includes("RESTORE_REPORT_RTO_EXCEEDED"));
});

test("declared RTO must exactly equal the rounded timestamp delta", async () => {
  const report = {
    ...validReport(),
    rtoSeconds: 1_800.01,
    totalDrillSeconds: 1_800.01,
  };
  const bytes = encode(report);
  const assessment = await assessRestoreEvidenceBytes({
    reportBytes: bytes,
    binding: validBinding(bytes),
    now: NOW,
  });
  assert.equal(assessment.status, "STRUCTURE_INVALID");
  assert.ok(
    assessment.problems.includes("RESTORE_REPORT_RTO_TIMESTAMP_MISMATCH"),
  );
});

test("dataRestoreSeconds is the exact rounded data restore timestamp delta", async () => {
  const report = { ...validReport(), dataRestoreSeconds: 0.01 };
  const reportBytes = encode(report);
  const assessment = await assessRestoreEvidenceBytes({
    reportBytes,
    binding: validBinding(reportBytes),
    now: NOW,
  });

  assert.equal(assessment.status, "STRUCTURE_INVALID");
  assert.ok(
    assessment.problems.includes("RESTORE_REPORT_DATA_DURATION_INVALID"),
  );
});

test("freshness is derived from backupFinishedAt and expires at 25 hours", async () => {
  const reportBytes = encode(validReport());
  const binding = validBinding(reportBytes);
  const stillFresh = await assessRestoreEvidenceBytes({
    reportBytes,
    binding,
    now: new Date("2026-08-13T07:14:59.000Z"),
  });
  assert.equal(stillFresh.status, "STRUCTURE_VALID");
  assert.equal(stillFresh.releaseDecision, "NO_GO");

  const exactlyStale = await assessRestoreEvidenceBytes({
    reportBytes,
    binding,
    now: new Date("2026-08-13T07:15:00.000Z"),
  });
  assert.equal(exactlyStale.status, "STRUCTURE_INVALID");
  assert.ok(exactlyStale.problems.includes("RESTORE_REPORT_STALE"));
  assert.equal(exactlyStale.releaseDecision, "NO_GO");
});

test("backup timestamps bind the key, measured RPO and restore ordering", async () => {
  const cases = [
    [
      { backupStartedAt: "2026-08-12T06:14:59.000Z" },
      "RESTORE_REPORT_OBJECT_PAIR_INVALID",
    ],
    [
      { backupFinishedAt: "2026-08-12T06:16:00.000Z" },
      "RESTORE_REPORT_RPO_TIMESTAMP_MISMATCH",
    ],
    [
      { backupFinishedAt: "2026-08-12T07:00:01.000Z" },
      "RESTORE_REPORT_TIMELINE_INVALID",
    ],
  ];

  for (const [mutation, expectedProblem] of cases) {
    const report = { ...validReport(), ...mutation };
    const reportBytes = encode(report);
    const assessment = await assessRestoreEvidenceBytes({
      reportBytes,
      binding: validBinding(reportBytes),
      now: NOW,
    });
    assert.equal(assessment.status, "STRUCTURE_INVALID");
    assert.ok(
      assessment.problems.includes(expectedProblem),
      assessment.problems.join(","),
    );
  }
});

test("migration prefix must be a possible UTC instant no later than the backup", async () => {
  for (const [migration, expectedProblem] of [
    ["20260230000100_impossible", "RESTORE_REPORT_MIGRATION_INVALID"],
    [
      "20260812061600_after_backup",
      "RESTORE_REPORT_MIGRATION_TIMELINE_INVALID",
    ],
  ]) {
    const report = { ...validReport(), migration };
    const reportBytes = encode(report);
    const assessment = await assessRestoreEvidenceBytes({
      reportBytes,
      binding: validBinding(reportBytes),
      now: NOW,
    });
    assert.equal(assessment.status, "STRUCTURE_INVALID", migration);
    assert.ok(
      assessment.problems.includes(expectedProblem),
      `${migration}: ${assessment.problems.join(",")}`,
    );
  }
});

test("object and manifest keys must be the same candidate backup pair", async () => {
  const report = {
    ...validReport(),
    manifestKey: "mawall-production/daily/2026/08/other.manifest.json",
  };
  const bytes = encode(report);
  const binding = {
    ...validBinding(bytes),
    manifestKey: report.manifestKey,
  };
  const assessment = await assessRestoreEvidenceBytes({
    reportBytes: bytes,
    binding,
    now: NOW,
  });
  assert.ok(assessment.problems.includes("RESTORE_REPORT_OBJECT_PAIR_INVALID"));
});

test("production evidence rejects a structurally plausible key under the wrong root", async () => {
  const report = validReport();
  report.objectKey = report.objectKey.replace(
    /^mawall-production\//u,
    "wrong-root/",
  );
  report.manifestKey = report.objectKey.replace(
    /\.dump\.age$/u,
    ".manifest.json",
  );
  const bytes = encode(report);
  const assessment = await assessRestoreEvidenceBytes({
    reportBytes: bytes,
    binding: validBinding(bytes),
    now: NOW,
  });

  assert.equal(assessment.status, "STRUCTURE_INVALID");
  assert.ok(assessment.problems.includes("RESTORE_REPORT_OBJECT_PAIR_INVALID"));
});

test("object keys require the complete retention, UTC timestamp, SHA and UUID format", async () => {
  const canonical = validReport().objectKey;
  const invalidKeys = [
    canonical.replace("/daily/", "/"),
    canonical.replace("/2026/08/", "/2026/09/"),
    canonical.replace("/2026/08/20260812", "/2026/02/20260230"),
    canonical.replace(CANDIDATE_SHA, CANDIDATE_SHA.slice(0, 7)),
    canonical.replace(BACKUP_ID, BACKUP_ID.slice(0, 8)),
    canonical.replace(/\.dump\.age$/u, ".age"),
  ];

  for (const objectKey of invalidKeys) {
    const report = {
      ...validReport(),
      objectKey,
      manifestKey: objectKey.replace(/\.dump\.age$/u, ".manifest.json"),
    };
    const bytes = encode(report);
    const assessment = await assessRestoreEvidenceBytes({
      reportBytes: bytes,
      binding: validBinding(bytes),
      now: NOW,
    });
    assert.equal(assessment.status, "STRUCTURE_INVALID", objectKey);
    assert.ok(
      assessment.problems.includes("RESTORE_REPORT_OBJECT_PAIR_INVALID"),
      `${objectKey}: ${assessment.problems.join(",")}`,
    );
  }
});

test("the file reader is capped before allocation and has no unbounded readFile", async (t) => {
  const directory = await temporaryDirectory(t);
  const oversizedPath = join(directory, "oversized-report.json");
  await writeFile(oversizedPath, Buffer.alloc(256 * 1024 + 1, 0x20));

  await assert.rejects(
    assessRestoreEvidenceFile({
      reportPath: oversizedPath,
      binding: {},
      now: NOW,
    }),
    { code: "RESTORE_REPORT_SIZE_INVALID" },
  );

  const source = await readFile(
    new URL("../src/restore-evidence.mjs", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /handle\.readFile/u);
  assert.match(source, /Buffer\.allocUnsafe\(declaredSize\)/u);
  assert.match(source, /Math\.min\(READ_CHUNK_BYTES, declaredSize - offset\)/u);
});

test(
  "growth after stat is detected while every read stays inside the 64 KiB cap",
  { concurrency: false },
  async (t) => {
    const directory = await temporaryDirectory(t);
    const reportPath = join(directory, "growing-report.json");
    await writeFile(reportPath, Buffer.alloc(128 * 1024, 0x20));

    const probe = await open(reportPath, "r");
    const prototype = Object.getPrototypeOf(probe);
    const originalDescriptor = Object.getOwnPropertyDescriptor(
      prototype,
      "read",
    );
    await probe.close();
    assert.ok(originalDescriptor?.value);

    let grew = false;
    let largestRead = 0;
    Object.defineProperty(prototype, "read", {
      ...originalDescriptor,
      value: async function boundedGrowthProbe(
        buffer,
        offset,
        length,
        position,
      ) {
        largestRead = Math.max(largestRead, length);
        const result = await originalDescriptor.value.call(
          this,
          buffer,
          offset,
          length,
          position,
        );
        if (!grew) {
          grew = true;
          await appendFile(reportPath, Buffer.from("x"));
        }
        return result;
      },
    });

    try {
      await assert.rejects(
        readStableEvidenceFile(reportPath, {
          kind: "RESTORE_REPORT",
          maximumBytes: 256 * 1024,
        }),
        { code: "RESTORE_REPORT_CHANGED_DURING_READ" },
      );
    } finally {
      Object.defineProperty(prototype, "read", originalDescriptor);
    }
    assert.equal(grew, true);
    assert.ok(largestRead > 0 && largestRead <= 64 * 1024);
  },
);

test("parent directory junctions and symlinks are rejected before reading", async (t) => {
  const directory = await temporaryDirectory(t);
  const realDirectory = join(directory, "real");
  const linkedDirectory = join(directory, "linked");
  await mkdir(realDirectory);
  await writeFile(join(realDirectory, "report.json"), encode(validReport()));
  await symlink(
    realDirectory,
    linkedDirectory,
    process.platform === "win32" ? "junction" : "dir",
  );

  await assert.rejects(
    readStableEvidenceFile(join(linkedDirectory, "report.json"), {
      kind: "PARENT_JUNCTION",
    }),
    { code: "PARENT_JUNCTION_SYMLINK_FORBIDDEN" },
  );
});

test("an opaque receipt without a trusted verifier remains unverified", async () => {
  const reportBytes = encode(validReport());
  const assessment = await assessRestoreEvidenceBytes({
    reportBytes,
    binding: validBinding(reportBytes),
    receiptBytes: Buffer.from("opaque external receipt"),
    now: NOW,
  });
  assert.equal(assessment.status, "STRUCTURE_VALID");
  assert.equal(
    assessment.externalEvidenceAttestation,
    "ATTESTATION_UNVERIFIED",
  );
  assert.deepEqual(assessment.attestationProblems, [
    "EXTERNAL_RECEIPT_VERIFIER_MISSING",
  ]);
});

test("only separately verified receipt claims bound to the exact report elevate attestation", async () => {
  const report = validReport();
  const reportBytes = encode(report);
  const binding = validBinding(reportBytes);
  const receiptBytes = Buffer.from("receipt bytes owned by external verifier");
  let observedReceipt;
  let observedContext;

  const assessment = await assessRestoreEvidenceBytes({
    reportBytes,
    binding,
    receiptBytes,
    now: NOW,
    verifyExternalReceipt: async (receipt, context) => {
      observedReceipt = receipt;
      observedContext = context;
      return verifiedClaims(context);
    },
  });

  assert.deepEqual(observedReceipt, receiptBytes);
  assert.ok(Object.isFrozen(observedContext));
  assert.equal(observedContext.reportSha256, sha256(reportBytes));
  assert.equal(observedContext.backupStartedAt, report.backupStartedAt);
  assert.equal(observedContext.backupFinishedAt, report.backupFinishedAt);
  assert.equal(
    observedContext.dataRestoreStartedAt,
    report.dataRestoreStartedAt,
  );
  assert.equal(
    observedContext.recipientFingerprint,
    report.recipientFingerprint,
  );
  assert.equal(observedContext.plaintextBytes, report.plaintextBytes);
  assert.equal(observedContext.encryptedBytes, report.encryptedBytes);
  assert.equal(observedContext.manifestSha256, report.manifestSha256);
  assert.equal(observedContext.storageAuthority, report.storageAuthority);
  assert.equal(assessment.status, "STRUCTURE_VALID");
  assert.equal(assessment.externalEvidenceAttestation, "ATTESTATION_VERIFIED");
  assert.equal(assessment.receipt.sha256, sha256(receiptBytes));
  assert.equal(assessment.releaseDecision, "NO_GO");
  assert.deepEqual(assessment.attestationProblems, []);
});

test("a verifier boolean or claims for another report cannot elevate attestation", async () => {
  const reportBytes = encode(validReport());
  const binding = validBinding(reportBytes);
  const receiptBytes = Buffer.from("external receipt");

  const booleanAssessment = await assessRestoreEvidenceBytes({
    reportBytes,
    binding,
    receiptBytes,
    now: NOW,
    verifyExternalReceipt: async () => true,
  });
  assert.equal(
    booleanAssessment.externalEvidenceAttestation,
    "ATTESTATION_UNVERIFIED",
  );
  assert.ok(
    booleanAssessment.attestationProblems.includes(
      "EXTERNAL_RECEIPT_CLAIMS_INVALID",
    ),
  );

  const wrongClaimsAssessment = await assessRestoreEvidenceBytes({
    reportBytes,
    binding,
    receiptBytes,
    now: NOW,
    verifyExternalReceipt: async (_receipt, context) => ({
      ...verifiedClaims(context),
      candidateSha: "fedcba9876543210fedcba9876543210fedcba98",
    }),
  });
  assert.equal(
    wrongClaimsAssessment.externalEvidenceAttestation,
    "ATTESTATION_UNVERIFIED",
  );
  assert.ok(
    wrongClaimsAssessment.attestationProblems.includes(
      "EXTERNAL_RECEIPT_BINDING_MISMATCH:candidateSha",
    ),
  );
});

test("receipt identity, time and bound size/fingerprint claims are primitive and exact", async () => {
  const reportBytes = encode(validReport());
  const binding = validBinding(reportBytes);
  const receiptBytes = Buffer.from("externally authenticated receipt");
  const cases = [
    [
      (context) => ({ ...verifiedClaims(context), schemaVersion: "2" }),
      "EXTERNAL_RECEIPT_CLAIMS_INVALID",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        receiptId: ["restore-receipt-20260812-001"],
      }),
      "EXTERNAL_RECEIPT_ID_INVALID",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        issuer: ["external-control-plane"],
      }),
      "EXTERNAL_RECEIPT_ISSUER_INVALID",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        receiptId: "receipt-safe",
        issuer: "TOP_SECRET_RECEIPT_ISSUER",
      }),
      "EXTERNAL_RECEIPT_ISSUER_INVALID",
      "TOP_SECRET_RECEIPT_ISSUER",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        verifiedAt: new Date("2026-08-12T07:31:00.000Z"),
      }),
      "EXTERNAL_RECEIPT_TIMELINE_INVALID",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        recipientFingerprint: `sha256:${"9".repeat(24)}`,
      }),
      "EXTERNAL_RECEIPT_BINDING_MISMATCH:recipientFingerprint",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        plaintextBytes: context.plaintextBytes + 1,
      }),
      "EXTERNAL_RECEIPT_BINDING_MISMATCH:plaintextBytes",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        encryptedBytes: context.encryptedBytes + 1,
      }),
      "EXTERNAL_RECEIPT_BINDING_MISMATCH:encryptedBytes",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        dataRestoreStartedAt: "2026-08-12T07:10:01.000Z",
      }),
      "EXTERNAL_RECEIPT_BINDING_MISMATCH:dataRestoreStartedAt",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        manifestSha256: "8".repeat(64),
      }),
      "EXTERNAL_RECEIPT_BINDING_MISMATCH:manifestSha256",
    ],
    [
      (context) => ({
        ...verifiedClaims(context),
        storageAuthority: `sha256:${"9".repeat(64)}`,
      }),
      "EXTERNAL_RECEIPT_BINDING_MISMATCH:storageAuthority",
    ],
  ];

  for (const [claims, expectedProblem, forbidden] of cases) {
    const assessment = await assessRestoreEvidenceBytes({
      reportBytes,
      binding,
      receiptBytes,
      now: NOW,
      verifyExternalReceipt: async (_receipt, context) => claims(context),
    });
    assert.equal(
      assessment.externalEvidenceAttestation,
      "ATTESTATION_UNVERIFIED",
    );
    assert.ok(
      assessment.attestationProblems.includes(expectedProblem),
      assessment.attestationProblems.join(","),
    );
    assert.equal(assessment.receipt, null);
    if (forbidden) {
      assert.doesNotMatch(
        JSON.stringify(assessment),
        new RegExp(forbidden, "u"),
      );
    }
    assert.equal(assessment.releaseDecision, "NO_GO");
  }
});

test("CLI is deliberately non-zero while it can only prove local structure", async (t) => {
  const directory = await temporaryDirectory(t);
  const report = freshReportForClock(new Date());
  const reportBytes = encode(report);
  const reportPath = join(directory, "restore-report.json");
  const bindingPath = join(directory, "restore-binding.json");
  await writeFile(reportPath, reportBytes);
  await writeFile(bindingPath, encode(validBinding(reportBytes)));

  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL("../src/restore-evidence-cli.mjs", import.meta.url),
      ),
      "--report",
      reportPath,
      "--binding",
      bindingPath,
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 2, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, "STRUCTURE_VALID");
  assert.equal(output.externalEvidenceAttestation, "ATTESTATION_UNVERIFIED");
  assert.equal(output.releaseDecision, "NO_GO");
  assert.doesNotMatch(result.stdout, /plaintextSha256|encryptedSha256/u);

  await writeFile(
    bindingPath,
    Buffer.concat([encode(validBinding(reportBytes)), Buffer.from("\n")]),
  );
  const ambiguousBinding = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL("../src/restore-evidence-cli.mjs", import.meta.url),
      ),
      "--report",
      reportPath,
      "--binding",
      bindingPath,
    ],
    { encoding: "utf8" },
  );
  assert.equal(ambiguousBinding.status, 1);
  assert.deepEqual(JSON.parse(ambiguousBinding.stderr), {
    status: "STRUCTURE_INVALID",
    externalEvidenceAttestation: "ATTESTATION_UNVERIFIED",
    releaseDecision: "NO_GO",
    code: "RESTORE_BINDING_ENCODING_NON_CANONICAL",
  });
  assert.doesNotMatch(ambiguousBinding.stderr, /node:internal|at file:|tmp/u);
});

test("CLI rejects and never echoes a phone hidden in nested sentinels", async (t) => {
  const directory = await temporaryDirectory(t);
  const secret = "5511999999999";
  const report = freshReportForClock(new Date());
  report.sentinels.payments = secret;
  const reportBytes = encode(report);
  const reportPath = join(directory, "restore-report-secret.json");
  const bindingPath = join(directory, "restore-binding-secret.json");
  await writeFile(reportPath, reportBytes);
  await writeFile(bindingPath, encode(validBinding(reportBytes)));

  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL("../src/restore-evidence-cli.mjs", import.meta.url),
      ),
      "--report",
      reportPath,
      "--binding",
      bindingPath,
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 2, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, "STRUCTURE_INVALID");
  assert.equal(output.externalEvidenceAttestation, "ATTESTATION_UNVERIFIED");
  assert.equal(output.releaseDecision, "NO_GO");
  assert.ok(output.problems.includes("RESTORE_REPORT_PII_OR_SECRET_RISK"));
  assert.deepEqual(Object.keys(output.report), ["sha256", "bytes"]);
  assert.equal(output.report.sha256, sha256(reportBytes));
  assert.equal(output.report.bytes, reportBytes.byteLength);
  assert.doesNotMatch(result.stdout, new RegExp(secret, "u"));
  assert.doesNotMatch(
    result.stdout,
    /candidateSha|migration|drillId|backupId|backupStartedAt|dataRestoreStartedAt|finishedAt/u,
  );
});

test("allowed tool-version text is scanned for secrets without echoing bytes", async (t) => {
  const directory = await temporaryDirectory(t);
  const secret = "TOP_SECRET_PG_VERSION_DO_NOT_LOG";
  const report = freshReportForClock(new Date());
  report.postgresServerVersion = `PostgreSQL 18.4 (Bearer ${secret})`;
  const reportBytes = encode(report);
  const binding = validBinding(reportBytes);
  const assessment = await assessRestoreEvidenceBytes({
    reportBytes,
    binding,
    now: new Date(),
  });
  assert.equal(assessment.status, "STRUCTURE_INVALID");
  assert.ok(assessment.problems.includes("RESTORE_REPORT_PII_OR_SECRET_RISK"));
  assert.equal(
    assessment.problems.includes(
      "RESTORE_REPORT_TOOL_VERSION_INVALID:postgresServerVersion",
    ),
    false,
  );

  const reportPath = join(directory, "restore-report-version-secret.json");
  const bindingPath = join(directory, "restore-binding-version-secret.json");
  await writeFile(reportPath, reportBytes);
  await writeFile(bindingPath, encode(binding));
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL("../src/restore-evidence-cli.mjs", import.meta.url),
      ),
      "--report",
      reportPath,
      "--binding",
      bindingPath,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 2, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, "STRUCTURE_INVALID");
  assert.ok(output.problems.includes("RESTORE_REPORT_PII_OR_SECRET_RISK"));
  assert.doesNotMatch(result.stdout, new RegExp(secret, "u"));
  assert.equal(result.stdout.includes(reportPath), false);
});

function validReport() {
  return {
    schemaVersion: 2,
    status: "VERIFIED",
    drillId: DRILL_ID,
    backupId: BACKUP_ID,
    environment: "production",
    manifestKey: MANIFEST_KEY,
    manifestSha256: "f".repeat(64),
    storageAuthority: `sha256:${"0".repeat(64)}`,
    objectKey: OBJECT_KEY,
    backupStartedAt: "2026-08-12T06:15:00.000Z",
    backupFinishedAt: "2026-08-12T06:15:00.000Z",
    gitSha: CANDIDATE_SHA,
    migration: MIGRATION,
    postgresServerVersion: "PostgreSQL 18.4",
    pgDumpVersion: "pg_dump (PostgreSQL) 18.6",
    recipientFingerprint: `sha256:${"a".repeat(24)}`,
    plaintextBytes: 1_234_567,
    encryptedBytes: 1_234_789,
    plaintextSha256: "b".repeat(64),
    encryptedSha256: "c".repeat(64),
    startedAt: "2026-08-12T07:00:00.000Z",
    dataRestoreStartedAt: "2026-08-12T07:10:00.000Z",
    dataRestoredAt: "2026-08-12T07:20:00.000Z",
    verifiedAt: "2026-08-12T07:30:00.000Z",
    finishedAt: "2026-08-12T07:30:00.000Z",
    rpoHours: 0.75,
    dataRestoreSeconds: 600,
    rtoSeconds: 1_800,
    totalDrillSeconds: 1_800,
    restoreListEntries: 42,
    sentinels: {
      migrations: "178",
      tenants: "2",
      users: "7",
      orders: "31",
      bills: "29",
      payments: "18",
      cashRegisters: "4",
      stockMovements: "63",
      outboxEvents: "5",
      auditLogs: "91",
    },
    migrationsMatch: true,
    sentinelsMatch: true,
    financialCatalogSha256: "d".repeat(64),
    financialFingerprintSha256: "e".repeat(64),
    financialMetricsCompared: 14,
    financialFingerprintMatch: true,
  };
}

function validBinding(reportBytes) {
  const report = JSON.parse(reportBytes.toString("utf8"));
  return {
    schemaVersion: 2,
    reportSha256: sha256(reportBytes),
    candidateSha: report.gitSha,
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
  };
}

function verifiedClaims(context) {
  return {
    schemaVersion: 2,
    status: "VERIFIED",
    receiptId: "restore-receipt-20260812-001",
    issuer: "external-control-plane",
    verifiedAt: "2026-08-12T07:31:00.000Z",
    ...context,
  };
}

function withBackupWindow(report, backupStartedAt, backupFinishedAt) {
  report.backupStartedAt = backupStartedAt;
  report.backupFinishedAt = backupFinishedAt;
  const instant = new Date(backupStartedAt);
  const iso = instant.toISOString();
  const timestamp = iso.replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
  const yearMonth = iso.slice(0, 7).replace("-", "/");
  report.objectKey =
    `mawall-${report.environment}/daily/${yearMonth}/${timestamp}_` +
    `${report.gitSha}_${report.backupId}.dump.age`;
  report.manifestKey = report.objectKey.replace(
    /\.dump\.age$/u,
    ".manifest.json",
  );
  return report;
}

function freshReportForClock(now) {
  const report = validReport();
  const finishedAt = new Date(now.getTime() - 60_000);
  const startedAt = new Date(finishedAt.getTime() - 1_800_000);
  const backupFinishedAt = new Date(startedAt.getTime() - 2_700_000);
  const backupStartedAt = new Date(backupFinishedAt.getTime() - 60_000);
  report.startedAt = startedAt.toISOString();
  report.dataRestoreStartedAt = new Date(
    startedAt.getTime() + 600_000,
  ).toISOString();
  report.dataRestoredAt = new Date(
    startedAt.getTime() + 1_200_000,
  ).toISOString();
  report.verifiedAt = finishedAt.toISOString();
  report.finishedAt = finishedAt.toISOString();
  report.rpoHours = 0.75;
  return withBackupWindow(
    report,
    backupStartedAt.toISOString(),
    backupFinishedAt.toISOString(),
  );
}

function encode(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function temporaryDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), "mawall-restore-evidence-"));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}
