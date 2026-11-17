import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { DeadlineStatus } from '@prisma/client';
import { DatabaseModule } from '../database/database.module';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DomainEventsModule } from '../domain-events/domain-events.module';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { RedisRealtimeEffectPublisher } from '../domain-events/redis-realtime-effect.publisher';
import { ProjectionsModule } from '../projections/projections.module';
import { ProjectionRunner } from '../projections/projection.runner';
import { ORDER_AGGREGATE_TYPE, OrderEventType } from '../orders/order-events';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DeadlineProjection } from './deadline.projection';
import { DeadlineService } from './deadline.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';

/**
 * Fase 2 (prazos) + scan da Fase 3, contra o event store isolado:
 * - order.sent abre prazos de preparo PENDING por item;
 * - order.item.ready resolve;
 * - o monitor varre os vencidos e marca BREACHED + emite deadline.breached.
 * Executa apenas pelo runner de schema descartável da suíte de integração.
 */
describe('DeadlineProjection + breach scan (Fase 2)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let runner: ProjectionRunner;
  let projection: DeadlineProjection;
  let deadlineService: DeadlineService;

  const fixtureId = randomUUID();
  const tenantId = `es-dl-tenant-${fixtureId}`;
  const tenantSlug = `es-dl-${fixtureId}`;
  const orderId = `es-dl-order-${randomUUID()}`;
  const item1 = randomUUID();
  const item2 = randomUUID();
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    process.env.PROJECTIONS_SCHEDULER_ENABLED = 'false';
    process.env.DEADLINE_MONITOR_ENABLED = 'false';

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
        DatabaseModule,
        DomainEventsModule,
        ProjectionsModule,
      ],
      providers: [
        DeadlineProjection,
        DeadlineService,
        // Stub: evita puxar Auth/Settings; o foco do teste é prazo+breach.
        {
          provide: OperationalAlertsService,
          useValue: {
            createOrUpdate: jest.fn(),
            resolveByReference: jest.fn(),
          },
        },
      ],
    })
      .overrideProvider(TenantContextService)
      .useValue(fixture.tenantContext)
      .overrideProvider(RedisRealtimeEffectPublisher)
      .useValue({ isReady: jest.fn().mockReturnValue(false) })
      .compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    runner = moduleRef.get(ProjectionRunner);
    projection = moduleRef.get(DeadlineProjection);
    deadlineService = moduleRef.get(DeadlineService);

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Deadline projection integration fixture',
        slug: tenantSlug,
      },
    });

    await tenantFixture.runInTenant(async () => {
      // order.sent emitido 60min atrás → prazos (prep 5min) já vencidos.
      await prisma.eventStoreEntry.create({
        data: {
          tenantId,
          aggregateType: ORDER_AGGREGATE_TYPE,
          aggregateId: orderId,
          aggregateVersion: 1,
          eventType: OrderEventType.Sent,
          payload: {
            orderId,
            tableSessionId: 'es-dl-session',
            billId: 'es-dl-bill',
            status: 'SENT',
            itemsCount: 2,
            hasProductionItems: true,
            items: [
              { orderItemId: item1, status: 'IN_PREPARATION', prepMinutes: 5 },
              { orderItemId: item2, status: 'IN_PREPARATION', prepMinutes: 5 },
            ],
          },
          occurredAt: new Date(Date.now() - 60 * 60_000),
          correlationId: orderId,
        },
      });
    });
  });

  afterAll(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.operationalDeadline.deleteMany({
        where: { streamId: { in: [item1, item2] } },
      });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({
        where: { tenantId },
      });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await moduleRef.close();
  });

  ti('order.sent abre um prazo PENDING por item de produção', async () => {
    await runner.catchUp(projection);
    const deadlines = await prisma.operationalDeadline.findMany({
      where: { streamId: { in: [item1, item2] } },
    });
    expect(deadlines).toHaveLength(2);
    expect(deadlines.every((d) => d.status === DeadlineStatus.PENDING)).toBe(
      true,
    );
    expect(
      deadlines.every((d) => d.eventType === OrderEventType.ItemReady),
    ).toBe(true);
  });

  ti('order.item.ready resolve o prazo do item', async () => {
    await prisma.eventStoreEntry.create({
      data: {
        tenantId,
        aggregateType: ORDER_AGGREGATE_TYPE,
        aggregateId: orderId,
        aggregateVersion: 2,
        eventType: OrderEventType.ItemReady,
        payload: {
          orderId,
          orderItemIds: [item1],
          status: 'READY',
        },
        occurredAt: new Date(),
        correlationId: orderId,
      },
    });
    await runner.catchUp(projection);

    const d1 = await prisma.operationalDeadline.findFirst({
      where: { streamId: item1 },
    });
    const d2 = await prisma.operationalDeadline.findFirst({
      where: { streamId: item2 },
    });
    expect(d1?.status).toBe(DeadlineStatus.RESOLVED);
    expect(d1?.resolvedAt).not.toBeNull();
    expect(d2?.status).toBe(DeadlineStatus.PENDING);
  });

  ti(
    'o scan marca o prazo vencido como BREACHED e emite deadline.breached',
    async () => {
      const now = new Date();
      await deadlineService.scanBreaches(now);

      const d2 = await prisma.operationalDeadline.findFirst({
        where: { streamId: item2 },
      });
      expect(d2?.status).toBe(DeadlineStatus.BREACHED);
      expect(d2?.breachedAt).not.toBeNull();

      const breachEvent = await prisma.eventStoreEntry.findFirst({
        where: {
          aggregateType: 'Deadline',
          aggregateId: d2!.id,
          eventType: 'deadline.breached',
        },
      });
      expect(breachEvent).not.toBeNull();
    },
  );

  ti(
    'reverte deadline, evento, outbox e alerta quando o alerta falha',
    async () => {
      const branchId = randomUUID();
      const deadlineId = `atomic-${randomUUID()}`;
      const streamId = `atomic-item-${randomUUID()}`;
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Atomic deadline branch',
          slug: `atomic-${randomUUID()}`,
        },
      });
      await prisma.operationalDeadline.create({
        data: {
          id: deadlineId,
          tenantId,
          branchId,
          streamType: 'OrderItem',
          streamId,
          eventType: OrderEventType.ItemReady,
          triggeredBy: `event-${randomUUID()}`,
          expectedAt: new Date(Date.now() - 60_000),
        },
      });
      const realtime = { emitToBranch: jest.fn() };
      const alerts = new OperationalAlertsService(
        prisma,
        {} as never,
        realtime as never,
        {} as never,
      );
      const failingAlerts = {
        createOrUpdate: jest.fn(
          async (
            ...args: Parameters<OperationalAlertsService['createOrUpdate']>
          ) => {
            await alerts.createOrUpdate(...args);
            throw new Error('forced alert failure');
          },
        ),
        publishUpsert: jest.fn(),
      };
      const events = moduleRef.get(DomainEventsService);
      const scopedPrisma = {
        operationalDeadline: {
          findMany: () =>
            prisma.operationalDeadline.findMany({ where: { id: deadlineId } }),
        },
        $transaction: prisma.$transaction.bind(prisma),
      };
      const failingService = new DeadlineService(
        scopedPrisma as never,
        events,
        failingAlerts as never,
      );

      try {
        await expect(failingService.scanBreaches(new Date())).rejects.toThrow(
          'forced alert failure',
        );
        await expect(
          prisma.operationalDeadline.findUnique({ where: { id: deadlineId } }),
        ).resolves.toMatchObject({ status: DeadlineStatus.PENDING });
        await expect(
          prisma.eventStoreEntry.count({
            where: { aggregateType: 'Deadline', aggregateId: deadlineId },
          }),
        ).resolves.toBe(0);
        await expect(
          prisma.outboxEvent.count({
            where: { aggregateType: 'Deadline', aggregateId: deadlineId },
          }),
        ).resolves.toBe(0);
        await expect(
          prisma.operationalAlert.count({ where: { entityId: streamId } }),
        ).resolves.toBe(0);

        const service = new DeadlineService(
          scopedPrisma as never,
          events,
          alerts,
        );
        await expect(service.scanBreaches(new Date())).resolves.toMatchObject({
          breached: 1,
        });
        await expect(
          prisma.operationalAlert.count({ where: { entityId: streamId } }),
        ).resolves.toBe(1);
      } finally {
        await prisma.operationalAlert.deleteMany({
          where: { entityId: streamId },
        });
        await prisma.outboxEvent.deleteMany({
          where: { aggregateType: 'Deadline', aggregateId: deadlineId },
        });
        await prisma.eventStoreEntry.deleteMany({
          where: { aggregateType: 'Deadline', aggregateId: deadlineId },
        });
        await prisma.operationalDeadline.deleteMany({
          where: { id: deadlineId },
        });
        await prisma.branch.deleteMany({ where: { id: branchId } });
      }
    },
  );

  // Pronto pelo tempo (15/11/2026): o item que nasceu numa comanda com prazo
  // da loja chega no `order.sent` com `readyClock: true` e `prepMinutes` = o
  // prazo. A projecao grava a marca; o scan marca BREACHED e guarda o evento,
  // mas quem avisa a Central e o vigia do pronto (`ORDER_READY_OVERDUE`):
  // nenhum `DEADLINE_BREACHED` nasce, nem com a filial preenchida. O item de
  // fora do relogio, no mesmo pedido, segue com o alerta de sempre.
  ti(
    'item do relogio grava metadata.readyClock e vence sem DEADLINE_BREACHED',
    async () => {
      const branchId = randomUUID();
      const clockOrderId = `es-dl-clock-order-${randomUUID()}`;
      const clockedItem = randomUUID();
      const plainItem = randomUUID();
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Ready clock deadline branch',
          slug: `ready-clock-${randomUUID()}`,
        },
      });
      const alertsStub = {
        createOrUpdate: jest.fn().mockResolvedValue({ id: 'alert-plain' }),
        publishUpsert: jest.fn(),
      };
      try {
        await prisma.eventStoreEntry.create({
          data: {
            tenantId,
            branchId,
            aggregateType: ORDER_AGGREGATE_TYPE,
            aggregateId: clockOrderId,
            aggregateVersion: 1,
            eventType: OrderEventType.Sent,
            payload: {
              orderId: clockOrderId,
              tableSessionId: null,
              channel: 'DELIVERY',
              billId: 'es-dl-clock-bill',
              status: 'IN_PREPARATION',
              itemsCount: 2,
              hasProductionItems: true,
              items: [
                {
                  orderItemId: clockedItem,
                  status: 'IN_PREPARATION',
                  prepMinutes: 40,
                  readyClock: true,
                },
                {
                  orderItemId: plainItem,
                  status: 'IN_PREPARATION',
                  prepMinutes: 5,
                },
              ],
            },
            occurredAt: new Date(Date.now() - 60 * 60_000),
            correlationId: clockOrderId,
          },
        });
        await runner.catchUp(projection);

        const clocked = await prisma.operationalDeadline.findFirst({
          where: { streamId: clockedItem },
        });
        const plain = await prisma.operationalDeadline.findFirst({
          where: { streamId: plainItem },
        });
        expect(clocked?.branchId).toBe(branchId);
        expect(clocked?.metadata).toMatchObject({
          orderId: clockOrderId,
          prepMinutes: 40,
          readyClock: true,
        });
        expect(plain?.metadata).toEqual({
          orderId: clockOrderId,
          prepMinutes: 5,
        });

        // Scan so destes dois prazos: o banco da suite e compartilhado.
        const ids = [clocked!.id, plain!.id];
        const scopedPrisma = {
          operationalDeadline: {
            findMany: () =>
              prisma.operationalDeadline.findMany({
                where: { id: { in: ids } },
                orderBy: { expectedAt: 'asc' },
              }),
          },
          $transaction: prisma.$transaction.bind(prisma),
        };
        const service = new DeadlineService(
          scopedPrisma as never,
          moduleRef.get(DomainEventsService),
          alertsStub as never,
        );
        await expect(service.scanBreaches(new Date())).resolves.toEqual({
          scanned: 2,
          breached: 2,
        });

        await expect(
          prisma.operationalDeadline.findUnique({ where: { id: clocked!.id } }),
        ).resolves.toMatchObject({ status: DeadlineStatus.BREACHED });
        await expect(
          prisma.eventStoreEntry.count({
            where: {
              aggregateType: 'Deadline',
              aggregateId: clocked!.id,
              eventType: 'deadline.breached',
            },
          }),
        ).resolves.toBe(1);
        const alertedItems = alertsStub.createOrUpdate.mock.calls.map(
          ([input]: [{ entityId: string }]) => input.entityId,
        );
        expect(alertedItems).toEqual([plainItem]);
      } finally {
        await prisma.operationalDeadline.deleteMany({
          where: { streamId: { in: [clockedItem, plainItem] } },
        });
        await prisma.outboxEvent.deleteMany({
          where: { tenantId, branchId },
        });
        await prisma.eventStoreEntry.deleteMany({
          where: { tenantId, branchId },
        });
        await prisma.branch.deleteMany({ where: { id: branchId } });
      }
    },
  );
});
