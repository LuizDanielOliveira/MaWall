import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import {
  executeBackup,
  executeRestore,
  executeWatchdog,
} from "../../src/core.mjs";
import { createProcessAdapter } from "../../src/process-adapter.mjs";
import {
  disposableUrl,
  FIXTURE_SQL,
  psql,
  resetDatabase,
} from "./postgres-fixture.mjs";

const ENABLED = process.env.BKP_FULL_INTEGRATION === "1";
const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const DRILL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test(
  "real PostgreSQL -> age -> S3 -> restore round trip",
  { skip: ENABLED ? false : "set BKP_FULL_INTEGRATION=1 explicitly" },
  async () => {
    const sourceUrl = disposableUrl(
      process.env.BKP_TEST_SOURCE_DATABASE_URL,
      "BKP_TEST_SOURCE_DATABASE_URL",
    );
    const restoreUrl = disposableUrl(
      process.env.BKP_TEST_RESTORE_DATABASE_URL,
      "BKP_TEST_RESTORE_DATABASE_URL",
    );
    assert.notEqual(sourceUrl, restoreUrl, "source and restore must differ");

    const storage = disposableStorage(process.env);
    const realAdapter = createProcessAdapter();
    const alerts = [];
    const adapter = {
      ...realAdapter,
      async sendAlert({ payload }) {
        alerts.push(structuredClone(payload));
      },
    };
    let keyDirectory = null;
    let bucketCreated = false;
    const oldUmask = process.umask(0o077);
    try {
      await resetDatabase(sourceUrl, "reset full source");
      await resetDatabase(restoreUrl, "reset full restore");
      await importFixture(sourceUrl);

      await aws(storage, ["create-bucket", "--bucket", storage.bucket]);
      bucketCreated = true;

      keyDirectory = await mkdtemp(
        join(tmpdir(), "mawall-backup-integration-key-"),
      );
      await chmod(keyDirectory, 0o700);
      const identityFile = join(keyDirectory, "identity.agekey");
      await runCommand("age-keygen", ["--output", identityFile]);
      await chmod(identityFile, 0o600);
      const recipient = (
        await runCommand("age-keygen", ["-y", identityFile])
      ).trim();
      assert.match(recipient, /^age1[0-9a-z]{20,}$/u);

      const common = {
        environment: "staging",
        objectRoot: "mawall-staging",
        maximumAgeHours: 30,
        manifestSchemaVersion: 1,
        storage,
        alert: {
          url: "https://alerts.example.invalid/backup",
          token: "integration-alert-token",
        },
      };
      const backup = await executeBackup({
        config: {
          ...common,
          timeoutSeconds: 120,
          databaseUrl: sourceUrl,
          ageRecipient: recipient,
          gitSha: "0123456789abcdef0123456789abcdef01234567",
          deploymentId: "minio-integration",
          retention: { daily: 7, weekly: 4, monthly: 3 },
          minimumPlaintextBytes: 512,
          minimumRestoreListEntries: 10,
        },
        adapter,
        clock: () => new Date("2026-11-01T06:15:00.000Z"),
        createId: () => BACKUP_ID,
      });
      assert.equal(backup.status, "COMMITTED");
      assert.deepEqual(backup.promoted, ["weekly", "monthly"]);

      const stored = await adapter.listObjects({
        storage,
        prefix: "mawall-staging/",
      });
      assert.equal(stored.length, 6);

      const report = await executeRestore({
        config: {
          ...common,
          timeoutSeconds: 300,
          restoreDatabaseUrl: restoreUrl,
          restoreDatabaseName: "mawall_bkp_test_restore",
          ageIdentityFile: identityFile,
          minimumRestoreListEntries: 10,
        },
        adapter,
        manifestKey: backup.manifestKey,
        clock: () => new Date("2026-11-01T07:00:00.000Z"),
        createId: () => DRILL_ID,
      });
      assert.equal(report.status, "VERIFIED");
      assert.equal(report.backupId, BACKUP_ID);
      assert.equal(report.financialFingerprintMatch, true);
      assert.equal(report.sentinelsMatch, true);
      assert.equal(report.rpoHours, 0.75);

      await assert.rejects(
        executeWatchdog({
          config: {
            ...common,
            timeoutSeconds: 60,
            storage: { ...storage, secretAccessKey: "invalid-test-secret" },
          },
          adapter,
          clock: () => new Date("2026-11-01T07:00:00.000Z"),
        }),
        { code: "STORAGE_LIST_FAILED" },
      );
      assert.equal(alerts.at(-1)?.operation, "watchdog");
    } finally {
      process.umask(oldUmask);
      await resetDatabase(sourceUrl, "cleanup full source").catch(() => {});
      await resetDatabase(restoreUrl, "cleanup full restore").catch(() => {});
      if (bucketCreated) {
        const objects = await adapter
          .listObjects({ storage, prefix: "" })
          .catch(() => []);
        for (const object of objects) {
          await adapter
            .deleteObject({ storage, key: object.key })
            .catch(() => {});
        }
        await aws(storage, ["delete-bucket", "--bucket", storage.bucket]).catch(
          () => {},
        );
      }
      if (keyDirectory) {
        await rm(keyDirectory, { force: true, recursive: true }).catch(
          () => {},
        );
      }
    }
  },
);

function disposableStorage(environment) {
  const endpoint = environment.BKP_TEST_S3_ENDPOINT;
  assert.ok(endpoint, "BKP_TEST_S3_ENDPOINT is required");
  const parsed = new URL(endpoint);
  assert.equal(parsed.protocol, "http:");
  assert.ok(new Set(["127.0.0.1", "localhost", "::1"]).has(parsed.hostname));
  const bucket = environment.BKP_TEST_S3_BUCKET;
  assert.match(bucket ?? "", /^mawall-bkp-test-[a-z0-9-]+$/u);
  return Object.freeze({
    endpoint: parsed.toString().replace(/\/$/u, ""),
    bucket,
    region: "us-east-1",
    accessKeyId: required(environment, "BKP_TEST_S3_ACCESS_KEY_ID"),
    secretAccessKey: required(environment, "BKP_TEST_S3_SECRET_ACCESS_KEY"),
  });
}

async function importFixture(databaseUrl) {
  await psql(databaseUrl, FIXTURE_SQL, "load full source fixture");
}

function aws(storage, args) {
  return runCommand(
    "aws",
    [
      "--endpoint-url",
      storage.endpoint,
      "--region",
      storage.region,
      "s3api",
      ...args,
      "--output",
      "json",
      "--no-cli-pager",
    ],
    {
      AWS_ACCESS_KEY_ID: storage.accessKeyId,
      AWS_SECRET_ACCESS_KEY: storage.secretAccessKey,
      AWS_DEFAULT_REGION: storage.region,
      AWS_EC2_METADATA_DISABLED: "true",
      AWS_PAGER: "",
    },
  );
}

function runCommand(command, args, extraEnvironment = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: process.env.LANG,
        ...extraEnvironment,
      },
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout, "utf8") > 64 * 1024) child.kill("SIGKILL");
    });
    child.once("error", () => rejectPromise(new Error(`${command} failed`)));
    child.once("exit", (code) => {
      if (code === 0) resolvePromise(stdout);
      else rejectPromise(new Error(`${command} exited with ${code ?? 1}`));
    });
  });
}

function required(environment, name) {
  const value = environment[name];
  assert.ok(
    typeof value === "string" && value.length > 0,
    `${name} is required`,
  );
  return value;
}
