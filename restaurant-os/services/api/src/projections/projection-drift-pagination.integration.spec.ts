import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  TenantIntegrationHarness,
  defineTenantIntegrationTest,
} from '../testing/tenant-integration-harness';
import { ProjectionDriftService } from './projection-drift.service';

jest.setTimeout(90_000);
describe('Projection drift keyset snapshot above HTTP budget', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantId = `drift-${randomUUID()}`;
  const scoped = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => scoped);
  let prisma: PrismaService;
  let service: ProjectionDriftService;
  let branchId: string;
  const names = [
    'order_state',
    'bill_state',
    'table_session_state',
    'cash_register_state',
  ];
  beforeAll(async () => {
    if (!/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? ''))
      throw new Error('Disposable database required');
    prisma = new PrismaService(
      new ConfigService({ ...process.env, DATABASE_POOL_SIZE: 4 }),
      fixture.tenantContext,
    );
    await prisma.$connect();
    service = new ProjectionDriftService(prisma);
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: 'Drift corpus', slug: tenantId },
    });
    await scoped.runInTenant(async () => {
      branchId = (
        await prisma.branch.create({
          data: { tenantId, name: 'Synthetic', slug: randomUUID() },
        })
      ).id;
      const ids = Array.from(
        { length: 5003 },
        (_, i) => `bill-${String(i).padStart(6, '0')}`,
      );
      await prisma.order.createMany({
        data: ids.map((id) => ({
          id: `order-${id}`,
          tenantId,
          branchId,
          channel: 'COUNTER',
          createdBy: 'synthetic',
        })),
      });
      await prisma.orderStateView.createMany({
        data: ids.map((id) => ({
          orderId: `order-${id}`,
          tenantId,
          branchId,
          channel: 'COUNTER',
          status: 'DRAFT',
          createdAt: new Date(),
        })),
      });
      await prisma.eventStoreEntry.createMany({
        data: ids.map((id) => ({
          tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: `order-${id}`,
          aggregateVersion: 1,
          eventType: 'order.created',
          payload: {},
        })),
      });
      await prisma.bill.createMany({
        data: ids.map((id) => ({
          id,
          tenantId,
          branchId,
          orderId: `order-${id}`,
          channel: 'COUNTER',
          totalCents: 2000,
        })),
      });
      await prisma.billStateView.createMany({
        data: [...ids.slice(1), 'orphan-first', 'orphan-last'].map((id) => ({
          billId: id,
          tenantId,
          branchId,
          status: 'OPEN',
          channel: 'COUNTER',
          orderId: id.startsWith('bill-') ? `order-${id}` : null,
          totalCents: id === ids[5002] ? 1999 : 2000,
          openedAt: new Date(),
        })),
      });
      // Missing opening in the final page is intentional, so count must not
      // depend on the first 5000 events or the first diagnostic sample.
      await prisma.eventStoreEntry.createMany({
        data: ids.slice(0, -1).map((id) => ({
          tenantId,
          branchId,
          aggregateType: 'Bill',
          aggregateId: id,
          aggregateVersion: 1,
          eventType: 'bill.opened',
          payload: {},
        })),
      });
      for (const name of names)
        await prisma.projectionCheckpoint.upsert({
          where: { name },
          create: { name, subscriptionActive: true, repairRequired: false },
          update: {
            subscriptionActive: true,
            repairRequired: false,
            backfillCursor: 0n,
            backfillUntil: 0n,
          },
        });
    });
  });
  afterAll(async () => {
    if (prisma) {
      await scoped.runInTenant(async () => {
        await prisma.projectionCheckpoint.deleteMany({
          where: { name: { in: names } },
        });
        await prisma.billStateView.deleteMany({ where: { tenantId } });
        await prisma.orderStateView.deleteMany({ where: { tenantId } });
        await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
      await prisma.onModuleDestroy();
    }
  });

  ti(
    'counts late-page mismatch, missing and orphan rows without materializing the whole branch',
    async () => {
      await expect(
        service.inspect({ tenantId, branchId }),
      ).rejects.toMatchObject({
        response: { code: 'PROJECTION_DIAGNOSTIC_BUDGET_EXCEEDED' },
      });
      const before = process.memoryUsage();
      const report = await service.inspectPaged({ tenantId, branchId }, 500, 2);
      expect(report.status).toBe('DRIFTED');
      expect(report.totals).toMatchObject({
        canonicalRows: 10006,
        projectionRows: 10007,
        missingOpeningEvents: 1,
        driftRows: 4,
        mismatchedFields: 1,
      });
      const bill = report.projections.find(
        (projection) => projection.name === 'bill_state',
      )!;
      expect(bill.drift).toMatchObject({
        missingProjectionRows: 1,
        orphanProjectionRows: 2,
        mismatchedRows: 1,
      });
      expect(bill.drift.samples).toHaveLength(2);
      expect(bill.coverage.missingOpeningEventIds).toEqual(['bill-005002']);
      expect(report.diagnostics).toMatchObject({
        strategy: 'snapshot-keyset',
        pageSize: 500,
        pages: 24,
      });
      if (process.env.DRIFT_BENCHMARK_OUTPUT)
        writeFileSync(
          process.env.DRIFT_BENCHMARK_OUTPUT,
          JSON.stringify(
            {
              report,
              beforeMemory: before,
              afterMemory: process.memoryUsage(),
              node: process.version,
              platform: process.platform,
              limits:
                'One isolated synthetic PostgreSQL sample. Before/after process memory is not peak RSS; runtime is not a production SLO.',
            },
            null,
            2,
          ),
        );
    },
  );

  ti(
    'preserves a repeatable snapshot while another connection changes a later page',
    async () => {
      const original = (
        service as unknown as {
          pageIds: (...args: unknown[]) => Promise<string[]>;
        }
      ).pageIds.bind(service);
      const spy = jest.spyOn(
        service as never,
        'pageIds' as never,
      ) as jest.SpyInstance;
      let changed = false;
      spy.mockImplementation(async (...args: unknown[]) => {
        const ids = await original(...args);
        if (!changed && ids.includes('bill-000000')) {
          changed = true;
          await prisma.bill.updateMany({
            where: { tenantId, branchId, id: 'bill-005001' },
            data: { totalCents: 100 },
          });
        }
        return ids;
      });
      try {
        const snapshot = await service.inspectPaged(
          { tenantId, branchId },
          500,
        );
        expect(changed).toBe(true);
        expect(snapshot.totals.mismatchedFields).toBe(1);
      } finally {
        spy.mockRestore();
      }
      const next = await service.inspectPaged({ tenantId, branchId }, 500);
      expect(next.totals.mismatchedFields).toBe(2);
    },
  );
});
