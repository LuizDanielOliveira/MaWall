import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { schemaIdentity } from "../lib/schema-identity.mjs";

test("schema identity muda com SQL e publica o ultimo head", () => {
  const directory = mkdtempSync(join(tmpdir(), "mawall-schema-"));
  try {
    const schemaPath = join(directory, "schema.prisma");
    writeFileSync(schemaPath, "model Base { id String @id }\n");
    for (const [name, sql] of [
      ["20260101000000_base", "CREATE TABLE base(id text);"],
      ["20260102000000_next", "ALTER TABLE base ADD COLUMN name text;"],
    ]) {
      const migration = join(directory, name);
      mkdirSync(migration);
      writeFileSync(join(migration, "migration.sql"), sql);
    }
    const first = schemaIdentity(directory, schemaPath);
    assert.equal(first.migrationHead, "20260102000000_next");
    assert.equal(first.migrationCount, 2);
    assert.match(first.schemaFingerprint, /^sha256:[0-9a-f]{16}$/);
    assert.match(first.datamodelFingerprint, /^sha256:[0-9a-f]{64}$/);

    writeFileSync(
      join(directory, "20260102000000_next", "migration.sql"),
      "ALTER TABLE base ADD COLUMN label text;",
    );
    assert.notEqual(
      schemaIdentity(directory, schemaPath).schemaFingerprint,
      first.schemaFingerprint,
    );

    const afterSql = schemaIdentity(directory, schemaPath);
    writeFileSync(schemaPath, "model Base { id String @id\n label String? }\n");
    const afterDatamodel = schemaIdentity(directory, schemaPath);
    assert.notEqual(
      afterDatamodel.schemaFingerprint,
      afterSql.schemaFingerprint,
    );
    assert.notEqual(
      afterDatamodel.datamodelFingerprint,
      afterSql.datamodelFingerprint,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("schema identity canoniza LF e CRLF para ser portavel entre checkouts", () => {
  const lfDirectory = mkdtempSync(join(tmpdir(), "mawall-schema-lf-"));
  const crlfDirectory = mkdtempSync(join(tmpdir(), "mawall-schema-crlf-"));
  try {
    for (const [directory, eol] of [
      [lfDirectory, "\n"],
      [crlfDirectory, "\r\n"],
    ]) {
      writeFileSync(
        join(directory, "schema.prisma"),
        ["model Base {", "  id String @id", "}", ""].join(eol),
      );
      const migration = join(directory, "20260101000000_base");
      mkdirSync(migration);
      writeFileSync(
        join(migration, "migration.sql"),
        ["CREATE TABLE base(", "  id text PRIMARY KEY", ");", ""].join(eol),
      );
    }

    assert.deepEqual(
      schemaIdentity(lfDirectory, join(lfDirectory, "schema.prisma")),
      schemaIdentity(crlfDirectory, join(crlfDirectory, "schema.prisma")),
    );
  } finally {
    rmSync(lfDirectory, { recursive: true, force: true });
    rmSync(crlfDirectory, { recursive: true, force: true });
  }
});

test("release:manifest schema-actual confere e regrava SO o schemaActual pelo schemaIdentity do gate", () => {
  const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
  const cli = join(projectRoot, "scripts", "release-manifest.mjs");
  const directory = mkdtempSync(join(tmpdir(), "mawall-schema-actual-"));
  try {
    const migrations = join(directory, "migrations");
    mkdirSync(migrations);
    writeFileSync(
      join(directory, "schema.prisma"),
      "model Base { id String @id }\n",
    );
    for (const name of ["20260101000000_base", "20260102000000_next"]) {
      mkdirSync(join(migrations, name));
      writeFileSync(join(migrations, name, "migration.sql"), `-- ${name}\n`);
    }
    const original = readFileSync(
      join(projectRoot, "docs", "releases", "rel-00-beta-candidate.json"),
      "utf8",
    );
    const manifestPath = join(directory, "manifest.json");
    writeFileSync(manifestPath, original);
    const run = (...extra) =>
      spawnSync(
        process.execPath,
        [
          cli,
          "schema-actual",
          `--manifest=${manifestPath}`,
          `--migrations=${migrations}`,
          ...extra,
        ],
        { encoding: "utf8" },
      );

    const stale = run();
    assert.equal(stale.status, 1, stale.stderr);
    assert.equal(JSON.parse(stale.stdout).status, "SCHEMA_ACTUAL_STALE");

    const written = run("--write");
    assert.equal(written.status, 0, written.stderr);
    assert.equal(JSON.parse(written.stdout).status, "SCHEMA_ACTUAL_WRITTEN");
    const before = JSON.parse(original);
    const after = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.deepEqual(after.schemaActual, {
      source: "candidate-tree",
      ...schemaIdentity(migrations, join(directory, "schema.prisma")),
    });
    // Nada alem do schemaActual muda: perfil, politica, inventario, promocao.
    assert.deepEqual(
      { ...after, schemaActual: null },
      { ...before, schemaActual: null },
    );

    const current = run();
    assert.equal(current.status, 0, current.stderr);
    assert.equal(JSON.parse(current.stdout).status, "SCHEMA_ACTUAL_CURRENT");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
