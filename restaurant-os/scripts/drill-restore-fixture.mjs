#!/usr/bin/env node
/** Local synthetic rehearsal. No production credentials, source DB, or R2 access. */
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, open, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OWNER_LABEL = "com.mawall.restore-fixture";
const PG_IMAGE =
  "docker.io/library/postgres:18-bookworm@sha256:7d2695c3aa88e792e8b3b233e7e4adb296a20412c6c0ca361e3edaaacfada108";
const S3_IMAGE =
  "minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e";
const LOCAL_HOSTS = new Set([
  "npipe:////./pipe/dockerDesktopLinuxEngine",
  "npipe:////./pipe/docker_engine",
  "unix:///var/run/docker.sock",
]);
const TEST_FILES = [
  "postgres-snapshot.integration.test.mjs",
  "full-backup-minio.integration.test.mjs",
];

export function parseOptions(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    if (
      !["--image", "--report", "--docker-host"].includes(flag) ||
      !argv[i + 1] ||
      options[flag]
    )
      throw new Error("ARGUMENT_INVALID");
    options[flag] = argv[i + 1];
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,250}$/u.test(options["--image"] ?? ""))
    throw new Error("IMAGE_REQUIRED");
  if (!options["--report"]) throw new Error("REPORT_REQUIRED");
  const host =
    options["--docker-host"] ??
    (process.platform === "win32"
      ? "npipe:////./pipe/dockerDesktopLinuxEngine"
      : "unix:///var/run/docker.sock");
  if (!LOCAL_HOSTS.has(host)) throw new Error("LOCAL_DOCKER_REQUIRED");
  return {
    image: options["--image"],
    report: resolve(options["--report"]),
    host,
  };
}

export function childEnvironment(environment = process.env) {
  return Object.fromEntries(
    Object.entries(environment).filter(([key]) =>
      new Set(["path", "systemroot", "windir", "temp", "tmp", "pathext"]).has(
        key.toLowerCase(),
      ),
    ),
  );
}

export function assertOwnedContainer(inspection, id, runId) {
  if (
    !/^[a-f0-9]{64}$/u.test(id) ||
    inspection.Id !== id ||
    inspection.Config?.Labels?.[OWNER_LABEL] !== runId
  )
    throw new Error("CLEANUP_OWNERSHIP_REFUSED");
}

export function runProcess(
  command,
  args,
  {
    timeoutMs = 15000,
    env = childEnvironment(),
    detachOutputOnExit = false,
  } = {},
) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      env,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    const fail = (code) => {
      clearTimeout(timer);
      child.kill("SIGKILL");
      child.stdout.destroy();
      child.stderr.destroy();
      rejectPromise(new Error(code));
    };
    const timer = setTimeout(() => fail("PROCESS_TIMEOUT"), timeoutMs);
    const capture = (kind, chunk) => {
      if (kind === "out") stdout += chunk;
      else stderr += chunk;
      if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > 256 * 1024) {
        fail("PROCESS_OUTPUT_LIMIT");
      }
    };
    child.stdout
      .setEncoding("utf8")
      .on("data", (chunk) => capture("out", chunk));
    child.stderr
      .setEncoding("utf8")
      .on("data", (chunk) => capture("err", chunk));
    child.once("error", () => {
      clearTimeout(timer);
      rejectPromise(new Error("PROCESS_START_FAILED"));
    });
    child.once(detachOutputOnExit ? "exit" : "close", (exitCode) => {
      clearTimeout(timer);
      if (detachOutputOnExit) {
        child.stdout.destroy();
        child.stderr.destroy();
      }
      resolvePromise({ exitCode, stdout, stderr });
    });
  });
}

/** Deletes only recorded immutable IDs after rechecking their ownership label. */
export async function cleanupOwned(docker, created, runId) {
  const result = [];
  for (const id of [...created].reverse()) {
    try {
      const inspected = await docker(["container", "inspect", id]);
      if (inspected.exitCode !== 0)
        throw new Error("CLEANUP_INSPECTION_FAILED");
      assertOwnedContainer(JSON.parse(inspected.stdout)[0], id, runId);
      const removed = await docker([
        "container",
        "rm",
        "--force",
        "--volumes",
        id,
      ]);
      if (removed.exitCode !== 0) throw new Error("CLEANUP_REMOVE_FAILED");
      result.push({ id, status: "REMOVED" });
    } catch (error) {
      result.push({ id, status: "FAILED", code: error.message });
    }
  }
  return result;
}

export async function executeFixture({
  image,
  docker,
  runId,
  fixturePath,
  progress = () => {},
}) {
  if (!/^[a-f0-9]{32}$/u.test(runId) || /[,\r\n]/u.test(fixturePath))
    throw new Error("FIXTURE_PLAN_INVALID");
  const created = [];
  const evidence = {
    status: "BLOCKED",
    phase: "docker",
    resources: [],
    checks: [],
    cleanup: [],
  };
  const checked = async (args, code, timeoutMs) => {
    const result = await docker(args, { timeoutMs });
    if (result.exitCode !== 0) throw new Error(code);
    return result.stdout.trim();
  };
  const create = async (role, args) => {
    const name = `mawall-fixture-${runId}-${role}`;
    // Never remove an existing name. Docker create is itself an atomic refusal.
    const existing = await checked(
      [
        "container",
        "ls",
        "--all",
        "--filter",
        `name=^/${name}$`,
        "--format",
        "{{.ID}}",
      ],
      "CONTAINER_INVENTORY_FAILED",
    );
    if (existing) throw new Error("CONTAINER_NAME_EXISTS");
    const id = await checked(
      [
        "container",
        "create",
        "--pull=never",
        "--name",
        name,
        "--label",
        `${OWNER_LABEL}=${runId}`,
        ...args,
      ],
      "CONTAINER_CREATE_FAILED",
    );
    if (!/^[a-f0-9]{64}$/u.test(id)) throw new Error("CONTAINER_ID_INVALID");
    created.push(id);
    evidence.resources.push({ role, id, name });
    return id;
  };
  try {
    const server = JSON.parse(
      await checked(
        ["version", "--format", "{{json .Server}}"],
        "DOCKER_UNAVAILABLE",
        12000,
      ),
    );
    if (server.Os !== "linux") throw new Error("LINUX_ENGINE_REQUIRED");
    evidence.dockerVersion = server.Version;
    evidence.phase = "images";
    progress(evidence.phase);
    evidence.images = [];
    for (const ref of [image, PG_IMAGE, S3_IMAGE]) {
      const metadata = JSON.parse(
        await checked(["image", "inspect", ref], "LOCAL_IMAGE_MISSING"),
      )[0];
      evidence.images.push({
        reference: ref,
        id: metadata.Id,
        digests: metadata.RepoDigests ?? [],
      });
    }
    evidence.phase = "postgres";
    progress(evidence.phase);
    const pg = await create("pg", [
      "--network",
      "none",
      "--tmpfs",
      "/var/lib/postgresql:rw,nosuid,nodev,size=536870912",
      "-e",
      "POSTGRES_HOST_AUTH_METHOD=trust",
      "-e",
      "POSTGRES_DB=mawall_bkp_test_source",
      PG_IMAGE,
    ]);
    await checked(["container", "start", pg], "POSTGRES_START_FAILED");
    let ready = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      const check = await docker([
        "exec",
        pg,
        "pg_isready",
        "-U",
        "postgres",
        "-d",
        "mawall_bkp_test_source",
      ]);
      if (check.exitCode === 0) {
        ready = true;
        break;
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    }
    if (!ready) throw new Error("POSTGRES_NOT_READY");
    evidence.postgresVersion = await checked(
      ["exec", pg, "postgres", "--version"],
      "POSTGRES_VERSION_FAILED",
    );
    if (!/PostgreSQL\) 18\./u.test(evidence.postgresVersion))
      throw new Error("POSTGRES_18_REQUIRED");
    await checked(
      ["exec", pg, "createdb", "-U", "postgres", "mawall_bkp_test_restore"],
      "RESTORE_DATABASE_CREATE_FAILED",
    );
    evidence.phase = "minio";
    progress(evidence.phase);
    const s3 = await create("s3", [
      "--network",
      `container:${pg}`,
      "--tmpfs",
      "/data:rw,nosuid,nodev,size=268435456",
      "-e",
      "MINIO_ROOT_USER=fixture-local-access",
      "-e",
      "MINIO_ROOT_PASSWORD=fixture-local-secret-only",
      S3_IMAGE,
      "server",
      "/data",
      "--address",
      ":9000",
    ]);
    await checked(["container", "start", s3], "MINIO_START_FAILED");
    const runner = await create("runner", [
      "--network",
      `container:${pg}`,
      "--mount",
      `type=bind,src=${fixturePath},dst=/fixture,readonly`,
      "--entrypoint",
      "/usr/local/bin/node",
      "-e",
      "BKP_POSTGRES_INTEGRATION=1",
      "-e",
      "BKP_FULL_INTEGRATION=1",
      "-e",
      "BKP_TEST_SOURCE_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/mawall_bkp_test_source",
      "-e",
      "BKP_TEST_RESTORE_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/mawall_bkp_test_restore",
      "-e",
      "BKP_TEST_S3_ENDPOINT=http://127.0.0.1:9000",
      "-e",
      "BKP_TEST_S3_BUCKET=mawall-bkp-test-roundtrip",
      "-e",
      "BKP_TEST_S3_ACCESS_KEY_ID=fixture-local-access",
      "-e",
      "BKP_TEST_S3_SECRET_ACCESS_KEY=fixture-local-secret-only",
      image,
      "--input-type=module",
      "-e",
      `
      import { spawnSync } from 'node:child_process';
      let ready = false;
      for (let i = 0; i < 60; i++) {
        try { if ((await fetch('http://127.0.0.1:9000/minio/health/ready')).ok) { ready = true; break; } } catch {}
        await new Promise(r => setTimeout(r, 500));
      }
      if (!ready) throw new Error('MINIO_NOT_READY');
      const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ${TEST_FILES.map((name) => JSON.stringify(`/fixture/test/integration/${name}`)).join(",")}], { stdio: 'inherit' });
      process.exit(result.status ?? 1);
    `,
    ]);
    evidence.phase = "roundtrip";
    progress(evidence.phase);
    const test = await docker(["container", "start", "--attach", runner], {
      timeoutMs: 180000,
    });
    evidence.testOutput = test.stdout.replace(/\r\n/gu, "\n");
    const state = JSON.parse(
      await checked(
        ["container", "inspect", runner],
        "RUNNER_INSPECTION_FAILED",
      ),
    )[0].State;
    if (
      test.exitCode !== 0 ||
      state.Running ||
      state.ExitCode !== 0 ||
      !/# pass 2\b/u.test(test.stdout) ||
      !/# fail 0\b/u.test(test.stdout) ||
      !/# skipped 0\b/u.test(test.stdout)
    )
      throw new Error("ROUNDTRIP_FAILED");
    evidence.checks = [
      "EXPORTED_SNAPSHOT_WITH_CONCURRENT_WRITE",
      "PG_DUMP_CUSTOM",
      "AGE_ENCRYPT_DECRYPT",
      "S3_PUT_HEAD_GET_COPY",
      "PG_RESTORE_NEW_DATABASE",
      "MIGRATIONS_SENTINELS_FINANCIAL_MATCH",
      "INVALID_STORAGE_TOKEN_REJECTED",
    ];
    evidence.status = "PASSED";
  } catch (error) {
    evidence.status = created.length ? "FAILED" : "BLOCKED";
    evidence.errorCode = error.message;
  } finally {
    evidence.cleanup = await cleanupOwned(docker, created, runId);
    if (evidence.cleanup.some((item) => item.status !== "REMOVED"))
      evidence.status = "FAILED";
  }
  return evidence;
}

export async function sourceFingerprint() {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files.push(path);
      else throw new Error("SOURCE_SYMLINK_REFUSED");
    }
  }
  await walk(join(ROOT, "services", "db-backup"));
  files.push(fileURLToPath(import.meta.url));
  const hashes = [];
  for (const file of files.sort())
    hashes.push({
      path: file
        .slice(ROOT.length + 1)
        .split(sep)
        .join("/"),
      sha256: createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
    });
  return {
    files: hashes,
    sha256: createHash("sha256").update(JSON.stringify(hashes)).digest("hex"),
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const started = new Date();
  // Reserve the evidence path before any Docker command, without overwriting.
  const reportFile = await open(options.report, "wx", 0o600);
  let config;
  try {
    config = await mkdtemp(join(tmpdir(), "mawall-fixture-docker-"));
    // Empty Docker config avoids loading registry credentials or saved contexts.
    const docker = (args, settings) =>
      runProcess(
        "docker",
        ["--config", config, "--host", options.host, ...args],
        settings,
      );
    const sources = await sourceFingerprint();
    const result = await executeFixture({
      ...options,
      docker,
      runId: randomUUID().replaceAll("-", ""),
      fixturePath: join(ROOT, "services", "db-backup"),
      progress: (phase) => process.stdout.write(`fixture phase: ${phase}\n`),
    });
    const report = {
      schemaVersion: 1,
      scope: "LOCAL_SYNTHETIC_FIXTURE",
      startedAt: started.toISOString(),
      finishedAt: new Date().toISOString(),
      elapsedSeconds: (Date.now() - started.getTime()) / 1000,
      sources,
      ...result,
      notProven: [
        "PRODUCTION_BACKUP_FRESHNESS",
        "LIVE_R2_CONFIGURATION",
        "PRODUCTION_DATA_RESTORE",
        "CURRENT_APPLICATION_SCHEMA",
        "PRODUCTION_RPO_RTO",
        "APPLICATION_SMOKE_AFTER_RESTORE",
      ],
    };
    await reportFile.writeFile(`${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(
      `${JSON.stringify({ status: report.status, phase: report.phase, errorCode: report.errorCode, report: options.report })}\n`,
    );
    process.exitCode = report.status === "PASSED" ? 0 : 1;
  } finally {
    await reportFile.close();
    if (config) {
      if (
        !config.startsWith(`${resolve(tmpdir())}${sep}mawall-fixture-docker-`)
      )
        throw new Error("CONFIG_CLEANUP_REFUSED");
      await rm(config, { recursive: true, force: true });
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
