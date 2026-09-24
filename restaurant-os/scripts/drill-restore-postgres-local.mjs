#!/usr/bin/env node
/** PG18-only fallback: own cluster, loopback port, synthetic fixture, no service. */
import { createHash, randomUUID } from "node:crypto";
import {
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  childEnvironment,
  runProcess,
  sourceFingerprint,
} from "./drill-restore-fixture.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function freeLoopbackPort() {
  const listener = createServer();
  await new Promise((accept, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", accept);
  });
  const port = listener.address().port;
  await new Promise((accept, reject) =>
    listener.close((error) => (error ? reject(error) : accept())),
  );
  return port;
}

export function assertClusterOwnership({
  directory,
  owner,
  expectedOwner,
  temporaryRoot = tmpdir(),
}) {
  if (
    !/^[a-f0-9]{32}$/u.test(expectedOwner) ||
    owner !== expectedOwner ||
    !resolve(directory).startsWith(
      `${resolve(temporaryRoot)}${sep}mawall-pg18-fixture-`,
    )
  )
    throw new Error("CLUSTER_OWNERSHIP_REFUSED");
}

async function main() {
  const [binFlag, binValue, reportFlag, reportValue, ...extra] =
    process.argv.slice(2);
  if (
    binFlag !== "--postgres-bin" ||
    !binValue ||
    reportFlag !== "--report" ||
    !reportValue ||
    extra.length
  )
    throw new Error("Use --postgres-bin <directory> --report <new-file>");
  const reportPath = resolve(reportValue);
  const output = await open(reportPath, "wx", 0o600);
  const started = new Date();
  const result = {
    schemaVersion: 1,
    scope: "LOCAL_SYNTHETIC_PG18_FIXTURE",
    status: "BLOCKED",
    startedAt: started.toISOString(),
    phase: "toolchain",
    toolchain: [],
    checks: [],
    cleanup: { status: "NOT_CREATED" },
    notProven: [
      "AGE_ENCRYPTION_DECRYPTION",
      "S3_PROTOCOL_ROUNDTRIP",
      "LIVE_R2_CONFIGURATION",
      "PRODUCTION_BACKUP_FRESHNESS",
      "PRODUCTION_DATA_RESTORE",
      "CURRENT_APPLICATION_SCHEMA",
      "PRODUCTION_RPO_RTO",
      "APPLICATION_SMOKE_AFTER_RESTORE",
    ],
  };
  let directory, pgCtl, environment;
  const owner = randomUUID().replaceAll("-", "");
  const checked = async (command, args, timeoutMs = 30000) => {
    const response = await runProcess(command, args, {
      env: environment,
      timeoutMs,
      // Windows PG can inherit a pipe after pg_ctl exits; server logs go to -l.
      detachOutputOnExit: command === pgCtl && args.includes("start"),
    });
    if (response.exitCode !== 0)
      throw new Error("LOCAL_POSTGRES_COMMAND_FAILED");
    return response.stdout.trim();
  };
  try {
    const bin = await realpath(binValue);
    environment = childEnvironment();
    const pathKey =
      Object.keys(environment).find((key) => key.toLowerCase() === "path") ??
      "PATH";
    environment[pathKey] = `${bin}${delimiter}${environment[pathKey] ?? ""}`;
    const command = (name) =>
      join(bin, `${name}${process.platform === "win32" ? ".exe" : ""}`);
    pgCtl = command("pg_ctl");
    for (const name of [
      "postgres",
      "initdb",
      "pg_ctl",
      "psql",
      "pg_dump",
      "pg_restore",
    ]) {
      const binary = command(name);
      const version = await checked(binary, ["--version"]);
      if (!/PostgreSQL\) 18\./u.test(version))
        throw new Error("POSTGRES_18_REQUIRED");
      result.toolchain.push({
        name,
        version,
        sha256: createHash("sha256")
          .update(await readFile(binary))
          .digest("hex"),
      });
    }
    result.sources = await sourceFingerprint();
    result.harnessSha256 = createHash("sha256")
      .update(await readFile(fileURLToPath(import.meta.url)))
      .digest("hex");
    directory = await mkdtemp(join(tmpdir(), "mawall-pg18-fixture-"));
    await writeFile(join(directory, "owner"), owner, {
      flag: "wx",
      mode: 0o600,
    });
    result.clusterDirectory = directory;
    result.cleanup.status = "PENDING";
    const data = join(directory, "data");
    result.phase = "initialize";
    process.stdout.write("fixture phase: initialize PG18\n");
    await checked(command("initdb"), [
      "-D",
      data,
      "--username=fixture",
      "--auth=trust",
      "--no-locale",
      "--encoding=UTF8",
    ]);
    const port = await freeLoopbackPort();
    result.port = port;
    result.phase = "start";
    await checked(
      pgCtl,
      [
        "-D",
        data,
        "-l",
        join(directory, "postgres.log"),
        "-w",
        "-t",
        "30",
        "-o",
        `-h 127.0.0.1 -p ${port}`,
        "start",
      ],
      35000,
    );
    for (const name of ["mawall_bkp_test_source", "mawall_bkp_test_restore"])
      await checked(command("createdb"), [
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-U",
        "fixture",
        name,
      ]);
    result.phase = "roundtrip";
    process.stdout.write(
      "fixture phase: real snapshot, pg_dump, pg_restore, reconciliation\n",
    );
    const test = await runProcess(
      process.execPath,
      [
        "--test",
        "--test-reporter=tap",
        join(
          ROOT,
          "services",
          "db-backup",
          "test",
          "integration",
          "postgres-snapshot.integration.test.mjs",
        ),
      ],
      {
        timeoutMs: 90000,
        env: {
          ...environment,
          BKP_POSTGRES_INTEGRATION: "1",
          BKP_TEST_SOURCE_DATABASE_URL: `postgresql://fixture@127.0.0.1:${port}/mawall_bkp_test_source`,
          BKP_TEST_RESTORE_DATABASE_URL: `postgresql://fixture@127.0.0.1:${port}/mawall_bkp_test_restore`,
        },
      },
    );
    result.testOutput = test.stdout.replace(/\r\n/gu, "\n");
    if (
      test.exitCode !== 0 ||
      !/# pass 1\b/u.test(test.stdout) ||
      !/# fail 0\b/u.test(test.stdout) ||
      !/# skipped 0\b/u.test(test.stdout)
    )
      throw new Error("REAL_POSTGRES_FIXTURE_FAILED");
    result.checks = [
      "POSTGRES_SERVER_CLIENT_18",
      "EXPORTED_SNAPSHOT_WITH_CONCURRENT_WRITE",
      "PG_DUMP_CUSTOM",
      "PG_RESTORE_EMPTY_DATABASE",
      "ANALYZE",
      "MIGRATIONS_SENTINELS_FINANCIAL_MATCH",
    ];
    result.status = "PASSED";
  } catch (error) {
    result.status = directory ? "FAILED" : "BLOCKED";
    result.errorCode = error.message;
  } finally {
    if (directory) {
      try {
        assertClusterOwnership({
          directory,
          owner: await readFile(join(directory, "owner"), "utf8"),
          expectedOwner: owner,
        });
        const status = await runProcess(
          pgCtl,
          ["-D", join(directory, "data"), "status"],
          { env: environment, timeoutMs: 10000 },
        );
        if (status.exitCode === 0)
          await checked(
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
        else if (![3, 4].includes(status.exitCode))
          throw new Error("CLUSTER_STOP_UNCONFIRMED");
        await rm(directory, { recursive: true, force: true });
        result.cleanup = { status: "STOPPED_AND_REMOVED", ownerVerified: true };
      } catch (error) {
        result.status = "FAILED";
        result.cleanup = { status: "FAILED", code: error.message };
      }
    }
    result.finishedAt = new Date().toISOString();
    result.elapsedSeconds = (Date.now() - started.getTime()) / 1000;
    await output.writeFile(`${JSON.stringify(result, null, 2)}\n`);
    await output.close();
  }
  process.stdout.write(
    `${JSON.stringify({ status: result.status, phase: result.phase, errorCode: result.errorCode, cleanup: result.cleanup, report: reportPath })}\n`,
  );
  process.exitCode = result.status === "PASSED" ? 0 : 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
