import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const migration = join(
  process.cwd(),
  'prisma',
  'migrations',
  '20260714120000_onda3_commercial_integration_platform',
  'migration.sql',
);

describe('ImpactMetricRollup storage contract', () => {
  it('persiste as versões e grades usadas pelo contrato público do cockpit', () => {
    const schema = readFileSync(
      join(process.cwd(), 'prisma', 'schema.prisma'),
      'utf8',
    );
    const sql = readFileSync(migration, 'utf8');

    expect(schema).toContain('formulaVersion    String   @db.VarChar(80)');
    expect(sql).toContain('"formulaVersion" VARCHAR(80) NOT NULL');
    expect(sql).toContain(
      `"qualityGrade" IN ('EXCELLENT', 'GOOD', 'LIMITED', 'INSUFFICIENT')`,
    );
    expect(sql).not.toContain(
      `"qualityGrade" IN ('A', 'B', 'C', 'D', 'INSUFFICIENT')`,
    );
  });
});
