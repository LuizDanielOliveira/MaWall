import assert from "node:assert/strict";
import test from "node:test";

import {
  readBackupConfig,
  readRestoreConfig,
  readWatchdogConfig,
} from "../src/config.mjs";
import { executeBackup, executeWatchdog } from "../src/core.mjs";
import { postgresEnvironment } from "../src/process-adapter.mjs";
import { backupConfig, FakeAdapter } from "./fake-adapter.mjs";

const ID = "11111111-2222-4333-8444-555555555555";

test("watchdog alerts and exits with failure when latest valid backup is older than 30h", async () => {
  const adapter = new FakeAdapter();
  await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date("2026-08-10T00:00:00.000Z"),
    createId: () => ID,
  });
  await assert.rejects(
    executeWatchdog({
      config: backupConfig(),
      adapter,
      clock: () => new Date("2026-08-11T07:00:00.000Z"),
    }),
    { code: "BACKUP_STALE" },
  );
  assert.equal(adapter.alerts.at(-1).operation, "watchdog");
  assert.equal(adapter.alerts.at(-1).code, "BACKUP_STALE");
});

test("watchdog accepts a recent committed daily manifest", async () => {
  const adapter = new FakeAdapter();
  await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date("2026-08-12T06:15:00.000Z"),
    createId: () => ID,
  });
  const status = await executeWatchdog({
    config: backupConfig(),
    adapter,
    clock: () => new Date("2026-08-12T07:15:00.000Z"),
  });
  assert.equal(status.status, "HEALTHY");
  assert.equal(status.ageHours, 1);
});

test("watchdog rejects a recent manifest whose ciphertext disappeared", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date("2026-08-12T06:15:00.000Z"),
    createId: () => ID,
  });
  adapter.objects.delete(backup.objectKey);
  await assert.rejects(
    executeWatchdog({
      config: backupConfig(),
      adapter,
      clock: () => new Date("2026-08-12T07:15:00.000Z"),
    }),
    { code: "STORAGE_HEAD_FAILED" },
  );
  assert.equal(adapter.alerts.at(-1).operation, "watchdog");
});

test("production backup config requires HTTPS, full SHA and rejects every private age key", () => {
  const environment = validEnvironment();
  const config = readBackupConfig(environment);
  assert.equal(config.timeoutSeconds, 900);
  assert.deepEqual(config.retention, { daily: 7, weekly: 4, monthly: 3 });

  assert.throws(
    () =>
      readBackupConfig({
        ...environment,
        BACKUP_AGE_IDENTITY_FILE: "/key.txt",
      }),
    { code: "AGE_PRIVATE_KEY_FORBIDDEN" },
  );
  assert.throws(
    () =>
      readBackupConfig({ ...environment, R2_ENDPOINT: "http://r2.invalid" }),
    { code: "R2_ENDPOINT_INVALID" },
  );
  assert.throws(
    () => readBackupConfig({ ...environment, RAILWAY_GIT_COMMIT_SHA: "short" }),
    { code: "RELEASE_SHA_REQUIRED" },
  );
  assert.throws(
    () => readBackupConfig({ ...environment, BACKUP_RETENTION_DAILY: "6" }),
    { code: "CONFIG_INTEGER_INVALID" },
  );
  assert.throws(
    () => readWatchdogConfig({ ...environment, BACKUP_MAX_AGE_HOURS: "31" }),
    { code: "CONFIG_INTEGER_INVALID" },
  );
  assert.throws(
    () =>
      readWatchdogConfig({
        ...environment,
        BACKUP_AGE_PRIVATE_KEY: "forbidden",
      }),
    { code: "AGE_PRIVATE_KEY_FORBIDDEN" },
  );
});

test("restore config requires an isolated explicitly confirmed target", () => {
  const environment = validEnvironment();
  delete environment.DATABASE_URL;
  delete environment.BACKUP_AGE_RECIPIENT;
  delete environment.RAILWAY_GIT_COMMIT_SHA;
  Object.assign(environment, {
    RESTORE_DATABASE_URL:
      "postgresql://restore@127.0.0.1:5432/mawall_restore_drill",
    RESTORE_CONFIRM_DATABASE: "mawall_restore_drill",
    BACKUP_AGE_IDENTITY_FILE:
      process.platform === "win32"
        ? "C:\\offline\\mawall-backup.agekey"
        : "/offline/mawall-backup.agekey",
  });
  const config = readRestoreConfig(environment);
  assert.equal(config.restoreDatabaseName, "mawall_restore_drill");
  assert.equal(config.timeoutSeconds, 3_600);

  assert.throws(
    () => readRestoreConfig({ ...environment, DATABASE_URL: "production" }),
    { code: "RESTORE_SOURCE_DATABASE_FORBIDDEN" },
  );
  assert.throws(
    () =>
      readRestoreConfig({
        ...environment,
        RESTORE_CONFIRM_DATABASE: "wrong_database",
      }),
    { code: "RESTORE_DATABASE_CONFIRMATION_MISMATCH" },
  );
  assert.throws(
    () =>
      readRestoreConfig({
        ...environment,
        RESTORE_DATABASE_URL:
          "postgresql://restore@127.0.0.1:5432/postgres",
        RESTORE_CONFIRM_DATABASE: "postgres",
      }),
    { code: "RESTORE_SYSTEM_DATABASE_FORBIDDEN" },
  );
});

test("PostgreSQL URL is split into libpq environment variables without a process-list secret", () => {
  const parsed = new URL(
    "postgresql://db.internal:6432/restaurant_os?schema=public&sslmode=require",
  );
  parsed.username = "backup@user";
  parsed.password = "s3cr:t";
  const url = parsed.toString();
  const environment = postgresEnvironment(url);
  assert.equal(environment.PGHOST, "db.internal");
  assert.equal(environment.PGPORT, "6432");
  assert.equal(environment.PGUSER, "backup@user");
  assert.equal(environment.PGPASSWORD, "s3cr:t");
  assert.equal(environment.PGDATABASE, "restaurant_os");
  assert.equal(environment.PGSSLMODE, "require");
  assert.equal(Object.values(environment).includes(url), false);
  assert.throws(
    () => postgresEnvironment(`${url}&options=-c%20search_path%3Devil`),
    { code: "DATABASE_URL_OPTION_UNSUPPORTED" },
  );
});

function validEnvironment() {
  return {
    DATABASE_URL: "postgresql://test@127.0.0.1:5432/source",
    R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
    R2_BUCKET: "mawall-backups",
    R2_ACCESS_KEY_ID: "access",
    R2_SECRET_ACCESS_KEY: "secret",
    BACKUP_ENVIRONMENT: "production",
    BACKUP_AGE_RECIPIENT:
      "age1recipient00000000000000000000000000000000000000000000000",
    BACKUP_ALERT_WEBHOOK_URL: "https://alerts.example.invalid/backup",
    BACKUP_ALERT_WEBHOOK_TOKEN: "token",
    RAILWAY_GIT_COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567",
  };
}
