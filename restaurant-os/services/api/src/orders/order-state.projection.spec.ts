import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { DatabaseModule } from '../database/database.module';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { ProjectionsModule } from '../projections/projections.module';
import { ProjectionRunner } from '../projections/projection.runner';
import { ProjectionScheduler } from '../projections/projection.scheduler';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { ORDER_AGGREGATE_TYPE, OrderEventType } from './order-events';
import { OrderStateProjection } from './order-state.projection';
import { OrderItemStateProjection } from './order-item-state.projection';

/**
 * Prova o DoD da Fase 1 (spine event-sourced) contra event store isolado:
 * reproduzir os eventos do agregado Order e garantir que o catch-up incremental
 * e o rebuild (drop + replay do zero) produzem estado IDÊNTICO.
 *
 * O runner cria um schema exclusivo, aplica migrations e o remove ao final.
 */
describe('OrderStateProjection (rebuild DoD)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let runner: ProjectionRunner;
  let projection: OrderStateProjection;
  let itemProjection: OrderItemStateProjection;

  const tenantId = 'es-test-tenant';
  const orderId = `es-test-order-${randomUUID()}`;
  const tableSessionId = `es-test-session-${randomUUID()}`;
  const items = [randomUUID(), randomUUID(), randomUUID()];
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    // Desliga o worker de projeções: o teste dirige catch-up/rebuild manualmente.
    process.env.PROJECTIONS_SCHEDULER_ENABLED = 'false';

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
        DatabaseModule,
        ProjectionsModule,
      ],
      providers: [OrderStateProjection, OrderItemStateProjection],
    })
      .overrideProvider(TenantContextService)
      .useValue(fixture.tenantContext)
      .compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    runner = moduleRef.get(ProjectionRunner);
    projection = moduleRef.get(OrderStateProjection);
    itemProjection = moduleRef.get(OrderItemStateProjection);

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Order projection test tenant',
        slug: tenantId,
      },
    });
    await tenantFixture.runInTenant(seedOrderStream);
  });

  afterAll(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.orderItemStateView.deleteMany({ where: { orderId } });
      await prisma.orderStateView.deleteMany({ where: { orderId } });
      await prisma.eventStoreEntry.deleteMany({
        where: { aggregateType: ORDER_AGGREGATE_TYPE, aggregateId: orderId },
      });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await moduleRef.close();
  });

  async function appendEvent(
    version: number,
    eventType: string,
    payload: Prisma.InputJsonValue,
    occurredAt: Date,
  ) {
    await prisma.eventStoreEntry.create({
      data: {
        tenantId,
        branchId: null,
        aggregateType: ORDER_AGGREGATE_TYPE,
        aggregateId: orderId,
        aggregateVersion: version,
        eventType,
        payload,
        occurredAt,
        correlationId: orderId,
      },
    });
  }

  async function seedOrderStream() {
    const t0 = Date.now();
    const at = (offsetMs: number) => new Date(t0 + offsetMs);

    await appendEvent(
      1,
      OrderEventType.Created,
      { orderId, tableSessionId, status: 'DRAFT' },
      at(0),
    );
    await appendEvent(
      2,
      OrderEventType.ItemAdded,
      {
        orderId,
        orderItemId: items[0],
        productId: 'p1',
        quantity: 1,
        unitPrice: 10,
        status: 'DRAFT',
      },
      at(10),
    );
    await appendEvent(
      3,
      OrderEventType.ItemAdded,
      {
        orderId,
        orderItemId: items[1],
        productId: 'p2',
        quantity: 1,
        unitPrice: 20,
        status: 'DRAFT',
      },
      at(20),
    );
    await appendEvent(
      4,
      OrderEventType.ItemAdded,
      {
        orderId,
        orderItemId: items[2],
        productId: 'p3',
        quantity: 1,
        unitPrice: 30,
        status: 'DRAFT',
      },
      at(30),
    );
    await appendEvent(
      5,
      OrderEventType.ItemCancelled,
      { orderId, orderItemId: items[1] },
      at(40),
    );
    await appendEvent(
      6,
      OrderEventType.Sent,
      {
        orderId,
        tableSessionId,
        billId: 'es-test-bill',
        status: 'SENT',
        itemsCount: 2,
        hasProductionItems: true,
        items: [
          { orderItemId: items[0], status: 'IN_PREPARATION' },
          { orderItemId: items[2], status: 'IN_PREPARATION' },
        ],
      },
      at(50),
    );
    // Cozinha: itens prontos → entregues.
    await appendEvent(
      7,
      OrderEventType.ItemReady,
      { orderId, orderItemIds: [items[0], items[2]], status: 'READY' },
      at(60),
    );
    await appendEvent(
      8,
      OrderEventType.ItemDelivered,
      { orderId, orderItemIds: [items[0], items[2]], status: 'DELIVERED' },
      at(70),
    );
    // Lifecycle pós-envio: cozinha entrega tudo → status progride além de SENT.
    await appendEvent(
      9,
      OrderEventType.StatusChanged,
      { orderId, fromStatus: 'SENT', status: 'DELIVERED' },
      at(80),
    );
  }

  function meaningful(
    row: {
      status: string;
      itemCount: number;
      cancelledItems: number;
      sentAt: Date | null;
      cancelledAt: Date | null;
      lastGlobalSeq: bigint;
    } | null,
  ) {
    expect(row).not.toBeNull();
    return {
      status: row!.status,
      itemCount: row!.itemCount,
      cancelledItems: row!.cancelledItems,
      sentAt: row!.sentAt?.toISOString() ?? null,
      cancelledAt: row!.cancelledAt?.toISOString() ?? null,
      lastGlobalSeq: row!.lastGlobalSeq.toString(),
    };
  }

  ti('catch-up incremental reconstrói o estado esperado', async () => {
    await runner.catchUp(projection);
    const row = await prisma.orderStateView.findUnique({ where: { orderId } });

    expect(meaningful(row)).toMatchObject({
      status: 'DELIVERED',
      itemCount: 2,
      cancelledItems: 1,
    });
    // sentAt foi gravado no order.sent (não sobrescrito pelo status.changed).
    expect(row!.sentAt).not.toBeNull();
  });

  ti(
    'serializa catch-ups concorrentes antes de aplicar incrementos',
    async () => {
      await prisma.$transaction(async (tx) => {
        await projection.reset(tx);
        await tx.projectionCheckpoint.upsert({
          where: { name: projection.name },
          create: { name: projection.name, lastGlobalSeq: 0n },
          update: { lastGlobalSeq: 0n },
        });
      });
      await Promise.all([
        runner.catchUp(projection),
        runner.catchUp(projection),
      ]);
      const row = await prisma.orderStateView.findUnique({
        where: { orderId },
      });

      expect(meaningful(row)).toMatchObject({
        status: 'DELIVERED',
        itemCount: 2,
        cancelledItems: 1,
      });
    },
  );

  ti('rebuild (drop + replay) produz estado idêntico ao catch-up', async () => {
    await runner.catchUp(projection);
    const incremental = meaningful(
      await prisma.orderStateView.findUnique({ where: { orderId } }),
    );

    await runner.rebuild(projection);
    const rebuilt = meaningful(
      await prisma.orderStateView.findUnique({ where: { orderId } }),
    );

    expect(rebuilt).toEqual(incremental);
  });

  ti(
    'projeção item-level reconstrói status por item e é idêntica no rebuild',
    async () => {
      await runner.catchUp(itemProjection);
      const incremental = await itemStatuses();

      await runner.rebuild(itemProjection);
      const rebuilt = await itemStatuses();

      expect(incremental).toEqual({
        [items[0]]: 'DELIVERED',
        [items[1]]: 'CANCELLED',
        [items[2]]: 'DELIVERED',
      });
      expect(rebuilt).toEqual(incremental);
    },
  );

  async function itemStatuses(): Promise<Record<string, string>> {
    const rows = await prisma.orderItemStateView.findMany({
      where: { orderId },
      select: { orderItemId: true, status: true },
    });
    return Object.fromEntries(rows.map((r) => [r.orderItemId, r.status]));
  }

  ti(
    'scheduler dirige o read model via registry (auto-registro + tick + rebuild por nome)',
    async () => {
      const scheduler = moduleRef.get(ProjectionScheduler);

      // onModuleInit da projeção registrou-se sozinha → tick faz catch-up dela.
      await scheduler.tick();
      const afterTick = meaningful(
        await prisma.orderStateView.findUnique({ where: { orderId } }),
      );
      expect(afterTick).toMatchObject({ status: 'DELIVERED', itemCount: 2 });

      // Comando operacional rebuild(name) reproduz o mesmo estado.
      await scheduler.rebuild('order_state');
      const afterRebuild = meaningful(
        await prisma.orderStateView.findUnique({ where: { orderId } }),
      );
      expect(afterRebuild).toEqual(afterTick);
    },
  );
});
