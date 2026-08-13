import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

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
