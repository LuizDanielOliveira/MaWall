import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

function readCanonicalText(path) {
  return readFileSync(path, "utf8").replace(/\r\n?/gu, "\n");
}

/** Identidade deterministica das migrations E do datamodel Prisma versionado. */
export function schemaIdentity(
  migrationsDirectory,
  schemaPath = join(dirname(migrationsDirectory), "schema.prisma"),
) {
  const migrations = readdirSync(migrationsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (migrations.length === 0) {
    throw new Error("nenhuma migration Prisma encontrada");
  }

  const hash = createHash("sha256");
  for (const name of migrations) {
    hash.update(name);
    hash.update("\0");
    hash.update(
      readCanonicalText(join(migrationsDirectory, name, "migration.sql")),
    );
    hash.update("\0");
  }
  const datamodel = readCanonicalText(schemaPath);
  const datamodelHash = createHash("sha256").update(datamodel).digest("hex");
  hash.update("schema.prisma");
  hash.update("\0");
  hash.update(datamodel);
  hash.update("\0");
  return {
    migrationHead: migrations.at(-1),
    schemaFingerprint: `sha256:${hash.digest("hex").slice(0, 16)}`,
    datamodelFingerprint: `sha256:${datamodelHash}`,
    migrationCount: migrations.length,
  };
}
