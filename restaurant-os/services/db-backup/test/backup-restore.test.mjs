import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { applyRetention, executeBackup, executeRestore } from "../src/core.mjs";
import { backupConfig, FakeAdapter, restoreConfig } from "./fake-adapter.mjs";

const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const DRILL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const FIRST_OF_MONTH_SUNDAY = new Date("2026-11-01T06:15:00.000Z");

test("dump -> age -> upload -> HEAD -> manifest, R2 copy, download and verified restore", async () => {
  const adapter = new FakeAdapter();
  const result = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(FIRST_OF_MONTH_SUNDAY),
    createId: () => BACKUP_ID,
  });

  assert.equal(result.status, "COMMITTED");
  assert.deepEqual(result.promoted, ["weekly", "monthly"]);
  assert.deepEqual(adapter.dumpCall, {
    format: "custom",
    noOwner: true,
    noPrivileges: true,
    snapshotId: "00000003-0000001B-1",
  });
  const dailyManifest = adapter.objects.get(result.manifestKey).json;
  assert.equal(dailyManifest.status, "COMMITTED");
  assert.equal(dailyManifest.restoreListEntries, 42);
  assert.deepEqual(dailyManifest.sentinels, adapter.sentinels);
  assert.equal(dailyManifest.plaintextSha256.length, 64);
  assert.equal(dailyManifest.encryptedSha256.length, 64);
  assert.equal(adapter.temporaryDirectories.size, 0);

  const ciphertextPut = adapter.operations.findIndex((value) =>
    value.startsWith("put:file:"),
  );
  const ciphertextHead = adapter.operations.findIndex((value) =>
    value.startsWith("head:mawall-production/daily/"),
  );
  const manifestPut = adapter.operations.findIndex((value) =>
    value.startsWith("put:json:mawall-production/daily/"),
  );
  assert.ok(ciphertextPut >= 0 && ciphertextPut < ciphertextHead);
  assert.ok(ciphertextHead < manifestPut, "manifest must be the commit marker");

  const report = await executeRestore({
    config: restoreConfig(),
    adapter,
    manifestKey: result.manifestKey,
    clock: () => new Date("2026-11-01T07:00:00.000Z"),
    createId: () => DRILL_ID,
  });
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.status, "VERIFIED");
  assert.equal(report.backupId, BACKUP_ID);
  assert.equal(report.backupStartedAt, FIRST_OF_MONTH_SUNDAY.toISOString());
  assert.equal(report.backupFinishedAt, FIRST_OF_MONTH_SUNDAY.toISOString());
  assert.equal(
    report.manifestSha256,
    createHash("sha256")
      .update(adapter.objects.get(result.manifestKey).body)
      .digest("hex"),
  );
  assert.match(report.storageAuthority, /^sha256:[a-f0-9]{64}$/u);
  assert.equal(report.dataRestoreStartedAt, "2026-11-01T07:00:00.000Z");
  assert.equal(report.migrationsMatch, true);
  assert.equal(report.sentinelsMatch, true);
  assert.equal(report.financialFingerprintMatch, true);
  assert.ok(report.financialMetricsCompared > 0);
  assert.equal(report.rpoHours, 0.75);
  assert.deepEqual(adapter.restoreCall, {
    exitOnError: true,
    singleTransaction: true,
    noOwner: true,
    noPrivileges: true,
  });
  assert.equal(adapter.temporaryDirectories.size, 0);
});

test("truncated dump fails closed, alerts, skips upload/retention and preserves previous valid backup", async () => {
  const adapter = new FakeAdapter({ dumpSize: 128 });
  adapter.objects.set("mawall-production/daily/2026/10/old.dump.age", {
    body: Buffer.from("previous-valid-ciphertext"),
    metadata: {},
  });
  adapter.objects.set("mawall-production/daily/2026/10/old.manifest.json", {
    body: Buffer.from("{}"),
    json: { status: "previous-valid" },
    metadata: {},
  });

  await assert.rejects(
    executeBackup({
      config: backupConfig(),
      adapter,
      clock: () => new Date("2026-08-12T06:15:00.000Z"),
      createId: () => BACKUP_ID,
    }),
    { code: "DUMP_TOO_SMALL" },
  );
  assert.equal(adapter.alerts.length, 1);
  assert.ok(
    adapter.objects.has("mawall-production/daily/2026/10/old.dump.age"),
  );
  assert.ok(
    adapter.objects.has("mawall-production/daily/2026/10/old.manifest.json"),
  );
  assert.equal(
    adapter.operations.some((value) => value.startsWith("delete:")),
    false,
  );
  assert.equal(adapter.temporaryDirectories.size, 0);
});

test("checksum/HEAD mismatch never publishes a manifest", async () => {
  const adapter = new FakeAdapter({ headMetadataMismatch: true });
  await assert.rejects(
    executeBackup({
      config: backupConfig(),
      adapter,
      clock: () => new Date("2026-08-12T06:15:00.000Z"),
      createId: () => BACKUP_ID,
    }),
    { code: "STORAGE_HEAD_MISMATCH" },
  );
  assert.equal(
    [...adapter.objects.keys()].some((key) => key.endsWith(".manifest.json")),
    false,
  );
  assert.equal(adapter.alerts[0].code, "STORAGE_HEAD_MISMATCH");
});

test("invalid R2 token returns non-zero semantics without leaking provider detail", async () => {
  const adapter = new FakeAdapter({ failPutFile: true });
  await assert.rejects(
    executeBackup({
      config: backupConfig(),
      adapter,
      clock: () => new Date("2026-08-12T06:15:00.000Z"),
      createId: () => BACKUP_ID,
    }),
    { code: "STORAGE_UPLOAD_FAILED" },
  );
  const serialized = JSON.stringify({
    events: adapter.events,
    alerts: adapter.alerts,
  });
  assert.equal(serialized.includes("test-secret-key"), false);
  assert.equal(serialized.includes("InvalidAccessKeyId"), false);
  assert.equal(adapter.alerts.length, 1);
});

test("concurrent execution is refused before pg_dump", async () => {
  const adapter = new FakeAdapter({ lockBusy: true });
  await assert.rejects(
    executeBackup({
      config: backupConfig(),
      adapter,
      createId: () => BACKUP_ID,
    }),
    { code: "BACKUP_ALREADY_RUNNING" },
  );
  assert.equal(adapter.dumpCall, null);
  assert.equal(adapter.alerts.length, 1);
});

test("wrong age key fails before pg_restore and cleans plaintext workspace", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date("2026-08-12T06:15:00.000Z"),
    createId: () => BACKUP_ID,
  });
  adapter.options.failDecrypt = true;
  await assert.rejects(
    executeRestore({
      config: restoreConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      createId: () => DRILL_ID,
    }),
    { code: "AGE_DECRYPT_FAILED" },
  );
  assert.equal(adapter.restoreCall, null);
  assert.equal(adapter.temporaryDirectories.size, 0);
  assert.equal(adapter.alerts.at(-1).operation, "restore");
});

test("ciphertext corruption is detected before decrypt", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date("2026-08-12T06:15:00.000Z"),
    createId: () => BACKUP_ID,
  });
  adapter.options.corruptCiphertextDownload = true;
  await assert.rejects(
    executeRestore({
      config: restoreConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      createId: () => DRILL_ID,
    }),
    { code: "CIPHERTEXT_CHECKSUM_MISMATCH" },
  );
  assert.equal(adapter.operations.includes("age:decrypt"), false);
});

test("plaintext checksum corruption is detected before database restore", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date("2026-08-12T06:15:00.000Z"),
    createId: () => BACKUP_ID,
  });
  adapter.options.corruptPlaintext = true;
  await assert.rejects(
    executeRestore({
      config: restoreConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      createId: () => DRILL_ID,
    }),
    { code: "PLAINTEXT_CHECKSUM_MISMATCH" },
  );
  assert.equal(adapter.restoreCall, null);
});

test("retention never removes its only valid committed backup", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date("2026-08-12T06:15:00.000Z"),
    createId: () => BACKUP_ID,
  });
  const before = new Set(adapter.objects.keys());
  const result = await applyRetention({
    retentionClass: "daily",
    limit: 1,
    config: backupConfig(),
    adapter,
  });
  assert.deepEqual(result, { deleted: 0, deferredByLock: 0, valid: 1 });
  assert.deepEqual(new Set(adapter.objects.keys()), before);
  assert.ok(adapter.objects.has(backup.manifestKey));
});

test("daily retention preserves the seven-copy floor and waits for lock plus grace", async () => {
  const adapter = new FakeAdapter();
  const manifestKeys = [];
  for (let day = 1; day <= 9; day += 1) {
    const suffix = String(day).padStart(2, "0");
    const result = await executeBackup({
      config: backupConfig(),
      adapter,
      clock: () => new Date(`2026-08-${suffix}T06:15:00.000Z`),
      createId: () => `11111111-2222-4333-8444-5555555555${suffix}`,
    });
    manifestKeys.push(result.manifestKey);
  }
  const dailyManifests = [...adapter.objects.keys()].filter(
    (key) =>
      key.startsWith("mawall-production/daily/") &&
      key.endsWith(".manifest.json"),
  );
  const dailyCiphertexts = [...adapter.objects.keys()].filter(
    (key) =>
      key.startsWith("mawall-production/daily/") && key.endsWith(".dump.age"),
  );
  assert.equal(dailyManifests.length, 8);
  assert.equal(dailyCiphertexts.length, 8);
  assert.equal(adapter.objects.has(manifestKeys[0]), false);
  assert.equal(adapter.objects.has(manifestKeys.at(-1)), true);
});

test("backup binds pg_dump, sentinels and money to one exported snapshot", async () => {
  const adapter = new FakeAdapter();
  await executeBackup({
    config: backupConfig(),
    adapter,
    createId: () => BACKUP_ID,
  });
  assert.ok(
    adapter.operations.indexOf("snapshot:acquire") <
      adapter.operations.indexOf("pg_dump"),
  );
  assert.ok(
    adapter.operations.indexOf("pg_dump") <
      adapter.operations.indexOf("snapshot:release"),
  );
  assert.equal(adapter.dumpCall.snapshotId, "00000003-0000001B-1");
});

test("financial value corruption with identical row counts fails restore", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    createId: () => BACKUP_ID,
  });
  adapter.options.restoredFinancialFingerprint = structuredClone(
    adapter.financialFingerprint,
  );
  adapter.options.restoredFinancialFingerprint.tables.Bill.sum_totalCents =
    "987653";
  await assert.rejects(
    executeRestore({
      config: restoreConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      createId: () => DRILL_ID,
    }),
    { code: "FINANCIAL_FINGERPRINT_MISMATCH" },
  );
});

test("cleanup failure is explicit even when another backup step already failed", async () => {
  const adapter = new FakeAdapter({ dumpSize: 128, failCleanup: true });
  await assert.rejects(
    executeBackup({
      config: backupConfig(),
      adapter,
      createId: () => BACKUP_ID,
    }),
    { code: "OPERATION_CLEANUP_INCOMPLETE" },
  );
  assert.equal(adapter.alerts[0].code, "OPERATION_CLEANUP_INCOMPLETE");
});

test("manifest rejects unexpected fields and backup omits an absent deployment id", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig({ deploymentId: null }),
    adapter,
    createId: () => BACKUP_ID,
  });
  const stored = adapter.objects.get(backup.manifestKey);
  assert.equal(Object.hasOwn(stored.json, "deploymentId"), false);
  stored.json.DATABASE_URL = "postgresql://forbidden";
  stored.body = Buffer.from(`${JSON.stringify(stored.json)}\n`);
  await assert.rejects(
    executeRestore({
      config: restoreConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      createId: () => DRILL_ID,
    }),
    { code: "MANIFEST_INVALID" },
  );
  assert.equal(
    JSON.stringify({ events: adapter.events, alerts: adapter.alerts }).includes(
      "postgresql://forbidden",
    ),
    false,
  );
});
