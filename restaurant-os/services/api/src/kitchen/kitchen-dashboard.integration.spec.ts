import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  StationType,
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { KitchenService } from './kitchen.service';

jest.setTimeout(90_000);

describe('ALI production dashboard reads on PostgreSQL', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantId = randomUUID();
  const foreignTenantId = randomUUID();
  const scoped = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => scoped);
  const now = Date.now();
  const ago = (hours: number) => new Date(now - hours * 60 * 60_000);
  let prisma: PrismaService;
  let service: KitchenService;
  let branchId: string;
  let otherBranchId: string;
  let kitchenId: string;
  let barId: string;
  let tableId: string;
  let sessionId: string;
  const tickets: Record<string, { id: string; orderId: string }> = {};

  async function seedBranch(owner: string) {
    const branch = await prisma.branch.create({
      data: { tenantId: owner, name: 'Dashboard fixture', slug: randomUUID() },
    });
    const kitchen = await prisma.kitchenStation.create({
      data: {
        tenantId: owner,
        branchId: branch.id,
        name: 'Kitchen',
        type: StationType.KITCHEN,
      },
    });
    return { branchId: branch.id, kitchenId: kitchen.id };
  }

  async function ticket(
    name: string,
    options: {
      tenantId?: string;
      branchId?: string;
      stationId?: string;
      status?: KitchenTicketStatus;
      orderStatus?: OrderStatus;
      origin?: OrderOrigin;
      deliveredAt?: Date | null;
      sessionId?: string;
    } = {},
  ) {
    const owner = options.tenantId ?? tenantId;
    const branch = options.branchId ?? branchId;
    const order = await prisma.order.create({
      data: {
        tenantId: owner,
        branchId: branch,
        status: options.orderStatus ?? OrderStatus.SENT,
        origin: options.origin ?? OrderOrigin.INTERNAL,
        tableSessionId: options.sessionId,
        createdBy: 'dashboard-fixture',
        createdAt: ago(90 * 24),
      },
    });
    const created = await prisma.kitchenTicket.create({
      data: {
        tenantId: owner,
        branchId: branch,
        kitchenStationId: options.stationId ?? kitchenId,
        orderId: order.id,
        status: options.status ?? KitchenTicketStatus.OPEN,
        deliveredAt: options.deliveredAt,
        createdAt: ago(90 * 24),
      },
    });
    return (tickets[name] = { id: created.id, orderId: order.id });
  }

  const actor = (): JwtPayload => ({
    sub: 'dashboard-fixture',
    tenantId,
    branchId,
    email: 'fixture@example.invalid',
  });

  beforeAll(async () => {
    if (!/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? ''))
      throw new Error('Disposable database required');
    prisma = fixture.createPrisma(
      new ConfigService({ ...process.env, DATABASE_POOL_SIZE: 4 }),
    );
    await prisma.$connect();
    service = new KitchenService(prisma, {} as never, {} as never, {} as never);
    for (const id of [tenantId, foreignTenantId]) {
      await fixture.createTenant(prisma, {
        data: { id, name: 'Dashboard fixture', slug: id },
      });
    }
    await scoped.runInTenant(async () => {
      ({ branchId, kitchenId } = await seedBranch(tenantId));
      const otherBranch = await seedBranch(tenantId);
      otherBranchId = otherBranch.branchId;
      barId = (
        await prisma.kitchenStation.create({
          data: { tenantId, branchId, name: 'Bar', type: StationType.BAR },
        })
      ).id;
      tableId = (
        await prisma.restaurantTable.create({
          data: { tenantId, branchId, code: 'A1', capacity: 4 },
        })
      ).id;
      sessionId = (
        await prisma.tableSession.create({
          data: { tenantId, branchId, tableId, openedBy: 'dashboard-fixture' },
        })
      ).id;
      await ticket('old-active', { sessionId });
      await ticket('preparing', { status: KitchenTicketStatus.IN_PREPARATION });
      await ticket('ready', { status: KitchenTicketStatus.READY });
      await ticket('recent-delivered', {
        status: KitchenTicketStatus.DELIVERED,
        deliveredAt: ago(1),
        orderStatus: OrderStatus.DELIVERED,
        sessionId,
      });
      await ticket('old-delivered', {
        status: KitchenTicketStatus.DELIVERED,
        deliveredAt: ago(3),
      });
      await ticket('unknown-delivery-time', {
        status: KitchenTicketStatus.DELIVERED,
      });
      await ticket('future-delivered', {
        status: KitchenTicketStatus.DELIVERED,
        deliveredAt: ago(-1),
      });
      await ticket('cancelled', { status: KitchenTicketStatus.CANCELLED });
      await ticket('closed-order', {
        status: KitchenTicketStatus.READY,
        orderStatus: OrderStatus.DELIVERED,
      });
      await ticket('cancelled-order', { orderStatus: OrderStatus.CANCELLED });
      await ticket('bar', { stationId: barId });
      await ticket('foreign-branch', {
        branchId: otherBranchId,
        stationId: otherBranch.kitchenId,
      });
      const channel = await ticket('channel-left', {
        status: KitchenTicketStatus.READY,
        origin: OrderOrigin.IFOOD,
      });
      const connection = await prisma.integrationConnection.create({
        data: { tenantId, branchId, provider: 'ifood', displayName: 'Fixture' },
      });
      await prisma.channelOrderLink.create({
        data: {
          tenantId,
          branchId,
          connectionId: connection.id,
          merchantRef: 'fixture',
          externalId: randomUUID(),
          orderId: channel.orderId,
          externalStatus: 'CONCLUDED',
          authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
          sourceChecksum: 'fixture',
        },
      });
      const delivery = await ticket('delivery-left', {
        status: KitchenTicketStatus.READY,
        origin: OrderOrigin.PUBLIC_LINK,
      });
      await prisma.deliveryOrder.create({
        data: {
          tenantId,
          branchId,
          orderId: delivery.orderId,
          code: 'D1',
          customerName: 'Fixture',
          addressLine: 'Fixture',
          latitude: 0,
          longitude: 0,
          status: 'DISPATCHED',
        },
      });
    });
    await fixture.runInTenant(foreignTenantId, async () => {
      const foreign = await seedBranch(foreignTenantId);
      await ticket('foreign-tenant', {
        tenantId: foreignTenantId,
        branchId: foreign.branchId,
        stationId: foreign.kitchenId,
      });
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    for (const owner of [tenantId, foreignTenantId]) {
      await fixture.runInTenant(owner, async () => {
        await prisma.channelOrderLink.deleteMany({
          where: { tenantId: owner },
        });
        await prisma.deliveryOrder.deleteMany({ where: { tenantId: owner } });
        await prisma.kitchenTicket.deleteMany({ where: { tenantId: owner } });
        await prisma.order.deleteMany({ where: { tenantId: owner } });
        await prisma.tableSession.deleteMany({ where: { tenantId: owner } });
        await prisma.integrationConnection.deleteMany({
          where: { tenantId: owner },
        });
        await prisma.tenant.deleteMany({ where: { id: owner } });
      });
    }
    await prisma.onModuleDestroy();
  });

  ti(
    'keeps old active work, excludes departed channels and bounds delivered history without leaking scope',
    async () => {
      const actual = await service.findTickets(actor(), 'kitchen', {
        view: 'dashboard',
      });
      expect(actual.map((row) => row.id).sort()).toEqual(
        ['old-active', 'preparing', 'ready', 'recent-delivered']
          .map((name) => tickets[name].id)
          .sort(),
      );
      expect(
        await service.findTickets(actor(), 'kitchen', {
          view: 'dashboard',
          includeFinished: true,
        }),
      ).toEqual(actual);
      expect(
        (await service.findTickets(actor(), 'bar', { view: 'dashboard' })).map(
          (row) => row.id,
        ),
      ).toEqual([tickets.bar.id]);
    },
  );

  ti(
    'applies table, order, station and status filters to both dashboard arms',
    async () => {
      const filtered = await service.findTickets(actor(), 'kitchen', {
        view: 'dashboard',
        tableId,
        stationId: kitchenId,
      });
      expect(filtered.map((row) => row.id).sort()).toEqual(
        [tickets['old-active'].id, tickets['recent-delivered'].id].sort(),
      );
      expect(
        (
          await service.findTickets(actor(), 'kitchen', {
            view: 'dashboard',
            orderId: tickets['recent-delivered'].orderId,
            status: KitchenTicketStatus.DELIVERED,
          })
        ).map((row) => row.id),
      ).toEqual([tickets['recent-delivered'].id]);
      for (const filters of [
        { tableId: randomUUID() },
        { stationId: barId },
        { orderId: tickets['foreign-branch'].orderId },
      ]) {
        expect(
          await service.findTickets(actor(), 'kitchen', {
            view: 'dashboard',
            ...filters,
          }),
        ).toEqual([]);
      }
    },
  );

  ti(
    'retains the original full-history and explicit-status contracts',
    async () => {
      const history = await service.findTickets(actor(), 'kitchen', {
        includeFinished: true,
      });
      expect(history.map((row) => row.id)).toEqual(
        expect.arrayContaining(
          ['old-delivered', 'cancelled', 'closed-order', 'channel-left'].map(
            (name) => tickets[name].id,
          ),
        ),
      );
      expect(
        (
          await service.findTickets(actor(), 'kitchen', {
            status: KitchenTicketStatus.READY,
          })
        ).map((row) => row.id),
      ).toContain(tickets['channel-left'].id);
    },
  );

  ti(
    'returns more than one hydration batch in priority/time order with complete scoped relations',
    async () => {
      const base = await ticket('bulk-history', {
        status: KitchenTicketStatus.DELIVERED,
        deliveredAt: ago(3),
        sessionId,
      });
      const rows = Array.from({ length: 300 }, (_, index) => ({
        id: randomUUID(),
        tenantId,
        branchId,
        kitchenStationId: kitchenId,
        orderId: base.orderId,
        status: KitchenTicketStatus.DELIVERED,
        deliveredAt: ago(3),
        priority: index % 3,
        createdAt: new Date(ago(90 * 24).getTime() + index * 1_000),
      }));
      await prisma.kitchenTicket.createMany({ data: rows });
      const expected = [
        ...rows,
        { id: base.id, priority: 0, createdAt: ago(90 * 24) },
      ].sort(
        (a, b) =>
          b.priority - a.priority ||
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );
      const actual = await service.findTickets(actor(), 'kitchen', {
        includeFinished: true,
        orderId: base.orderId,
      });
      expect(actual.map((row) => row.id)).toEqual(
        expected.map((row) => row.id),
      );
      expect(actual).toHaveLength(301);
      expect(
        actual.every(
          (row) =>
            row.tenantId === tenantId &&
            row.branchId === branchId &&
            row.order.session?.table.id === tableId,
        ),
      ).toBe(true);
      expect(
        await service.findTickets(actor(), 'kitchen', {
          view: 'dashboard',
          orderId: base.orderId,
        }),
      ).toEqual([]);
    },
  );

  ti(
    'persists cross-station completion and idempotent delivery through the optimized reads',
    async () => {
      const mutationService = new KitchenService(
        prisma,
        { create: jest.fn() } as never,
        { emitToBranch: jest.fn() } as never,
        {
          consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
          auditConsumption: jest.fn(),
        } as never,
      );
      // Use a separate table session so pending work in the dashboard fixtures
      // cannot keep this table occupied in production after the last delivery.
      const table = await prisma.restaurantTable.create({
        data: { tenantId, branchId, code: 'Completion', capacity: 2 },
      });
      const session = await prisma.tableSession.create({
        data: { tenantId, branchId, tableId: table.id, openedBy: actor().sub },
      });
      await prisma.restaurantTable.update({
        where: { id: table.id },
        data: {
          currentSessionId: session.id,
          status: TableStatus.ORDER_IN_PROGRESS,
        },
      });
      const order = await prisma.order.create({
        data: {
          tenantId,
          branchId,
          tableSessionId: session.id,
          createdBy: actor().sub,
          status: OrderStatus.SENT,
        },
      });
      const product = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          name: 'Completion fixture',
          priceCents: 100,
        },
      });
      const createdTickets = [];
      for (const stationId of [kitchenId, barId]) {
        const item = await prisma.orderItem.create({
          data: {
            tenantId,
            branchId,
            orderId: order.id,
            productId: product.id,
            kitchenStationId: stationId,
            quantity: 1,
            unitPriceCents: 100,
            status: OrderItemStatus.SENT,
          },
        });
        const kitchenTicket = await prisma.kitchenTicket.create({
          data: {
            tenantId,
            branchId,
            orderId: order.id,
            kitchenStationId: stationId,
            items: { create: { orderItemId: item.id } },
          },
        });
        createdTickets.push({ ticketId: kitchenTicket.id, itemId: item.id });
      }
      const [kitchenTicket, barTicket] = createdTickets;
      await mutationService.startTicket(
        actor(),
        'kitchen',
        kitchenTicket.ticketId,
        {},
      );
      await mutationService.readyItem(
        actor(),
        'kitchen',
        kitchenTicket.ticketId,
        kitchenTicket.itemId,
      );
      await mutationService.startTicket(actor(), 'bar', barTicket.ticketId, {});
      expect(
        (await prisma.order.findUniqueOrThrow({ where: { id: order.id } }))
          .status,
      ).toBe(OrderStatus.PARTIALLY_READY);
      await mutationService.readyTicket(actor(), 'bar', barTicket.ticketId, {});

      await Promise.all([
        mutationService.deliverTicket(
          actor(),
          'kitchen',
          kitchenTicket.ticketId,
          {},
        ),
        mutationService.deliverTicket(actor(), 'bar', barTicket.ticketId, {}),
      ]);
      // A response lost in transit may replay the same commands after commit.
      await mutationService.readyItem(
        actor(),
        'bar',
        barTicket.ticketId,
        barTicket.itemId,
      );
      await mutationService.deliverTicket(
        actor(),
        'bar',
        barTicket.ticketId,
        {},
      );
      const persisted = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true, kitchenTickets: true },
      });
      expect(persisted.status).toBe(OrderStatus.DELIVERED);
      expect(
        persisted.items.every(
          (item) => item.status === OrderItemStatus.DELIVERED,
        ),
      ).toBe(true);
      expect(
        persisted.kitchenTickets.every(
          (row) => row.status === KitchenTicketStatus.DELIVERED,
        ),
      ).toBe(true);
      expect(
        (
          await prisma.restaurantTable.findUniqueOrThrow({
            where: { id: table.id },
          })
        ).status,
      ).toBe(TableStatus.OCCUPIED);
    },
  );
});
