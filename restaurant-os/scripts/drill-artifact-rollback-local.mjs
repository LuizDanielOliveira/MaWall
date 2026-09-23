#!/usr/bin/env node
/** Synthetic dump/restore and N -> N-1 -> N read smoke. No cloud or source DB. */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import {
  mkdtemp,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { childEnvironment, runProcess } from "./drill-restore-fixture.mjs";
import { schemaIdentity } from "./lib/schema-identity.mjs";
import { sanitizeEvidenceText } from "./lib/release-candidate.mjs";
import { createProcessAdapter } from "../services/db-backup/src/process-adapter.mjs";
import {
  compareFinancialFingerprints,
  financialCatalogSha256,
  financialFingerprintSha256,
} from "../services/db-backup/src/financial-fingerprint.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(ROOT, "..");
const FULL_SHA = /^[a-f0-9]{40}$/u;
const PREFIX = "mawall-artifact-rollback-";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function parseOptions(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    if (
      !["--postgres-bin", "--current-sha", "--target-sha", "--report"].includes(
        key,
      ) ||
      !args[i + 1] ||
      values[key]
    )
      throw new Error("ARGUMENT_INVALID");
    values[key] = args[i + 1];
  }
  if (
    !values["--postgres-bin"] ||
    !values["--report"] ||
    !FULL_SHA.test(values["--current-sha"] ?? "") ||
    !FULL_SHA.test(values["--target-sha"] ?? "") ||
    values["--current-sha"] === values["--target-sha"]
  )
    throw new Error("ARTIFACT_IDENTITIES_REQUIRED");
  return {
    postgresBin: resolve(values["--postgres-bin"]),
    currentSha: values["--current-sha"],
    targetSha: values["--target-sha"],
    report: resolve(values["--report"]),
  };
}

export function assertOwnedDirectory(
  directory,
  owner,
  expected,
  temporaryRoot = tmpdir(),
) {
  const path = resolve(directory);
  if (
    !/^[a-f0-9]{32}$/u.test(expected) ||
    owner !== expected ||
    dirname(path) !== resolve(temporaryRoot) ||
    !path.startsWith(`${resolve(temporaryRoot)}${sep}${PREFIX}`)
  )
    throw new Error("LOCAL_OWNERSHIP_REFUSED");
}

export function assertLocalDatabase(value, expectedPort, expectedName) {
  const url = new URL(value);
  if (
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    Number(url.port) !== expectedPort ||
    url.pathname !== `/${expectedName}` ||
    !/^mawall_test_drill_[a-f0-9]{32}$/u.test(expectedName) ||
    url.username !== "drill" ||
    !url.password ||
    url.search ||
    url.hash
  )
    throw new Error("LOCAL_DATABASE_REFUSED");
}

export function assertArtifactWindow({ ancestor, changedSchemaPaths }) {
  if (!ancestor) throw new Error("ROLLBACK_TARGET_NOT_ANCESTOR");
  if (changedSchemaPaths.trim())
    throw new Error("ARTIFACT_ONLY_ROLLBACK_SCHEMA_CHANGED");
}

async function freePort() {
  const server = createServer();
  await new Promise((ok, no) => {
    server.once("error", no);
    server.listen(0, "127.0.0.1", ok);
  });
  const port = server.address().port;
  await new Promise((ok, no) =>
    server.close((error) => (error ? no(error) : ok())),
  );
  return port;
}

export async function compiledIdentity(directory) {
  const rows = [];
  async function visit(path, prefix = "") {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(join(path, entry.name), name);
      else if (entry.isFile() && entry.name.endsWith(".js"))
        rows.push({
          path: name,
          sha256: hash(await readFile(join(path, entry.name))),
        });
      else if (entry.isSymbolicLink())
        throw new Error("ARTIFACT_SYMLINK_REFUSED");
    }
  }
  await visit(directory);
  rows.sort((a, b) => a.path.localeCompare(b.path));
  if (
    !rows.some((row) => row.path === "api.bootstrap.js") ||
    !rows.some((row) => row.path === "app.module.js")
  )
    throw new Error("APPLICATION_ARTIFACT_MISSING");
  return {
    compiledJsFiles: rows.length,
    compiledJsPathAndHashListSha256: hash(
      rows.map((row) => `${row.path}\0${row.sha256}`).join("\n"),
    ),
  };
}

export async function compileArtifact(command, args, environment) {
  return new Promise((ok, no) => {
    const child = spawn(command, args, {
      env: environment,
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const digest = createHash("sha256");
    let pending = "";
    const errorCodes = {},
      missingModules = new Set(),
      diagnostics = [];
    const timer = setTimeout(() => {
      child.kill();
      no(new Error("COMPILER_TIMEOUT"));
    }, 180000);
    const capture = (chunk) => {
      digest.update(chunk);
      pending += chunk.toString();
      const lines = pending.split(/\r?\n/u);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const code = line.match(/error (TS\d+):/u)?.[1];
        if (code) errorCodes[code] = (errorCodes[code] ?? 0) + 1;
        const module = line.match(/Cannot find module '([^']+)'/u)?.[1];
        if (module && missingModules.size < 20)
          missingModules.add(sanitizeEvidenceText(module));
        if (code && diagnostics.length < 5)
          diagnostics.push(
            sanitizeEvidenceText(
              line.slice(
                line.indexOf(`error ${code}:`),
                line.indexOf(`error ${code}:`) + 240,
              ),
            ),
          );
      }
      if (pending.length > 8192) pending = pending.slice(-8192);
    };
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    child.once("error", () => {
      clearTimeout(timer);
      no(new Error("COMPILER_START_FAILED"));
    });
    child.once("close", (exitCode) => {
      clearTimeout(timer);
      ok({
        exitCode,
        outputSha256: digest.digest("hex"),
        errorCodes,
        missingModules: [...missingModules],
        diagnostics,
      });
    });
  });
}

export async function hashProcessOutput(command, args, environment) {
  return new Promise((ok, no) => {
    const child = spawn(command, args, {
      env: environment,
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const digest = createHash("sha256");
    const timer = setTimeout(() => {
      child.kill();
      no(new Error("GIT_FILE_TIMEOUT"));
    }, 30000);
    child.stdout.on("data", (chunk) => digest.update(chunk));
    child.once("error", () => {
      clearTimeout(timer);
      no(new Error("GIT_FILE_START_FAILED"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) no(new Error("GIT_FILE_READ_FAILED"));
      else ok(digest.digest("hex"));
    });
  });
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const reportFile = await open(options.report, "wx", 0o600);
  const started = Date.now();
  const proof = {
    schemaVersion: 1,
    scope: "LOCAL_SYNTHETIC_RESTORE_AND_ARTIFACT_ROLLBACK",
    status: "RUNNING",
    startedAt: new Date(started).toISOString(),
    currentSha: options.currentSha,
    targetSha: options.targetSha,
    cloudOperations: 0,
    productionDatabaseConnections: 0,
    productionBackupDownloads: 0,
    phase: "preflight",
    artifacts: [],
    appRuns: [],
    cleanup: "NOT_CREATED",
    limitations: [
      "Synthetic fixture, not another production-backup restore",
      "Locally compiled committed source with existing dependencies, not Railway images",
      "Read-only HTTP smoke; no payment, refund, jobs, queue or write-compatibility certification",
      "Node transport guards over trusted code, not an OS firewall",
      "No production routing, image rollback, volume failover or end-to-end production RTO/RPO",
    ],
  };
  const owner = randomUUID().replaceAll("-", "");
  const req = createRequire(join(ROOT, "services/api/package.json"));
  const { Client } = req("pg");
  const environment = childEnvironment();
  const pathKey =
    Object.keys(environment).find((key) => key.toLowerCase() === "path") ??
    "PATH";
  environment[pathKey] = [
    options.postgresBin,
    dirname(process.execPath),
    environment[pathKey] ?? "",
  ].join(delimiter);
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, environment);
  let directory,
    pgCtl,
    pgInitialized = false,
    db;
  const links = [];
  const command = (name) =>
    join(
      options.postgresBin,
      `${name}${process.platform === "win32" ? ".exe" : ""}`,
    );
  const run = async (cmd, args, timeoutMs = 30000, extra = {}) => {
    const result = await runProcess(cmd, args, {
      env: { ...environment, ...extra },
      timeoutMs,
      detachOutputOnExit: cmd === pgCtl && args.includes("start"),
    });
    if (result.exitCode !== 0) {
      proof.commandFailure = {
        phase: proof.phase,
        exitCode: result.exitCode,
        outputSha256: hash(result.stdout + result.stderr),
      };
      throw new Error("LOCAL_COMMAND_FAILED");
    }
    return result.stdout.trim();
  };
  const git = (args) => run("git", ["-C", REPO, ...args]);
  const stage = (value) => {
    proof.phase = value;
    console.log(`artifact rollback phase: ${value}`);
  };
  try {
    pgCtl = command("pg_ctl");
    const ancestor = await runProcess(
      "git",
      [
        "-C",
        REPO,
        "merge-base",
        "--is-ancestor",
        options.targetSha,
        options.currentSha,
      ],
      { env: environment },
    );
    const changedSchemaPaths = await git([
      "diff",
      "--name-only",
      options.targetSha,
      options.currentSha,
      "--",
      "restaurant-os/services/api/prisma",
    ]);
    assertArtifactWindow({
      ancestor: ancestor.exitCode === 0,
      changedSchemaPaths,
    });
    proof.artifactWindow = { ancestor: true, changedSchemaPaths: [] };
    proof.candidateHead = await git(["rev-parse", "HEAD"]);
    proof.toolchain = {
      node: process.version,
      postgres: await run(command("postgres"), ["--version"]),
      typescript: req("typescript/package.json").version,
    };
    if (!/PostgreSQL\) 18\./u.test(proof.toolchain.postgres))
      throw new Error("POSTGRES_18_REQUIRED");
    directory = await mkdtemp(join(tmpdir(), PREFIX));
    if (process.platform === "win32") {
      const sid = (
        await run("whoami.exe", ["/user", "/fo", "csv", "/nh"])
      ).match(/S-1-[0-9-]+/u)?.[0];
      if (!sid) throw new Error("WINDOWS_IDENTITY_MISSING");
      await run("icacls.exe", [
        directory,
        "/inheritance:r",
        "/grant:r",
        `*${sid}:(OI)(CI)F`,
      ]);
    }
    await writeFile(join(directory, "owner"), owner, {
      flag: "wx",
      mode: 0o600,
    });
    proof.cleanup = "PENDING";
    proof.privateDirectory = directory;
    const artifacts = [];
    for (const [role, sha] of [
      ["current", options.currentSha],
      ["target", options.targetSha],
    ]) {
      stage(`build-${role}`);
      const exported = join(directory, role);
      await mkdir(exported);
      const archive = join(exported, "source.tar");
      await git([
        "archive",
        "--format=tar",
        `--output=${archive}`,
        sha,
        ...[
          "src",
          "prisma",
          "tsconfig.json",
          "tsconfig.build.json",
          "package.json",
        ].map((name) => `restaurant-os/services/api/${name}`),
      ]);
      await run("tar", ["-xf", archive, "-C", exported]);
      const source = join(exported, "restaurant-os/services/api");
      const link = join(source, "node_modules");
      await symlink(
        await realpath(join(ROOT, "services/api/node_modules")),
        link,
        process.platform === "win32" ? "junction" : "dir",
      );
      links.push(link);
      // Root @types packages are normally resolved through the repo ancestors;
      // an export in the OS temp directory must preserve that dependency layer.
      const rootLink = join(exported, "restaurant-os/node_modules");
      await symlink(
        await realpath(join(ROOT, "node_modules")),
        rootLink,
        process.platform === "win32" ? "junction" : "dir",
      );
      links.push(rootLink);
      const compiled = await compileArtifact(
        process.execPath,
        [
          req.resolve("typescript/bin/tsc"),
          "-p",
          join(source, "tsconfig.build.json"),
          "--incremental",
          "false",
        ],
        environment,
      );
      if (compiled.exitCode !== 0) {
        proof.compilerFailure = compiled;
        throw new Error("ARTIFACT_COMPILE_FAILED");
      }
      const identity = {
        role,
        sourceSha: sha,
        sourceArchiveSha256: hash(await readFile(archive)),
        ...(await compiledIdentity(join(source, "dist"))),
        schema: schemaIdentity(join(source, "prisma/migrations")),
        lockfileSha256: await hashProcessOutput(
          "git",
          ["-C", REPO, "show", `${sha}:restaurant-os/pnpm-lock.yaml`],
          environment,
        ),
      };
      proof.artifacts.push(identity);
      artifacts.push({ source, sha, identity });
    }
    if (
      JSON.stringify(artifacts[0].identity.schema) !==
      JSON.stringify(artifacts[1].identity.schema)
    )
      throw new Error("ARTIFACT_SCHEMAS_DIFFER");
    if (
      artifacts[0].identity.lockfileSha256 !==
      artifacts[1].identity.lockfileSha256
    )
      throw new Error("ARTIFACT_LOCKFILES_DIFFER");
    stage("initialize-private-postgres");
    const password = randomBytes(32).toString("hex");
    const passwordFile = join(directory, "password");
    await writeFile(passwordFile, password, { flag: "wx", mode: 0o600 });
    await run(command("initdb"), [
      "-D",
      join(directory, "data"),
      "--username=drill",
      "--auth=scram-sha-256",
      `--pwfile=${passwordFile}`,
      "--no-locale",
      "--encoding=UTF8",
    ]);
    pgInitialized = true;
    await rm(passwordFile);
    const port = await freePort();
    await run(
      pgCtl,
      [
        "-D",
        join(directory, "data"),
        "-l",
        join(directory, "postgres.log"),
        "-w",
        "-t",
        "30",
        "-o",
        `-h 127.0.0.1 -p ${port} -c max_logical_replication_workers=0`,
        "start",
      ],
      35000,
    );
    const sourceName = `mawall_test_drill_${randomUUID().replaceAll("-", "")}`;
    const restoredName = `mawall_test_drill_${randomUUID().replaceAll("-", "")}`;
    const pgEnvironment = {
      PGHOST: "127.0.0.1",
      PGPORT: String(port),
      PGUSER: "drill",
      PGPASSWORD: password,
    };
    for (const name of [sourceName, restoredName])
      await run(command("createdb"), [name], 30000, pgEnvironment);
    const sourceUrl = `postgresql://drill:${password}@127.0.0.1:${port}/${sourceName}`;
    const restoredUrl = `postgresql://drill:${password}@127.0.0.1:${port}/${restoredName}`;
    assertLocalDatabase(sourceUrl, port, sourceName);
    assertLocalDatabase(restoredUrl, port, restoredName);
    proof.target = {
      host: "127.0.0.1",
      port,
      scram: true,
      logicalReplicationWorkers: 0,
      sourceDatabase: sourceName,
      restoredDatabase: restoredName,
    };
    stage("migrate-and-seed-synthetic-fixture");
    const config = join(directory, "prisma.config.mjs");
    await writeFile(
      config,
      `export default {schema:${JSON.stringify(join(artifacts[0].source, "prisma/schema.prisma"))},migrations:{path:${JSON.stringify(join(artifacts[0].source, "prisma/migrations"))}},datasource:{url:process.env.DATABASE_URL}};\n`,
      { flag: "wx", mode: 0o600 },
    );
    await run(
      process.execPath,
      [
        req.resolve("prisma/build/index.js"),
        "migrate",
        "deploy",
        "--config",
        config,
      ],
      180000,
      {
        DATABASE_URL: sourceUrl,
        CHECKPOINT_DISABLE: "1",
        PRISMA_HIDE_UPDATE_MESSAGE: "true",
        DOTENV_CONFIG_PATH: join(directory, "nonexistent-env"),
      },
    );
    db = new Client({ connectionString: sourceUrl });
    await db.connect();
    await db.query(`
      INSERT INTO "Tenant" (id,name,slug,"updatedAt") VALUES ('rollback-tenant','Synthetic rollback','rollback-tenant',now());
      INSERT INTO "Branch" (id,"tenantId",name,slug,"updatedAt","publicOrderingEnabled") VALUES ('rollback-branch','rollback-tenant','Synthetic branch','rollback-branch',now(),true);
      INSERT INTO "BranchSettings" (id,"tenantId","branchId","updatedAt") VALUES ('rollback-settings','rollback-tenant','rollback-branch',now());
      INSERT INTO "BranchStorefrontSlug" (id,slug,"tenantId","branchId","createdBy") VALUES ('rollback-slug','rollback-fixture','rollback-tenant','rollback-branch','synthetic');
      INSERT INTO "Category" (id,"tenantId","branchId",name,"updatedAt") VALUES ('rollback-category','rollback-tenant','rollback-branch','Fixture',now());
      INSERT INTO "Product" (id,"tenantId","branchId","categoryId",name,"priceCents","updatedAt") VALUES ('rollback-product','rollback-tenant','rollback-branch','rollback-category','Synthetic meal',2290,now());
      INSERT INTO "CashRegister" (id,"tenantId","branchId",name,"updatedAt") VALUES ('rollback-register','rollback-tenant','rollback-branch','Synthetic cash',now());
      INSERT INTO "CashMovement" (id,"tenantId","branchId","cashRegisterId",type,"amountCents","createdBy") VALUES ('rollback-opening','rollback-tenant','rollback-branch','rollback-register','OPENING',0,'synthetic'),('rollback-adjustment','rollback-tenant','rollback-branch','rollback-register','ADJUSTMENT',-17,'synthetic');
    `);
    const migrations = (
      await db.query(
        'SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
      )
    ).rows;
    if (migrations.length !== artifacts[0].identity.schema.migrationCount)
      throw new Error("MIGRATION_COUNT_MISMATCH");
    proof.migrationLedger = {
      count: migrations.length,
      sha256: hash(JSON.stringify(migrations)),
    };
    await db.end();
    db = null;
    const adapter = createProcessAdapter();
    async function snapshot(url) {
      const value = await adapter.acquireConsistentSnapshot({
        databaseUrl: url,
        signal: AbortSignal.timeout(120000),
      });
      try {
        return {
          migration: value.migration,
          sentinels: value.sentinels,
          catalog: value.financialCatalog,
          fingerprint: value.financialFingerprint,
        };
      } finally {
        await value.release();
      }
    }
    const original = await snapshot(sourceUrl);
    const dump = join(directory, "synthetic.dump");
    const restoreStarted = Date.now();
    stage("local-dump-restore");
    await run(
      command("pg_dump"),
      ["-Fc", "--no-owner", "--no-acl", "--file", dump, sourceName],
      90000,
      pgEnvironment,
    );
    proof.syntheticDumpSha256 = hash(await readFile(dump));
    await run(
      command("pg_restore"),
      [
        "--no-owner",
        "--no-acl",
        "--single-transaction",
        "--exit-on-error",
        "--dbname",
        restoredName,
        dump,
      ],
      90000,
      pgEnvironment,
    );
    async function reconcile(label) {
      const value = await snapshot(restoredUrl);
      const compared = compareFinancialFingerprints(
        original.fingerprint,
        value.fingerprint,
        original.catalog,
      );
      if (
        !compared.ok ||
        JSON.stringify(original.sentinels) !==
          JSON.stringify(value.sentinels) ||
        financialCatalogSha256(original.catalog) !==
          financialCatalogSha256(value.catalog)
      )
        throw new Error("RESTORED_DATA_CHANGED");
      const connection = new Client({ connectionString: restoredUrl });
      await connection.connect();
      try {
        const rows = (
          await connection.query(
            'SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
          )
        ).rows;
        if (hash(JSON.stringify(rows)) !== proof.migrationLedger.sha256)
          throw new Error("MIGRATION_LEDGER_CHANGED");
      } finally {
        await connection.end();
      }
      return {
        label,
        financialMetricsCompared: compared.comparedMetrics,
        financialCatalogSha256: financialCatalogSha256(value.catalog),
        financialFingerprintSha256: financialFingerprintSha256(
          value.fingerprint,
          value.catalog,
        ),
        sentinelsMatch: true,
        migrationLedgerUnchanged: true,
      };
    }
    proof.restore = {
      ...(await reconcile("restored")),
      elapsedSeconds: (Date.now() - restoreStarted) / 1000,
    };
    for (const [label, artifact] of [
      ["current", artifacts[0]],
      ["rollback-target", artifacts[1]],
      ["roll-forward", artifacts[0]],
    ]) {
      stage(label);
      if (
        JSON.stringify(
          await compiledIdentity(join(artifact.source, "dist")),
        ) !==
        JSON.stringify({
          compiledJsFiles: artifact.identity.compiledJsFiles,
          compiledJsPathAndHashListSha256:
            artifact.identity.compiledJsPathAndHashListSha256,
        })
      )
        throw new Error("ARTIFACT_CHANGED");
      const smokeStarted = Date.now();
      const apiPort = await freePort();
      const result = await runProcess(
        process.execPath,
        [join(ROOT, "scripts/lib/isolated-artifact-read-smoke.cjs")],
        {
          env: {
            ...environment,
            RESTORE_PROOF_ROOT: ROOT,
            RESTORE_PROOF_CWD: directory,
            RESTORE_PROOF_SOURCE: artifact.source,
            RESTORE_PROOF_SOURCE_SHA: artifact.sha,
            RESTORE_PROOF_API_PORT: String(apiPort),
            DATABASE_URL: restoredUrl,
          },
          timeoutMs: 120000,
        },
      );
      const line = result.stdout
        .split(/\r?\n/u)
        .find((value) => value.startsWith("RESTORE_APP_PROOF="));
      const application = line
        ? JSON.parse(line.slice("RESTORE_APP_PROOF=".length))
        : { status: "MISSING_RESULT" };
      proof.appRuns.push({
        label,
        sourceSha: artifact.sha,
        elapsedSeconds: (Date.now() - smokeStarted) / 1000,
        application,
      });
      if (
        result.exitCode !== 0 ||
        application.status !== "VERIFIED" ||
        !application.databaseReadOnlyVerified ||
        Object.keys(application.network.blockedDuringApplication).length
      )
        throw new Error("ARTIFACT_READ_SMOKE_FAILED");
      proof.appRuns.at(-1).reconciliation = await reconcile(label);
    }
    if (
      new Set(
        proof.appRuns.map(
          (run) => run.application.restoredMenu.productIdentityAndPriceSha256,
        ),
      ).size !== 1
    )
      throw new Error("ARTIFACT_MENU_PARITY_FAILED");
    proof.status = "LOCAL_SYNTHETIC_ARTIFACT_ROLLBACK_VERIFIED";
  } catch (error) {
    proof.status = "FAILED";
    proof.errorCode = /^[A-Z][A-Z0-9_]{1,100}$/u.test(error.message ?? "")
      ? error.message
      : "LOCAL_ARTIFACT_DRILL_FAILED";
    proof.errorMessageSha256 = hash(String(error.message));
    if (/^[A-Z0-9]{5}$/u.test(error.code ?? "")) proof.sqlState = error.code;
    process.exitCode = 1;
  } finally {
    await db?.end().catch(() => {});
    if (directory) {
      try {
        assertOwnedDirectory(
          await realpath(directory),
          await readFile(join(directory, "owner"), "utf8"),
          owner,
        );
        if (pgInitialized) {
          const state = await runProcess(
            pgCtl,
            ["-D", join(directory, "data"), "status"],
            { env: environment, timeoutMs: 10000 },
          );
          if (state.exitCode === 0)
            await run(
              pgCtl,
              [
                "-D",
                join(directory, "data"),
                "-m",
                "fast",
                "-w",
                "-t",
                "30",
                "stop",
              ],
              35000,
            );
          else if (![3, 4].includes(state.exitCode))
            throw new Error("POSTGRES_STOP_UNCONFIRMED");
        }
        for (const link of links) await unlink(link);
        await rm(directory, { recursive: true, force: true });
        proof.cleanup = "STOPPED_AND_REMOVED";
      } catch {
        proof.cleanup = "FAILED";
        proof.status = "FAILED";
        process.exitCode = 1;
      }
    }
    proof.finishedAt = new Date().toISOString();
    proof.elapsedSecondsIncludingBuildAndCleanup =
      (Date.now() - started) / 1000;
    proof.runnerSha256 = hash(await readFile(fileURLToPath(import.meta.url)));
    await reportFile.writeFile(`${JSON.stringify(proof, null, 2)}\n`);
    await reportFile.close();
    console.log(
      JSON.stringify({
        status: proof.status,
        phase: proof.phase,
        errorCode: proof.errorCode,
        report: options.report,
        cleanup: proof.cleanup,
      }),
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
