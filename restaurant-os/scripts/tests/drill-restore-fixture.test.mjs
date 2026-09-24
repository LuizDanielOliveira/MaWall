import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertClusterOwnership } from "../drill-restore-postgres-local.mjs";
import {
  assertOwnedContainer,
  childEnvironment,
  cleanupOwned,
  executeFixture,
  parseOptions,
  runProcess,
} from "../drill-restore-fixture.mjs";

const RUN = "a".repeat(32);
const ID = "b".repeat(64);
const OTHER = "c".repeat(64);
const LABEL = "com.mawall.restore-fixture";
const success = (stdout = "") => ({ exitCode: 0, stdout, stderr: "" });
const own = (id) => ({ Id: id, Config: { Labels: { [LABEL]: RUN } } });

test("portable cluster cleanup requires a new TEMP child and its own random marker", () => {
  const directory = join(tmpdir(), "mawall-pg18-fixture-example");
  assert.doesNotThrow(() =>
    assertClusterOwnership({ directory, owner: RUN, expectedOwner: RUN }),
  );
  assert.throws(
    () =>
      assertClusterOwnership({
        directory: tmpdir(),
        owner: RUN,
        expectedOwner: RUN,
      }),
    /CLUSTER_OWNERSHIP_REFUSED/u,
  );
  assert.throws(
    () =>
      assertClusterOwnership({
        directory,
        owner: "other-owner",
        expectedOwner: RUN,
      }),
    /CLUSTER_OWNERSHIP_REFUSED/u,
  );
  assert.throws(
    () =>
      assertClusterOwnership({
        directory: join(directory, "..", "unrelated-data"),
        owner: RUN,
        expectedOwner: RUN,
      }),
    /CLUSTER_OWNERSHIP_REFUSED/u,
  );
});

test("CLI refuses remote Docker, absent image/report and duplicate arguments", () => {
  const options = [
    "--image",
    "mawall-db-backup:fixture",
    "--report",
    "report.json",
  ];
  assert.equal(parseOptions(options).image, "mawall-db-backup:fixture");
  assert.throws(
    () => parseOptions([...options, "--docker-host", "tcp://127.0.0.1:2375"]),
    /LOCAL_DOCKER_REQUIRED/u,
  );
  assert.throws(
    () => parseOptions([...options, "--report", "other.json"]),
    /ARGUMENT_INVALID/u,
  );
  assert.throws(
    () => parseOptions(["--report", "report.json"]),
    /IMAGE_REQUIRED/u,
  );
  assert.throws(() => parseOptions(["--image", "image"]), /REPORT_REQUIRED/u);
});

test("child process environment excludes inherited database, cloud and Docker credentials", () => {
  assert.deepEqual(
    childEnvironment({
      PATH: "bin",
      SystemRoot: "windows",
      DATABASE_URL: "private",
      R2_SECRET_ACCESS_KEY: "private",
      AWS_PROFILE: "production",
      DOCKER_HOST: "remote",
      DOCKER_CONFIG: "private",
      HOME: "private",
      USERPROFILE: "private",
    }),
    { PATH: "bin", SystemRoot: "windows" },
  );
});

test("cleanup requires exact immutable ID and this execution's ownership label", () => {
  assert.doesNotThrow(() => assertOwnedContainer(own(ID), ID, RUN));
  assert.throws(
    () => assertOwnedContainer(own(OTHER), ID, RUN),
    /CLEANUP_OWNERSHIP_REFUSED/u,
  );
  assert.throws(
    () => assertOwnedContainer({ Id: ID, Config: { Labels: {} } }, ID, RUN),
    /CLEANUP_OWNERSHIP_REFUSED/u,
  );
  assert.throws(
    () => assertOwnedContainer(own(ID), "named-container", RUN),
    /CLEANUP_OWNERSHIP_REFUSED/u,
  );
});

test("cleanup preserves an unrelated container and still removes the owned earlier resource", async () => {
  const calls = [];
  const result = await cleanupOwned(
    async (args) => {
      calls.push(args);
      if (args[1] === "inspect")
        return success(
          JSON.stringify([
            args[2] === ID ? own(ID) : { Id: OTHER, Config: { Labels: {} } },
          ]),
        );
      return success();
    },
    [ID, OTHER],
    RUN,
  );
  assert.deepEqual(
    result.map(({ status }) => status),
    ["FAILED", "REMOVED"],
  );
  assert.equal(
    calls.some((args) => args[1] === "rm" && args.includes(OTHER)),
    false,
  );
  assert.deepEqual(calls.at(-1), [
    "container",
    "rm",
    "--force",
    "--volumes",
    ID,
  ]);
});

test("an unavailable daemon blocks before image/container operations", async () => {
  const calls = [];
  const result = await executeFixture({
    image: "fixture",
    fixturePath: "/fixture",
    runId: RUN,
    docker: async (args) => {
      calls.push(args);
      throw new Error("PROCESS_TIMEOUT");
    },
  });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.errorCode, "PROCESS_TIMEOUT");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "version");
  assert.deepEqual(result.cleanup, []);
});

function beforeCreate(args) {
  if (args[0] === "version")
    return success(JSON.stringify({ Os: "linux", Version: "fixture-version" }));
  if (args[0] === "image")
    return success(JSON.stringify([{ Id: "sha256:fixture", RepoDigests: [] }]));
  return null;
}

test("a colliding name is refused, never removed or reused", async () => {
  const calls = [];
  const result = await executeFixture({
    image: "fixture",
    fixturePath: "/fixture",
    runId: RUN,
    docker: async (args) => {
      calls.push(args);
      return beforeCreate(args) ?? success("existing-id");
    },
  });
  assert.equal(result.errorCode, "CONTAINER_NAME_EXISTS");
  assert.equal(
    calls.some((args) => ["create", "rm", "start"].includes(args[1])),
    false,
  );
});

test("failure after PG creation cleans its immutable ID without published ports or a reusable volume", async () => {
  const calls = [];
  const result = await executeFixture({
    image: "fixture",
    fixturePath: "/fixture",
    runId: RUN,
    docker: async (args) => {
      calls.push(args);
      const preflight = beforeCreate(args);
      if (preflight) return preflight;
      if (args[1] === "ls") return success();
      if (args[1] === "create") return success(ID);
      if (args[1] === "start") return { exitCode: 1, stdout: "", stderr: "" };
      if (args[1] === "inspect") return success(JSON.stringify([own(ID)]));
      if (args[1] === "rm") return success();
      throw new Error("unexpected command");
    },
  });
  assert.equal(result.status, "FAILED");
  assert.equal(result.errorCode, "POSTGRES_START_FAILED");
  assert.deepEqual(result.cleanup, [{ id: ID, status: "REMOVED" }]);
  const create = calls.find((args) => args[1] === "create");
  assert.equal(create[create.indexOf("--network") + 1], "none");
  assert.ok(create.includes("--tmpfs"));
  assert.equal(
    create.some((arg) => ["--publish", "-p", "--volume", "-v"].includes(arg)),
    false,
  );
  assert.ok(create.includes("--pull=never"));
});

test("process timeout terminates only its child and returns an explicit error", async () => {
  await assert.rejects(
    runProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      timeoutMs: 100,
    }),
    /PROCESS_TIMEOUT/u,
  );
});

test("an existing evidence file is refused before Docker and remains byte-identical", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "mawall-fixture-report-test-"),
  );
  const report = join(directory, "report.json");
  try {
    await writeFile(report, "original evidence\n");
    const result = await runProcess(process.execPath, [
      fileURLToPath(new URL("../drill-restore-fixture.mjs", import.meta.url)),
      "--image",
      "fixture",
      "--report",
      report,
    ]);
    assert.notEqual(result.exitCode, 0);
    assert.match(result.stderr, /EEXIST/u);
    assert.equal(result.stdout, "");
    assert.equal(await readFile(report, "utf8"), "original evidence\n");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("failed ownership cleanup cannot leave a passing verdict", async () => {
  let creations = 0;
  const ids = [ID, OTHER, "d".repeat(64)];
  const result = await executeFixture({
    image: "fixture",
    fixturePath: "/fixture",
    runId: RUN,
    docker: async (args) => {
      const preflight = beforeCreate(args);
      if (preflight) return preflight;
      if (args[1] === "ls") return success();
      if (args[1] === "create") return success(ids[creations++]);
      if (args[0] === "exec" && args.includes("--version"))
        return success("postgres (PostgreSQL) 18.6");
      if (args[1] === "start" && args.includes("--attach"))
        return success("# pass 2\n# fail 0\n# skipped 0\n");
      if (args[1] === "inspect" && args[2] === ids[2])
        return success(
          JSON.stringify([
            { ...own(ids[2]), State: { Running: false, ExitCode: 0 } },
          ]),
        );
      if (args[1] === "inspect")
        return success(
          JSON.stringify([{ Id: args[2], Config: { Labels: {} } }]),
        );
      return success();
    },
  });
  assert.equal(result.status, "FAILED");
  assert.equal(
    result.cleanup.filter(({ status }) => status === "FAILED").length,
    2,
  );
});
