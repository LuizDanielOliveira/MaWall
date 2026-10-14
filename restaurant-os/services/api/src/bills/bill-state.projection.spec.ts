import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { DatabaseModule } from '../database/database.module';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { ProjectionsModule } from '../projections/projections.module';
import { ProjectionRunner } from '../projections/projection.runner';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BILL_AGGREGATE_TYPE, BillEventType } from './bill-events';
import { BillStateProjection } from './bill-state.projection';

/**
 * A2 — DoD de rebuild do agregado Bill contra o event store isolado: reproduzir
 * o stream e garantir catch-up == rebuild idêntico em schema descartável.
 */
describe('BillStateProjection (rebuild DoD)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let runner: ProjectionRunner;
  let projection: BillStateProjection;

  const tenantId = 'es-bill-tenant';
  const billId = `es-bill-${randomUUID()}`;
  const tableSessionId = `es-bill-session-${randomUUID()}`;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    process.env.PROJECTIONS_SCHEDULER_ENABLED = 'false';

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
        DatabaseModule,
        ProjectionsModule,
      ],
      providers: [BillStateProjection],
    })
      .overrideProvider(TenantContextService)
      .useValue(fixture.tenantContext)
      .compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    runner = moduleRef.get(ProjectionRunner);
    projection = moduleRef.get(BillStateProjection);

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Bill projection test tenant',
        slug: tenantId,
      },
    });
    await tenantFixture.runInTenant(seed);
  });

  afterAll(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.billStateView.deleteMany({ where: { billId } });
      await prisma.eventStoreEntry.deleteMany({
        where: { aggregateType: BILL_AGGREGATE_TYPE, aggregateId: billId },
      });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await moduleRef.close();
  });

  async function append(
    version: number,
    eventType: string,
    payload: Prisma.InputJsonValue,
    offsetMs: number,
  ) {
    await prisma.eventStoreEntry.create({
      data: {
        tenantId,
        aggregateType: BILL_AGGREGATE_TYPE,
        aggregateId: billId,
        aggregateVersion: version,
        eventType,
        payload,
        occurredAt: new Date(Date.now() - 3_600_000 + offsetMs),
        correlationId: billId,
      },
    });
  }

  async function seed() {
    await append(1, BillEventType.Opened, { billId, tableSessionId }, 0);
    await append(
      2,
      BillEventType.PaymentRequested,
      {
        billId,
        tableSessionId,
        status: 'PAYMENT_REQUESTED',
        totalCents: 1000,
        paidCents: 0,
      },
      10,
    );
    await append(
      3,
      BillEventType.PaymentRegistered,
      {
        billId,
        tableSessionId,
        status: 'PAID',
        totalCents: 1000,
        paidCents: 1000,
      },
      20,
    );
    await append(
      4,
      BillEventType.Closed,
      { billId, tableSessionId, status: 'CLOSED' },
      30,
    );
  }

  function meaningful(
    row: {
      status: string;
      totalCents: number;
      paidCents: number;
      paidAt: Date | null;
      closedAt: Date | null;
      lastGlobalSeq: bigint;
    } | null,
  ) {
    expect(row).not.toBeNull();
    return {
      status: row!.status,
      totalCents: row!.totalCents,
      paidCents: row!.paidCents,
      paidAt: row!.paidAt?.toISOString() ?? null,
      closedAt: row!.closedAt?.toISOString() ?? null,
      lastGlobalSeq: row!.lastGlobalSeq.toString(),
    };
  }

  ti(
    'catch-up reconstrói o lifecycle do Bill (aberto→pago→fechado)',
    async () => {
      await runner.catchUp(projection);
      const row = await prisma.billStateView.findUnique({ where: { billId } });
      expect(meaningful(row)).toMatchObject({
        status: 'CLOSED',
        totalCents: 1000,
        paidCents: 1000,
      });
      expect(row!.paidAt).not.toBeNull();
      expect(row!.closedAt).not.toBeNull();
    },
  );

  ti('rebuild produz estado idêntico ao catch-up', async () => {
    await runner.catchUp(projection);
    const incremental = meaningful(
      await prisma.billStateView.findUnique({ where: { billId } }),
    );
    await runner.rebuild(projection);
    const rebuilt = meaningful(
      await prisma.billStateView.findUnique({ where: { billId } }),
    );
    expect(rebuilt).toEqual(incremental);
  });

  ti(
    'historical and v2 reversals converge after rebuild and keep CLOSED',
    async () => {
      const closed = await prisma.billStateView.findUniqueOrThrow({
        where: { billId },
      });
      await append(
        5,
        BillEventType.PaymentReversed,
        {
          billId,
          paymentId: 'payment',
          reversalId: 'legacy',
          kind: 'REFUND',
          amountCents: 400,
        },
        40,
      );
      await runner.catchUp(projection, 1);
      expect(
        await prisma.billStateView.findUnique({ where: { billId } }),
      ).toMatchObject({
        status: 'CLOSED',
        paidCents: 600,
        paidAt: null,
        closedAt: closed.closedAt,
      });
      await append(
        6,
        BillEventType.PaymentReversed,
        {
          billId,
          paymentId: 'payment',
          reversalId: 'absolute',
          kind: 'REFUND',
          amountCents: 300,
          status: 'CLOSED',
          totalCents: 1000,
          paidCents: 300,
        },
        50,
      );
      await runner.catchUp(projection, 1);
      const incremental = meaningful(
        await prisma.billStateView.findUnique({ where: { billId } }),
      );
      expect(incremental).toMatchObject({
        status: 'CLOSED',
        paidCents: 300,
        paidAt: null,
      });
      expect((await runner.catchUp(projection)).applied).toBe(0);
      await runner.rebuild(projection);
      expect(
        meaningful(
          await prisma.billStateView.findUnique({ where: { billId } }),
        ),
      ).toEqual(incremental);
    },
  );
});
