import assert from "node:assert/strict";
import test from "node:test";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { childEnvironment } from "../drill-restore-fixture.mjs";
import {
  assertArtifactWindow,
  assertLocalDatabase,
  assertOwnedDirectory,
  hashProcessOutput,
  parseOptions,
} from "../drill-artifact-rollback-local.mjs";

test("artifact lockfile hashing streams more than the captured-command output limit", async () => {
  const bytes = Buffer.alloc(512 * 1024, 97);
  const actual = await hashProcessOutput(
    process.execPath,
    ["-e", "process.stdout.write(Buffer.alloc(512 * 1024, 97))"],
    childEnvironment(),
  );
  assert.equal(actual, createHash("sha256").update(bytes).digest("hex"));
  await assert.rejects(
    () =>
      hashProcessOutput(
        process.execPath,
        ["-e", "process.stdout.write('partial');process.exit(1)"],
        childEnvironment(),
      ),
    /GIT_FILE_READ_FAILED/u,
  );
});

test("artifact drill requires two different full commit identities and no database argument", () => {
  const args = [
    "--postgres-bin",
    "pg",
    "--current-sha",
    "a".repeat(40),
    "--target-sha",
    "b".repeat(40),
    "--report",
    "proof.json",
  ];
  assert.equal(parseOptions(args).targetSha, "b".repeat(40));
  for (const invalid of [
    [],
    [...args, "--database-url", "anything"],
    [...args, "--target-sha", "c".repeat(40)],
    args.map((value) => (value === "b".repeat(40) ? "a".repeat(40) : value)),
    args.map((value) => (value === "b".repeat(40) ? "short" : value)),
  ])
    assert.throws(() => parseOptions(invalid));
});

test("artifact rollback refuses every schema difference and non-ancestor", () => {
  assert.doesNotThrow(() =>
    assertArtifactWindow({ ancestor: true, changedSchemaPaths: "" }),
  );
  assert.throws(
    () => assertArtifactWindow({ ancestor: false, changedSchemaPaths: "" }),
    /NOT_ANCESTOR/u,
  );
  for (const path of [
    "prisma/schema.prisma",
    "prisma/migrations/one/migration.sql",
    "prisma/tenant-isolation.contract.json",
  ])
    assert.throws(
      () => assertArtifactWindow({ ancestor: true, changedSchemaPaths: path }),
      /SCHEMA_CHANGED/u,
    );
});

test("local database guard binds literal host, random port, database name and protocol", () => {
  const name = `mawall_test_drill_${"a".repeat(32)}`;
  const valid = new URL(`postgresql://127.0.0.1:55432/${name}`);
  valid.username = "drill";
  valid.password = "synthetic-fixture";
  assert.doesNotThrow(() => assertLocalDatabase(valid, 55432, name));
  for (const [key, value] of [
    ["hostname", "localhost"],
    ["hostname", "production.internal"],
    ["hostname", "[::1]"],
    ["port", "5432"],
    ["pathname", "/production"],
    ["username", "postgres"],
    ["search", "?host=production.internal"],
    ["hash", "#anything"],
    ["password", ""],
  ]) {
    const changed = new URL(valid);
    changed[key] = value;
    assert.throws(
      () => assertLocalDatabase(changed, 55432, name),
      /LOCAL_DATABASE_REFUSED/u,
    );
  }
});

test("cleanup requires a matching owner in a direct child of the temporary root", () => {
  const owner = "a".repeat(32);
  const directory = join(tmpdir(), "mawall-artifact-rollback-fixture");
  assert.doesNotThrow(() => assertOwnedDirectory(directory, owner, owner));
  for (const target of [
    tmpdir(),
    resolve(tmpdir(), ".."),
    join(directory, "child"),
    join(tmpdir(), "another-fixture"),
  ])
    assert.throws(
      () => assertOwnedDirectory(target, owner, owner),
      /OWNERSHIP_REFUSED/u,
    );
  assert.throws(
    () => assertOwnedDirectory(directory, "b".repeat(32), owner),
    /OWNERSHIP_REFUSED/u,
  );
});

test("read-smoke retains the egress barriers and read-only database checks", async () => {
  const source = await readFile(
    new URL("../lib/isolated-artifact-read-smoke.cjs", import.meta.url),
    "utf8",
  );
  for (const guard of [
    "EGRESS_BLOCKED",
    "tcp",
    "tls",
    "dns",
    "udp",
    "http2",
    "https",
    "subprocess",
    "worker",
    "nonloopback-listen",
    "APP_DATABASE_NOT_READ_ONLY",
    "APPLICATION_ATTEMPTED_FORBIDDEN_EGRESS",
    "ISOLATED_ARTIFACT_TARGET_REFUSED",
  ])
    assert.ok(source.includes(guard), guard);
  assert.doesNotMatch(source, /railway|S3Client|GetObjectCommand|\.agekey/iu);
});
