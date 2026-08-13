import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import type { PrismaService } from '../database/prisma.service';
import { resolveTenantRawSqlIntent } from '../database/tenant-guard.extension';
import { holdBillRowLock, journeyConfigService } from './journey-harness';

const TENANT_ID = 'tenant-jornada';
const OTHER_TENANT_ID = 'tenant-alheio';
const BRANCH_ID = 'branch-jornada';
const BILL_ID = 'bill-jornada';

describe('Journey harness tenant boundaries', () => {
  it('habilita efetivamente o mapa exigido pela jornada de delivery', () => {
    const config = journeyConfigService(
      'postgresql://journey@localhost:5432/journey_test',
    );

    expect(
      resolveReleaseCapabilitiesFrom((key) => config.get(key))
        .PUBLIC_ADDRESS_MAP,
    ).toBe(true);
  });

  it('trava a conta por id + tenant + filial e não autoriza outro TenantScope', async () => {
    const statements: unknown[] = [];
    const tx = {
      $queryRaw(statement: unknown) {
        statements.push(statement);
        return Promise.resolve([{ id: BILL_ID }]);
      },
    };
    const prisma = {
      $transaction(callback: (client: typeof tx) => Promise<void>) {
        return callback(tx);
      },
    } as unknown as PrismaService;

    const holder = holdBillRowLock(prisma, BILL_ID, TENANT_ID, BRANCH_ID);
    await holder.acquired;

    const statement = statements[0];
    expect(resolveTenantRawSqlIntent('$queryRaw', [statement], TENANT_ID)).toBe(
      'tenant-predicate',
    );
    expect(
      resolveTenantRawSqlIntent('$queryRaw', [statement], OTHER_TENANT_ID),
    ).toBeNull();

    const raw = statement as {
      strings: readonly string[];
      values: readonly unknown[];
    };
    const sql = raw.strings.join('?');
    expect(sql).toContain('WHERE "id" = ?');
    expect(sql).toContain('AND "tenantId" = ?');
    expect(sql).toContain('AND "branchId" = ?');
    expect(sql).toContain('FOR UPDATE');
    expect(raw.values).toEqual([BILL_ID, TENANT_ID, BRANCH_ID]);

    holder.release();
    await holder.done;
  });

  it('propaga falha anterior ao lock sem aguardar o timeout global do Jest', async () => {
    const failure = new Error('raw lock recusado');
    const prisma = {
      $transaction() {
        return Promise.reject(failure);
      },
    } as unknown as PrismaService;

    const holder = holdBillRowLock(prisma, BILL_ID, TENANT_ID, BRANCH_ID);

    await expect(holder.acquired).rejects.toBe(failure);
    await expect(holder.done).rejects.toBe(failure);
  });
});
