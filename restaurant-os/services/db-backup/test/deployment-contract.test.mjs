import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

const adapterSource = await readFile(
  new URL("../src/process-adapter.mjs", import.meta.url),
  "utf8",
);
const dockerfile = await readFile(
  new URL("../../../deploy/railway/db-backup/Dockerfile", import.meta.url),
  "utf8",
);
const railway = JSON.parse(
  await readFile(
    new URL("../../../deploy/railway/db-backup/railway.json", import.meta.url),
    "utf8",
  ),
);
const watchdogDockerfile = await readFile(
  new URL(
    "../../../deploy/railway/db-backup-watchdog/Dockerfile",
    import.meta.url,
  ),
  "utf8",
);
const watchdogRailway = JSON.parse(
  await readFile(
    new URL(
      "../../../deploy/railway/db-backup-watchdog/railway.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const centralDeployGate = await readFile(
  new URL("../../../scripts/check-deploy-contract.mjs", import.meta.url),
  "utf8",
);
const releaseVerifier = await readFile(
  new URL("../../../scripts/release-verify.mjs", import.meta.url),
  "utf8",
);
const rootPackage = JSON.parse(
  await readFile(new URL("../../../package.json", import.meta.url), "utf8"),
);

test("real adapter encodes the mandatory dump and restore safety flags", () => {
  for (const flag of [
    "--format=${format}",
    "--no-owner",
    "--no-privileges",
    "--list",
    "--exit-on-error",
    "--single-transaction",
    "--snapshot=${snapshotId}",
  ]) {
    assert.match(adapterSource, new RegExp(escapeRegex(flag), "u"));
  }
  assert.match(adapterSource, /PGDATABASE/u);
  assert.doesNotMatch(adapterSource, /--serializable-deferrable/u);
  assert.doesNotMatch(adapterSource, /stderr\.trim/u);
});

test("watchdog is a separate hourly read-only-oriented cron", () => {
  assert.equal(watchdogRailway.deploy.cronSchedule, "45 * * * *");
  assert.equal(watchdogRailway.deploy.restartPolicyType, "NEVER");
  // Railway recusa maxRetries 0 (schema exige >= 1); com NEVER, ausente.
  assert.equal("restartPolicyMaxRetries" in watchdogRailway.deploy, false);
  assert.equal("healthcheckPath" in watchdogRailway.deploy, false);
  assert.equal(JSON.stringify(watchdogRailway).includes("domain"), false);
  assert.match(watchdogDockerfile, /CMD \["watchdog"\]/u);
  assert.match(watchdogDockerfile, /USER 10002:10002/u);
  assert.doesNotMatch(watchdogDockerfile, /\bage\b/u);
  assert.doesNotMatch(watchdogDockerfile, /postgres:16/u);
});

test("Railway contract is a domainless 06:15 UTC cron with Never restart", () => {
  assert.equal(railway.deploy.cronSchedule, "15 6 * * *");
  assert.equal(railway.deploy.restartPolicyType, "NEVER");
  // Railway recusa maxRetries 0 (schema exige >= 1); com NEVER, ausente.
  assert.equal("restartPolicyMaxRetries" in railway.deploy, false);
  assert.equal("healthcheckPath" in railway.deploy, false);
  assert.equal("startCommand" in railway.deploy, false);
  assert.equal(JSON.stringify(railway).includes("domain"), false);
});

test("container has PostgreSQL 16, age, AWS CLI, Node 22.23.1 and a non-root runtime", () => {
  assert.match(dockerfile, /node:22\.23\.1-bookworm-slim@sha256:[a-f0-9]{64}/u);
  assert.match(dockerfile, /postgres:16-bookworm@sha256:[a-f0-9]{64}/u);
  assert.match(dockerfile, /\bage\b/u);
  assert.match(dockerfile, /\bawscli\b/u);
  assert.match(dockerfile, /USER 10001:10001/u);
  assert.match(dockerfile, /HEALTHCHECK NONE/u);
  assert.match(
    watchdogDockerfile,
    /node:22\.23\.1-bookworm-slim@sha256:[a-f0-9]{64}/u,
  );
});

test("central release gates validate and build both continuity images", () => {
  assert.match(centralDeployGate, /validateBackupCronManifest/u);
  assert.match(centralDeployGate, /service: "db-backup"/u);
  assert.match(centralDeployGate, /service: "db-backup-watchdog"/u);
  assert.match(
    releaseVerifier,
    /build-backup-image[\s\S]*deploy\/railway\/db-backup\/Dockerfile/u,
  );
  assert.match(
    releaseVerifier,
    /build-backup-watchdog-image[\s\S]*deploy\/railway\/db-backup-watchdog\/Dockerfile/u,
  );
  assert.match(rootPackage.scripts["test:db-backup"], /backup-restore\.test/u);
  assert.match(
    rootPackage.scripts["test:db-backup"],
    /deployment-contract\.test/u,
  );
  assert.match(rootPackage.scripts["test:db-backup"], /watchdog-config\.test/u);
});

test("CLI fails with a sanitized non-zero result when required configuration is absent", () => {
  const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "backup"], {
    encoding: "utf8",
    env: {},
  });
  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stderr.trim());
  assert.equal(failure.event, "db_backup_cli_failed");
  assert.equal(failure.code, "CONFIG_REQUIRED");
  assert.equal("message" in failure, false);
  assert.equal("stack" in failure, false);
});

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
