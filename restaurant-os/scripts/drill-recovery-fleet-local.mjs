import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import {
  mkdtemp,
  readFile,
  writeFile,
  rm,
  access,
  readdir,
} from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve, dirname, join, delimiter, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readRestoreConfig } from "../services/db-backup/src/config.mjs";
import { executeRestore } from "../services/db-backup/src/core.mjs";
import {
  recipientFingerprint,
  validateManifest,
} from "../services/db-backup/src/manifest.mjs";
import {
  financialCatalogSha256,
  financialFingerprintSha256,
  compareFinancialFingerprints,
  manifestFinancialCatalogVersion,
} from "../services/db-backup/src/financial-fingerprint.mjs";
import { createProcessAdapter } from "../services/db-backup/src/process-adapter.mjs";
import {
  runProcess,
  childEnvironment,
  sourceFingerprint,
} from "./drill-restore-fixture.mjs";
import { schemaIdentity } from "./lib/schema-identity.mjs";
import { compiledIdentity } from "./drill-artifact-rollback-local.mjs";
import { runLocalFleetSmoke } from "./lib/recovery-fleet-local.mjs";
import {
  assertNativeBackupSelection,
  assertNoPendingMigrations,
} from "./lib/recovery-backup-selection.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "services/api/package.json"));
const {
  S3Client,
  HeadObjectCommand,
  GetObjectCommand,
} = require("@aws-sdk/client-s3");
const { Client } = require("pg");
const exec = promisify(execFile);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const safe = (error) =>
  /^[A-Z][A-Z0-9_]{1,80}$/.test(error?.code ?? "")
    ? error.code
    : /^[A-Z][A-Z0-9_]{1,80}$/.test(error?.message ?? "")
      ? error.message
      : "LOCAL_RESTORE_PROOF_FAILED";
const evidenceDir = join(root, "docs/releases/evidence");
const observed = JSON.parse(await readFile(process.argv[2], "utf8"));
const build = JSON.parse(await readFile(process.argv[3], "utf8"));
// O schema vem do manifesto lido E do artefato, que precisam concordar; ate
// 09/10/2026 o numero 256 estava escrito aqui e recusava backup de outro schema.
const { previous, migrationCount: schemaCount } = assertNativeBackupSelection({
  observed,
  build,
});
const outputStem = `recovery-schema${schemaCount}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const source = build.sourceExport;
const redisTools = process.argv[4];
const pgBin =
  "C:/Users/Luiz/.codex/worktrees/checkout-publico-20260922/MaWall/.tmp/restore-drill-20260922/postgresql-18.6/runtime/pgsql/bin";
const ageBin =
  "C:/Users/Luiz/AppData/Local/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Local/mawall-tools/age/age";
const key = "C:/Users/Luiz/Documents/mawall-backup-production.agekey";
const marker = randomUUID().replaceAll("-", "");
const summary = {
  schemaVersion: 1,
  scope: `PRODUCTION_BACKUP_SCHEMA${schemaCount}_RESTORED_TO_PRIVATE_LOOPBACK_PG18_API_REDIS_THREE_WORKER_LANES`,
  startedAt: new Date().toISOString(),
  sourceAccess: "R2 read only through existing watchdog credentials",
  projectId: observed.projectId,
  manifestKey: previous.manifestKey,
  manifestSha256: previous.manifestSha256,
  status: "STARTED",
  operations: {
    GET_MANIFEST: 0,
    GET_CIPHERTEXT: 0,
    HEAD: 0,
    WRITE_R2: 0,
    WRITE_RAILWAY: 0,
    CONNECT_SOURCE_DATABASE: 0,
    ALERT: 0,
  },
  applicationStarted: false,
  externalIntegrationsStarted: false,
  cleanup: {},
  notProven: [
    "RAILWAY_VOLUME_RECOVERY",
    "EXTERNAL_PAYMENT_OR_NOTIFICATION_REPLAY",
    "KAFKA_RECOVERY",
    "PRODUCTION_REDIS_DATA_RECOVERY",
    "HOST_FAILOVER_OR_PRODUCTION_RTO",
    "FULL_RELEASE_APPROVAL",
    "INDEPENDENT_EXTERNAL_ATTESTATION",
    "PRODUCTION_KEY_RECOVERY",
    "BROWSER_OR_MOBILE_RESTORE_SMOKE",
  ],
};
let client, cluster, config, db, appReport;
const scratches = [];
const env = childEnvironment();
const pathKey =
  Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
env[pathKey] = [
  pgBin,
  ageBin,
  dirname(process.execPath),
  env[pathKey] ?? "",
].join(delimiter);
process.env.PATH = env[pathKey];
const run = async (command, args, timeoutMs = 30000, extra = {}) => {
  const r = await runProcess(command, args, {
    env: { ...env, ...extra },
    timeoutMs,
    detachOutputOnExit:
      command === join(pgBin, "pg_ctl.exe") && args.includes("start"),
  });
  if (r.exitCode !== 0) throw new Error("LOCAL_TOOL_FAILED");
  return r.stdout.trim();
};
const identity = (
  await run("whoami.exe", ["/user", "/fo", "csv", "/nh"])
).match(/S-1-[0-9-]+/)[0];
async function privateDirectory(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  await run("icacls.exe", [
    dir,
    "/inheritance:r",
    "/grant:r",
    `*${identity}:(OI)(CI)F`,
  ]);
  await writeFile(join(dir, "owner"), marker, { flag: "wx", mode: 0o600 });
  return dir;
}
async function owned(dir, prefix) {
  if (
    !resolve(dir).startsWith(`${resolve(tmpdir())}${sep}${prefix}`) ||
    (await readFile(join(dir, "owner"), "utf8")) !== marker
  )
    throw new Error("LOCAL_OWNERSHIP_REFUSED");
}
async function removeScratch(dir) {
  await owned(dir, "mawall-artifact-rollback-scratch-");
  await rm(dir, { recursive: true, force: true });
}
async function freePort() {
  const s = createServer();
  await new Promise((ok, no) => {
    s.once("error", no);
    s.listen(0, "127.0.0.1", ok);
  });
  const port = s.address().port;
  await new Promise((ok, no) => s.close((e) => (e ? no(e) : ok())));
  return port;
}
async function writeEvidence(suffix, value) {
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + "\n");
  await writeFile(join(evidenceDir, `${outputStem}${suffix}.json`), bytes, {
    flag: "wx",
    mode: 0o600,
  });
  return hash(bytes);
}
try {
  summary.applicationSourceSha = build.sourceSha;
  summary.backupTrigger =
    "EXISTING_DAILY_BACKUP_NO_MANUAL_TRIGGER_BY_THIS_REHEARSAL";
  summary.candidateSchema = build.schemaIdentity;
  if (
    hash(await readFile(join(source, "../../..", "source.tar"))) !==
    build.sourceArchiveSha256
  )
    throw Error("APP_SOURCE_ARCHIVE_CHANGED");
  const actualCompiled = await compiledIdentity(join(source, "dist"));
  if (
    actualCompiled.compiledJsPathAndHashListSha256 !==
    build.compiledJsPathAndHashListSha256
  )
    throw Error("APP_COMPILED_MODULE_CHANGED");
  summary.applicationBuildIdentityVerified = {
    sourceSha: build.sourceSha,
    sourceArchiveSha256: build.sourceArchiveSha256,
    ...actualCompiled,
  };
  summary.toolchain = {
    node: process.version,
    postgres: await run(join(pgBin, "postgres.exe"), ["--version"]),
    pgRestore: await run(join(pgBin, "pg_restore.exe"), ["--version"]),
    age: await run(join(ageBin, "age.exe"), ["--version"]),
  };
  if (!/PostgreSQL\) 18\./.test(summary.toolchain.postgres))
    throw new Error("POSTGRES_18_REQUIRED");
  const fetched = await exec(
    process.execPath,
    [
      "C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.js",
      "variable",
      "list",
      "--service",
      "db-backup-watchdog",
      "--environment",
      "production",
      "--project",
      summary.projectId,
      "--json",
    ],
    {
      cwd: "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os",
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 1024 * 1024,
    },
  );
  const vars = JSON.parse(fetched.stdout);
  const selected = Object.fromEntries(
    Object.entries(vars).filter(
      ([name]) =>
        /^(R2_|BACKUP_)/.test(name) &&
        !name.includes("DATABASE") &&
        !name.includes("AGE_IDENTITY") &&
        !name.includes("ALERT"),
    ),
  );
  const password = randomBytes(32).toString("hex");
  cluster = await privateDirectory("mawall-artifact-rollback-");
  summary.clusterDirectory = cluster;
  summary.processConfigurationPreflight = [];
  const validationDatabaseUrl = new URL(
    "postgresql://drill@127.0.0.1:1/mawall_test_drill_00000000000000000000000000000000",
  );
  validationDatabaseUrl.password = randomBytes(32).toString("hex");
  const validationRedisUrl = new URL("redis://127.0.0.1:2");
  validationRedisUrl.password = randomBytes(32).toString("hex");
  for (const profile of ["api", "critical", "outbound", "analytics"]) {
    const validation = await runProcess(
      process.execPath,
      [join(root, "scripts/lib/isolated-recovery-process.cjs")],
      {
        env: {
          ...env,
          RESTORE_PROOF_ROOT: root,
          RESTORE_PROOF_SOURCE: source,
          RESTORE_PROOF_SOURCE_SHA: build.sourceSha,
          RESTORE_PROOF_CWD: cluster,
          RESTORE_PROOF_API_PORT: String(await freePort()),
          DATABASE_URL: validationDatabaseUrl.href,
          RECOVERY_PROFILE: profile,
          RECOVERY_VALIDATE_ONLY: "true",
          RECOVERY_REDIS_URL: validationRedisUrl.href,
          RECOVERY_QUEUE_PREFIX: "recovery-" + marker,
        },
        timeoutMs: 30000,
      },
    );
    const line = validation.stdout
      .split(/\r?\n/)
      .find((value) => value.startsWith("RECOVERY_PROCESS_PROOF="));
    const result = line
      ? JSON.parse(line.slice("RECOVERY_PROCESS_PROOF=".length))
      : null;
    if (
      validation.exitCode !== 0 ||
      result?.status !== "VERIFIED" ||
      result.validationOnly !== true
    )
      throw Error("PROCESS_CONFIGURATION_PREFLIGHT_FAILED");
    summary.processConfigurationPreflight.push({
      profile,
      status: "VERIFIED",
      egressSelfTests: result.network.selfTests.length,
    });
  }

  const pw = join(cluster, "password");
  await writeFile(pw, password, { flag: "wx", mode: 0o600 });
  console.log("restore phase: initialize private local PG18");
  await run(join(pgBin, "initdb.exe"), [
    "-D",
    join(cluster, "data"),
    "--username=drill",
    "--auth=scram-sha-256",
    `--pwfile=${pw}`,
    "--no-locale",
    "--encoding=UTF8",
  ]);
  await rm(pw);
  const port = await freePort();
  await run(
    join(pgBin, "pg_ctl.exe"),
    [
      "-D",
      join(cluster, "data"),
      "-l",
      join(cluster, "postgres.log"),
      "-w",
      "-t",
      "30",
      "-o",
      `-h 127.0.0.1 -p ${port} -c max_logical_replication_workers=0 -c timezone=UTC`,
      "start",
    ],
    35000,
  );
  const database = `mawall_test_drill_${marker}`;
  await run(
    join(pgBin, "createdb.exe"),
    ["-h", "127.0.0.1", "-p", String(port), "-U", "drill", database],
    30000,
    { PGPASSWORD: password },
  );
  config = readRestoreConfig({
    ...selected,
    BACKUP_EXECUTION_MODE: "drill",
    BACKUP_ALERT_WEBHOOK_URL: "https://backup-proof.invalid/disabled",
    BACKUP_ALERT_WEBHOOK_TOKEN: "disabled-local-proof-only",
    BACKUP_AGE_IDENTITY_FILE: key,
    RESTORE_DATABASE_URL: `postgresql://drill:${password}@127.0.0.1:${port}/${database}`,
    RESTORE_CONFIRM_DATABASE: database,
    RESTORE_TIMEOUT_SECONDS: "3600",
  });
  if (
    config.environment !== "production" ||
    !new URL(config.storage.endpoint).hostname.endsWith(
      ".r2.cloudflarestorage.com",
    )
  )
    throw new Error("STORAGE_SCOPE_MISMATCH");
  summary.target = {
    host: "127.0.0.1",
    port,
    database,
    scramAuthentication: true,
    privateFilesystemAcl: true,
    logicalReplicationWorkers: 0,
  };
  client = new S3Client({
    region: config.storage.region,
    endpoint: config.storage.endpoint,
    credentials: {
      accessKeyId: config.storage.accessKeyId,
      secretAccessKey: config.storage.secretAccessKey,
    },
    forcePathStyle: true,
    maxAttempts: 2,
  });
  const native = createProcessAdapter();
  const recipient = await run(join(ageBin, "age-keygen.exe"), ["-y", key]);
  let manifest;
  const adapter = {
    ...native,
    log(event) {
      if (event.event) console.log(`restore event: ${event.event}`);
    },
    async createTemporaryDirectory() {
      const dir = await privateDirectory("mawall-artifact-rollback-scratch-");
      scratches.push(dir);
      return dir;
    },
    async removeTemporaryDirectory(dir) {
      await removeScratch(dir);
    },
    async downloadObject({ key: object, path, signal }) {
      const kind =
        object === previous.manifestKey
          ? "GET_MANIFEST"
          : object === previous.objectKey
            ? "GET_CIPHERTEXT"
            : null;
      if (!kind || summary.operations[kind])
        throw new Error("ONLY_SELECTED_BACKUP_ALLOWED");
      summary.operations[kind]++;
      console.log(`restore phase: ${kind}`);
      const response = await client.send(
        new GetObjectCommand({ Bucket: config.storage.bucket, Key: object }),
        { abortSignal: signal },
      );
      await pipeline(
        response.Body,
        createWriteStream(path, { flags: "wx", mode: 0o600 }),
        { signal },
      );
      if (kind === "GET_MANIFEST") {
        if ((await native.sha256File(path)) !== previous.manifestSha256)
          throw new Error("MANIFEST_CHANGED_SINCE_VERIFY");
        manifest = validateManifest(JSON.parse(await readFile(path, "utf8")), {
          ...config,
          manifestKey: previous.manifestKey,
        });
        if (recipientFingerprint(recipient) !== manifest.recipientFingerprint)
          throw new Error("IDENTITY_FINGERPRINT_MISMATCH");
        summary.identityMatchesManifest = true;
      }
    },
    async headObject({ key: object, signal }) {
      if (object !== previous.objectKey) throw new Error("UNPLANNED_HEAD");
      summary.operations.HEAD++;
      const value = await client.send(
        new HeadObjectCommand({ Bucket: config.storage.bucket, Key: object }),
        { abortSignal: signal },
      );
      return {
        size: Number(value.ContentLength),
        metadata: value.Metadata ?? {},
      };
    },
  };
  for (const name of [
    "listObjects",
    "getJson",
    "sendAlert",
    "putFile",
    "putJson",
    "copyObject",
    "deleteObject",
    "pgDump",
    "encryptAge",
  ])
    adapter[name] = async () => {
      throw new Error("FORBIDDEN_OPERATION");
    };
  for (const name of [
    "decryptAge",
    "pgRestore",
    "analyze",
    "acquireConsistentSnapshot",
  ])
    adapter[name] = async (...args) => {
      console.log(`restore phase: ${name}`);
      return native[name](...args);
    };
  const report = await executeRestore({
    config,
    adapter,
    manifestKey: previous.manifestKey,
  });
  if (
    report.status !== "VERIFIED" ||
    !report.financialFingerprintMatch ||
    !report.sentinelsMatch ||
    !report.migrationsMatch
  )
    throw new Error("RESTORE_RECONCILIATION_FAILED");
  summary.restoreReportSha256 = await writeEvidence("-restore", report);
  summary.restoreStatus = "VERIFIED";
  summary.rpoHours = report.rpoHours;
  summary.restoreRtoSeconds = report.rtoSeconds;
  summary.financialMetricsCompared = report.financialMetricsCompared;
  client.destroy();
  client = null;
  console.log(
    `restore phase: verify current migrations; native ${schemaCount} backup must have none pending`,
  );
  db = new Client({ connectionString: config.restoreDatabaseUrl });
  await db.connect();
  summary.databaseClock = (
    await db.query(
      "SELECT current_setting('TimeZone') timezone, now()::text current_time, (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::text utc_time",
    )
  ).rows[0];
  if (summary.databaseClock.timezone !== "UTC")
    throw Error("RESTORED_DATABASE_TIMEZONE_NOT_UTC");
  const before = (
    await db.query(
      'SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
    )
  ).rows;
  const migrationEnv = {
    ...env,
    DATABASE_URL: config.restoreDatabaseUrl,
    DOTENV_CONFIG_PATH: join(cluster, "nonexistent-env"),
    PRISMA_HIDE_UPDATE_MESSAGE: "true",
    CHECKPOINT_DISABLE: "1",
  };
  const migrationConfig = join(cluster, "prisma-proof.config.mjs");
  await writeFile(
    migrationConfig,
    `export default {schema:${JSON.stringify(join(source, "prisma/schema.prisma"))},migrations:{path:${JSON.stringify(join(source, "prisma/migrations"))}},datasource:{url:process.env.DATABASE_URL}};\n`,
    { flag: "wx", mode: 0o600 },
  );
  const migrationStarted = Date.now();
  const migrated = await runProcess(
    process.execPath,
    [
      require.resolve("prisma/build/index.js"),
      "migrate",
      "deploy",
      "--config",
      migrationConfig,
    ],
    { env: migrationEnv, timeoutMs: 120000 },
  );
  if (migrated.exitCode !== 0)
    throw new Error("ISOLATED_MIGRATION_DEPLOY_FAILED");
  const after = (
    await db.query(
      'SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
    )
  ).rows;
  const added = assertNoPendingMigrations({
    before,
    after,
    migrationCount: schemaCount,
  });
  const snapshot = await native.acquireConsistentSnapshot({
    databaseUrl: config.restoreDatabaseUrl,
    signal: AbortSignal.timeout(120000),
    // Comparado com o manifesto: o catalogo na versao DELE (ausente = 1).
    catalogVersion: manifestFinancialCatalogVersion(manifest),
  });
  try {
    const comparison = compareFinancialFingerprints(
      manifest.financialFingerprint,
      snapshot.financialFingerprint,
      manifest.financialCatalog,
    );
    if (
      !comparison.ok ||
      financialCatalogSha256(snapshot.financialCatalog) !==
        manifest.financialCatalogSha256
    )
      throw new Error("FINANCIAL_POST_UPGRADE_MISMATCH");
    for (const [name, count] of Object.entries(manifest.sentinels))
      if (
        name !== "migrations" &&
        String(snapshot.sentinels[name]) !== String(count)
      )
        throw new Error("SENTINELS_POST_UPGRADE_MISMATCH");
    summary.upgrade = {
      status: "VERIFIED",
      startedFromMigrations: before.length,
      finishedWithMigrations: after.length,
      migrationHead: snapshot.migration,
      addedMigrations: added.map((r) => r.migration_name),
      existingMigrationChecksumsUnchanged: true,
      financialCatalogSha256: financialCatalogSha256(snapshot.financialCatalog),
      financialFingerprintSha256: financialFingerprintSha256(
        snapshot.financialFingerprint,
        snapshot.financialCatalog,
      ),
      financialMetricsCompared: comparison.comparedMetrics,
      financialFingerprintMatch: true,
      nonMigrationSentinelsMatch: true,
      elapsedSeconds: Math.round((Date.now() - migrationStarted) / 10) / 100,
    };
  } finally {
    await snapshot.release();
  }
  await db.end();
  db = null;

  summary.status = "RESTORE_VERIFIED";
  console.log("recovery phase: restored application read smoke");
  const apiPort = await freePort();
  const smoke = await runProcess(
    process.execPath,
    [join(root, "scripts/lib/isolated-artifact-read-smoke.cjs")],
    {
      env: {
        ...env,
        RESTORE_PROOF_ROOT: root,
        RESTORE_PROOF_SOURCE: source,
        RESTORE_PROOF_SOURCE_SHA: build.sourceSha,
        RESTORE_PROOF_CWD: cluster,
        DATABASE_URL: config.restoreDatabaseUrl,
        RESTORE_PROOF_API_PORT: String(apiPort),
      },
      timeoutMs: 180000,
    },
  );
  const resultLine = smoke.stdout
    .split(/\r?\n/)
    .find((l) => l.startsWith("RESTORE_APP_PROOF="));
  appReport = resultLine
    ? JSON.parse(resultLine.slice("RESTORE_APP_PROOF=".length))
    : { status: "FAILED", error: { code: "APP_PROOF_MISSING" } };
  appReport.scope = `READ_ONLY_APPLICATION_SMOKE_OVER_RESTORED_PRODUCTION_SCHEMA${schemaCount}_COPY`;
  appReport.limitations = appReport.limitations?.map((text) =>
    text.replaceAll("synthetic read smoke", "restored-copy read smoke"),
  );
  summary.appSmoke = appReport;
  summary.applicationStarted = appReport.applicationStarted === true;
  await writeEvidence("-api-read", appReport);
  if (smoke.exitCode !== 0 || appReport.status !== "VERIFIED")
    throw Error("RESTORED_API_SMOKE_FAILED");
  console.log("recovery phase: isolated Redis and real worker lane smoke");
  const fleet = await runLocalFleetSmoke({
    root,
    source,
    sourceSha: build.sourceSha,
    privateCwd: cluster,
    databaseUrl: config.restoreDatabaseUrl,
    environment: env,
    redisTools,
  });
  summary.fleetSmoke = fleet;
  await writeEvidence("-fleet", fleet);
  if (fleet.status !== "VERIFIED") throw Error("RESTORED_FLEET_SMOKE_FAILED");
  const finalSnapshot = await native.acquireConsistentSnapshot({
    databaseUrl: config.restoreDatabaseUrl,
    signal: AbortSignal.timeout(120000),
    // Comparado com o manifesto: o catalogo na versao DELE (ausente = 1).
    catalogVersion: manifestFinancialCatalogVersion(manifest),
  });
  try {
    const comparison = compareFinancialFingerprints(
      manifest.financialFingerprint,
      finalSnapshot.financialFingerprint,
      manifest.financialCatalog,
    );
    if (!comparison.ok) throw Error("FINANCIAL_POST_SMOKE_MISMATCH");
    summary.postSmokeFinancial = {
      match: true,
      metricsCompared: comparison.comparedMetrics,
      catalogSha256: financialCatalogSha256(finalSnapshot.financialCatalog),
      fingerprintSha256: financialFingerprintSha256(
        finalSnapshot.financialFingerprint,
        finalSnapshot.financialCatalog,
      ),
    };
  } finally {
    await finalSnapshot.release();
  }
  summary.status = `NATIVE_${schemaCount}_RESTORE_API_READ_THREE_WORKER_LANES_REDIS_RESTART_VERIFIED`;
  summary.localPreparationThroughFleetSmokeSeconds =
    Math.round((Date.now() - Date.parse(summary.startedAt)) / 10) / 100;
  summary.sources = await sourceFingerprint();
} catch (error) {
  summary.status = "FAILED";
  summary.errorCode = safe(error);
  process.exitCode = 1;
} finally {
  client?.destroy();
  await db?.end().catch(() => {});
  for (const dir of scratches) {
    try {
      try {
        await access(dir);
        await removeScratch(dir);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      summary.cleanup[dir] = "REMOVED";
    } catch {
      summary.cleanup[dir] = "FAILED";
      summary.status = "FAILED";
      process.exitCode = 1;
    }
  }
  if (cluster) {
    try {
      await owned(cluster, "mawall-artifact-rollback-");
      const status = await runProcess(
        join(pgBin, "pg_ctl.exe"),
        ["-D", join(cluster, "data"), "status"],
        { env, timeoutMs: 10000 },
      );
      if (status.exitCode === 0)
        await run(
          join(pgBin, "pg_ctl.exe"),
          ["-D", join(cluster, "data"), "-m", "fast", "-w", "-t", "30", "stop"],
          35000,
        );
      else if (![3, 4].includes(status.exitCode))
        throw new Error("STOP_UNCONFIRMED");
      await rm(cluster, { recursive: true, force: true });
      summary.cleanup[cluster] = "STOPPED_AND_REMOVED";
    } catch {
      summary.cleanup[cluster] = "FAILED";
      summary.status = "FAILED";
      process.exitCode = 1;
    }
  }
  summary.finishedAt = new Date().toISOString();
  summary.localPreparationThroughCleanupSeconds =
    Math.round(
      (Date.parse(summary.finishedAt) - Date.parse(summary.startedAt)) / 10,
    ) / 100;
  summary.runnerSha256 = hash(await readFile(fileURLToPath(import.meta.url)));
  await writeEvidence("-summary", summary);
  console.log(
    JSON.stringify({
      status: summary.status,
      errorCode: summary.errorCode,
      outputStem,
      rpoHours: summary.rpoHours,
      restoreRtoSeconds: summary.restoreRtoSeconds,
      financialMetricsCompared: summary.financialMetricsCompared,
      upgrade: summary.upgrade?.status,
      appSmoke: summary.appSmoke?.status,
      cleanup: summary.cleanup,
    }),
  );
}
