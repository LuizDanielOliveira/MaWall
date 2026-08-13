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
  TABLE_SESSION_AGGREGATE_TYPE,
  TableSessionEventType,
} from './table-session-events';
import { TableSessionStateProjection } from './table-session-state.projection';

/**
 * A3 — DoD de rebuild do agregado TableSession em schema descartável.
 * O runner de integração garante isolamento mesmo durante rebuild global.
 */
describe('TableSessionStateProjection (rebuild DoD)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let runner: ProjectionRunner;
  let projection: TableSessionStateProjection;

  const tenantId = 'es-ts-tenant';
  const sessionId = `es-ts-${randomUUID()}`;
  const tableId = `es-ts-table-${randomUUID()}`;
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
      providers: [TableSessionStateProjection],
    })
      .overrideProvider(TenantContextService)
      .useValue(fixture.tenantContext)
      .compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    runner = moduleRef.get(ProjectionRunner);
    projection = moduleRef.get(TableSessionStateProjection);

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Table session projection test tenant',
        slug: tenantId,
      },
    });
    await tenantFixture.runInTenant(seed);
  });

  afterAll(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.tableSessionStateView.deleteMany({
        where: { tableSessionId: sessionId },
      });
      await prisma.eventStoreEntry.deleteMany({
        where: {
          aggregateType: TABLE_SESSION_AGGREGATE_TYPE,
          aggregateId: sessionId,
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
        aggregateType: TABLE_SESSION_AGGREGATE_TYPE,
        aggregateId: sessionId,
        aggregateVersion: version,
        eventType,
        payload,
        occurredAt: new Date(Date.now() - 3_600_000 + offsetMs),
        correlationId: sessionId,
      },
    });
  }

  async function seed() {
    await append(
      1,
      TableSessionEventType.Opened,
      {
        tableSessionId: sessionId,
        tableId,
        tableCode: 'M1',
        partySize: 4,
        customerId: null,
        waiterId: 'w1',
      },
      0,
    );
    await append(
      2,
      TableSessionEventType.Closed,
      { tableSessionId: sessionId, tableId },
      30,
    );
  }

  function meaningful(
    row: {
      status: string;
      tableId: string;
      partySize: number | null;
      closedAt: Date | null;
      lastGlobalSeq: bigint;
    } | null,
  ) {
    expect(row).not.toBeNull();
    return {
      status: row!.status,
      tableId: row!.tableId,
      partySize: row!.partySize,
      closedAt: row!.closedAt?.toISOString() ?? null,
      lastGlobalSeq: row!.lastGlobalSeq.toString(),
    };
  }

  ti('catch-up reconstrói a sessão (aberta→fechada)', async () => {
    await runner.catchUp(projection);
    const row = await prisma.tableSessionStateView.findUnique({
      where: { tableSessionId: sessionId },
    });
    expect(meaningful(row)).toMatchObject({
      status: 'CLOSED',
      tableId,
      partySize: 4,
    });
    expect(row!.closedAt).not.toBeNull();
  });

  ti('rebuild produz estado idêntico ao catch-up', async () => {
    await runner.catchUp(projection);
    const incremental = meaningful(
      await prisma.tableSessionStateView.findUnique({
        where: { tableSessionId: sessionId },
      }),
    );
    await runner.rebuild(projection);
    const rebuilt = meaningful(
      await prisma.tableSessionStateView.findUnique({
        where: { tableSessionId: sessionId },
      }),
    );
    expect(rebuilt).toEqual(incremental);
  });
});
