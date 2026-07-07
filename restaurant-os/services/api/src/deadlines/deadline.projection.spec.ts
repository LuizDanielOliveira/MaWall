import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { DeadlineStatus, Prisma } from '@prisma/client';
import { DatabaseModule } from '../database/database.module';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsModule } from '../domain-events/domain-events.module';
import { ProjectionsModule } from '../projections/projections.module';
import { ProjectionRunner } from '../projections/projection.runner';
import { ORDER_AGGREGATE_TYPE, OrderEventType } from '../orders/order-events';
import { DeadlineProjection } from './deadline.projection';
import { DeadlineService } from './deadline.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';

/**
 * Fase 2 (prazos) + scan da Fase 3, contra o event store REAL:
 * - order.sent abre prazos de preparo PENDING por item;
 * - order.item.ready resolve;
 * - o monitor varre os vencidos e marca BREACHED + emite deadline.breached.
 * Requer Postgres de dev. Isolado por aggregateId aleatório, auto-limpante.
 */
describe('DeadlineProjection + breach scan (Fase 2)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let runner: ProjectionRunner;
  let projection: DeadlineProjection;
  let deadlineService: DeadlineService;

  const tenantId = 'es-dl-tenant';
  const orderId = `es-dl-order-${randomUUID()}`;
  const item1 = randomUUID();
  const item2 = randomUUID();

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
    }).compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    runner = moduleRef.get(ProjectionRunner);
    projection = moduleRef.get(DeadlineProjection);
    deadlineService = moduleRef.get(DeadlineService);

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

  afterAll(async () => {
    const ids = (
      await prisma.operationalDeadline.findMany({
        where: { streamId: { in: [item1, item2] } },
        select: { id: true },
      })
    ).map((d) => d.id);

    await prisma.operationalDeadline.deleteMany({
      where: { streamId: { in: [item1, item2] } },
    });
    await prisma.eventStoreEntry.deleteMany({
      where: { aggregateType: ORDER_AGGREGATE_TYPE, aggregateId: orderId },
    });
    if (ids.length) {
      await prisma.eventStoreEntry.deleteMany({
        where: { aggregateType: 'Deadline', aggregateId: { in: ids } },
      });
    }
    await moduleRef.close();
  });

  it('order.sent abre um prazo PENDING por item de produção', async () => {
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

  it('order.item.ready resolve o prazo do item', async () => {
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

  it('o scan marca o prazo vencido como BREACHED e emite deadline.breached', async () => {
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
  });
});
