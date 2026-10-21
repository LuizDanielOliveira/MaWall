import assert from "node:assert/strict";
import test from "node:test";
import { assessLocalRecoveryEvidence } from "../lib/local-recovery-evidence.mjs";
import {
  assessProductionEvidence,
  restoreCoverageVerdict,
} from "../check-recovery-readiness.mjs";

const now = Date.parse("2026-10-21T12:00:00Z");
const schema = {
  migrationCount: 333,
  migrationHead: "20261021120000_fiscal",
  schemaFingerprint: "sha256:1234567890abcdef",
  datamodelFingerprint: `sha256:${"c".repeat(64)}`,
};
function fixture() {
  const sha = "a".repeat(40);
  return [
    {
      file: "evidence/recovery-schema333-local-summary.json",
      data: {
        scope: "LOCAL_SCHEMA_RECOVERY_DRILL_FILESYSTEM_OBJECT_STORE",
        status: "VERIFIED",
        currentSha: sha,
        finishedAt: "2026-10-21T11:00:00Z",
        artifacts: [{ role: "current", sourceSha: sha, schema: { ...schema } }],
        backups: { current: { backupId: "backup-1" } },
        restores: { current: { backupId: "backup-1" } },
        verify: {
          deep: {
            status: "VERIFIED",
            depth: "plaintext",
            backupId: "backup-1",
          },
        },
        smokes: {
          "current-restore-current-code": {
            status: "VERIFIED",
            sourceSha: sha,
            databaseReadOnlyVerified: true,
            requests: [{ status: 200, expectedStatus: 200 }],
          },
        },
      },
    },
    {
      file: "evidence/recovery-schema333-local-restore.json",
      data: {
        status: "VERIFIED",
        environment: "staging",
        gitSha: sha,
        backupId: "backup-1",
        migrationsMatch: true,
        sentinelsMatch: true,
        financialFingerprintMatch: true,
        financialMetricsCompared: 300,
        sentinels: { migrations: "333" },
        rtoSeconds: 2.5,
      },
    },
  ];
}

test("a current-schema local drill counts as software recovery proof, never production evidence", () => {
  const docs = fixture();
  const local = assessLocalRecoveryEvidence(docs, schema, now).restore;
  assert.equal(local.counts, true);
  assert.equal(local.restoreDurationMs, 2500);
  assert.equal(
    restoreCoverageVerdict({
      migrationsInRepository: 333,
      localSchemaRestore: local,
    }).uncovered,
    0,
  );
  assert.equal(assessProductionEvidence(docs, now).restore, null);
  assert.notEqual(
    restoreCoverageVerdict({ migrationsInRepository: 333 }).failure,
    null,
  );
});

for (const [label, alter] of [
  [
    "all backup identifiers absent",
    (docs) => {
      delete docs[0].data.backups.current.backupId;
      delete docs[0].data.restores.current.backupId;
      delete docs[0].data.verify.deep.backupId;
      delete docs[1].data.backupId;
    },
  ],
  [
    "empty smoke request",
    (docs) => {
      docs[0].data.smokes["current-restore-current-code"].requests = [{}];
    },
  ],
  [
    "malformed smoke collection",
    (docs) => {
      docs[0].data.smokes["current-restore-current-code"].requests = "bad";
    },
  ],
  [
    "malformed artifact collection",
    (docs) => {
      docs[0].data.artifacts = {};
    },
  ],
  [
    "invalid financial metric count",
    (docs) => {
      docs[1].data.financialMetricsCompared = "300";
    },
  ],
  [
    "same count but different SQL/schema",
    (docs) => {
      docs[0].data.artifacts[0].schema.schemaFingerprint =
        "sha256:ffffffffffffffff";
    },
  ],
  [
    "future date",
    (docs) => {
      docs[0].data.finishedAt = "2026-10-22T00:00:00Z";
    },
  ],
  [
    "expired",
    (docs) => {
      docs[0].data.finishedAt = "2026-09-01T00:00:00Z";
    },
  ],
  [
    "unfinished drill",
    (docs) => {
      docs[0].data.status = "FAILED";
    },
  ],
  [
    "missing restore",
    (docs) => {
      docs.pop();
    },
  ],
  [
    "wrong backup",
    (docs) => {
      docs[1].data.backupId = "other";
    },
  ],
  [
    "wrong code",
    (docs) => {
      docs[1].data.gitSha = "b".repeat(40);
    },
  ],
  [
    "money mismatch",
    (docs) => {
      docs[1].data.financialFingerprintMatch = false;
    },
  ],
  [
    "only manifest verified",
    (docs) => {
      docs[0].data.verify.deep.depth = "manifest";
    },
  ],
  [
    "failed API smoke",
    (docs) => {
      docs[0].data.smokes["current-restore-current-code"].requests[0].status =
        500;
    },
  ],
]) {
  test(`rejects local recovery evidence: ${label}`, () => {
    const docs = fixture();
    alter(docs);
    const local = assessLocalRecoveryEvidence(docs, schema, now).restore;
    assert.equal(local.counts, false);
    assert.ok(local.reasons.length);
    assert.notEqual(
      restoreCoverageVerdict({
        migrationsInRepository: 333,
        localSchemaRestore: local,
      }).failure,
      null,
    );
  });
}

test("newer invalid attempt does not hide a valid proof for the same schema", () => {
  const docs = fixture();
  const invalid = structuredClone(docs[0]);
  invalid.file = "evidence/recovery-failed-summary.json";
  invalid.data.finishedAt = "2026-10-21T11:30:00Z";
  invalid.data.status = "FAILED";
  docs.push(invalid);
  assert.equal(
    assessLocalRecoveryEvidence(docs, schema, now).restore.file,
    docs[0].file,
  );
});
