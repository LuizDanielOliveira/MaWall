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
import {
  CASH_REGISTER_AGGREGATE_TYPE,
  CashRegisterEventType,
} from './cash-events';
import { CashRegisterStateProjection } from './cash-register-state.projection';

/**
 * A4 — DoD de rebuild do agregado CashRegister em schema descartável.
 * Cobre opened→closed→reopened sem tocar em dados compartilhados.
 */
describe('CashRegisterStateProjection (rebuild DoD)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let runner: ProjectionRunner;
  let projection: CashRegisterStateProjection;

  const tenantId = 'es-cash-tenant';
  const registerId = `es-cash-${randomUUID()}`;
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
      providers: [CashRegisterStateProjection],
    })
      .overrideProvider(TenantContextService)
      .useValue(fixture.tenantContext)
      .compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    runner = moduleRef.get(ProjectionRunner);
    projection = moduleRef.get(CashRegisterStateProjection);

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Cash register projection test tenant',
        slug: tenantId,
      },
    });
    await tenantFixture.runInTenant(seed);
  });

  afterAll(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.cashRegisterStateView.deleteMany({
        where: { cashRegisterId: registerId },
      });
      await prisma.eventStoreEntry.deleteMany({
        where: {
          aggregateType: CASH_REGISTER_AGGREGATE_TYPE,
          aggregateId: registerId,
        },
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
        aggregateType: CASH_REGISTER_AGGREGATE_TYPE,
        aggregateId: registerId,
        aggregateVersion: version,
        eventType,
        payload,
        occurredAt: new Date(Date.now() - 3_600_000 + offsetMs),
        correlationId: registerId,
      },
    });
  }

  async function seed() {
    await append(
      1,
      CashRegisterEventType.Opened,
      { cashRegisterId: registerId, shiftId: null, openingAmountCents: 10000 },
      0,
    );
    await append(
      2,
      CashRegisterEventType.Closed,
      {
        cashRegisterId: registerId,
        expectedCashCents: 25000,
        countedCashCents: 24500,
        differenceCents: -500,
      },
      30,
    );
    await append(
      3,
      CashRegisterEventType.Reopened,
      { cashRegisterId: registerId },
      40,
    );
  }

  function meaningful(
    row: {
      status: string;
      openingAmountCents: number;
      countedCashCents: number | null;
      closedAt: Date | null;
      lastGlobalSeq: bigint;
    } | null,
  ) {
    expect(row).not.toBeNull();
    return {
      status: row!.status,
      openingAmountCents: row!.openingAmountCents,
      countedCashCents: row!.countedCashCents,
      closedAt: row!.closedAt?.toISOString() ?? null,
      lastGlobalSeq: row!.lastGlobalSeq.toString(),
    };
  }

  ti('catch-up reconstrói o caixa (aberto→fechado→reaberto)', async () => {
    await runner.catchUp(projection);
    const row = await prisma.cashRegisterStateView.findUnique({
      where: { cashRegisterId: registerId },
    });
    // reopened limpa a conferência e volta a OPEN.
    expect(meaningful(row)).toMatchObject({
      status: 'OPEN',
      openingAmountCents: 10000,
      countedCashCents: null,
      closedAt: null,
    });
  });

  ti('rebuild produz estado idêntico ao catch-up', async () => {
    await runner.catchUp(projection);
    const incremental = meaningful(
      await prisma.cashRegisterStateView.findUnique({
        where: { cashRegisterId: registerId },
      }),
    );
    await runner.rebuild(projection);
    const rebuilt = meaningful(
      await prisma.cashRegisterStateView.findUnique({
        where: { cashRegisterId: registerId },
      }),
    );
    expect(rebuilt).toEqual(incremental);
  });
});
