import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATION = '20260925140000_operational_snapshot_drop_short_index';
const SHORT_INDEX =
  'OperationalMetricSnapshot_tenantId_branchId_capturedAt_idx';

function executableStatements(sql: string): string[] {
  return sql
    .replace(/--.*$/gm, '')
    .split(';')
    .map((statement) => statement.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function modelBody(schema: string, model: string): string {
  const start = schema.indexOf(`model ${model} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return schema.slice(start, schema.indexOf('\n}', start));
}

describe('OperationalMetricSnapshot short index removal', () => {
  it('drops only the short index, concurrently, in a one-command migration', () => {
    const sql = readFileSync(
      join(process.cwd(), 'prisma', 'migrations', MIGRATION, 'migration.sql'),
      'utf8',
    );

    // CONCURRENTLY is forbidden inside a transaction block, and a string with
    // several commands becomes an implicit one.
    expect(executableStatements(sql)).toEqual([
      `DROP INDEX CONCURRENTLY IF EXISTS "${SHORT_INDEX}"`,
    ]);
  });

  it('keeps the long index that serves the same prefix', () => {
    const body = modelBody(
      readFileSync(join(process.cwd(), 'prisma', 'schema.prisma'), 'utf8'),
      'OperationalMetricSnapshot',
    );

    expect(body).toContain('@@index([tenantId, branchId, capturedAt, id])');
    expect(body).not.toMatch(/@@index\(\[tenantId, branchId, capturedAt\]\)/);
  });
});
