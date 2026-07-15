import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

describe('Impact cockpit aggregation contract', () => {
  it('agrega no banco e mantém as janelas operacionais indexadas', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'impact', 'impact-aggregation.service.ts'),
      'utf8',
    );
    const migrationsRoot = join(process.cwd(), 'prisma', 'migrations');
    const migration = readdirSync(migrationsRoot)
      .filter((name) => name.includes('_onda3_'))
      .sort()
      .map((name) =>
        readFileSync(join(migrationsRoot, name, 'migration.sql'), 'utf8'),
      )
      .join('\n');

    expect(source).toContain('this.prisma.$transaction(');
    expect(source).toContain("SET LOCAL statement_timeout = '8000ms'");
    expect(source).toContain('tx.$queryRaw<AggregateRow[]>');
    expect(source).toContain('e."eligible" = true');
    expect(source).not.toContain('.findMany(');
    for (const index of [
      'TableSession_tenantId_branchId_closedAt_idx',
      'DeliveryOrder_tenantId_branchId_deliveredAt_idx',
      'Order_tenantId_branchId_sentAt_idx',
      'Bill_tenantId_branchId_closedAt_idx',
      'CashRegister_tenantId_branchId_closedAt_idx',
      'OperationalDeadline_tenantId_branchId_streamType_expectedAt_idx',
      'AiInterventionExposure_tenantId_branchId_eligibleAt_idx',
    ]) {
      expect(migration).toContain(index);
    }
  });
});
