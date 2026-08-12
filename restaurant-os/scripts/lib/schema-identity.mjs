import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Identidade deterministica do corpus Prisma versionado. */
export function schemaIdentity(migrationsDirectory) {
  const migrations = readdirSync(migrationsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (migrations.length === 0) {
    throw new Error('nenhuma migration Prisma encontrada');
  }

  const hash = createHash('sha256');
  for (const name of migrations) {
    hash.update(name);
    hash.update('\0');
    hash.update(readFileSync(join(migrationsDirectory, name, 'migration.sql')));
    hash.update('\0');
  }
  return {
    migrationHead: migrations.at(-1),
    schemaFingerprint: `sha256:${hash.digest('hex').slice(0, 16)}`,
    migrationCount: migrations.length,
  };
}
