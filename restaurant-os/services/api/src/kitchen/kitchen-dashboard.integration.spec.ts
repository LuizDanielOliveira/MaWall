import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  DeliveryStatus,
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

  /**
   * O PEDIDO 6124 DO IFOOD (14/11/2026, Caserita, marca Sabor que Vicia):
   * "Despachar no iFood" mandou o DSP com a pizza ainda em preparo, o vinculo
   * virou DSP e a comanda sumiu da cozinha. Comanda ABERTA ou EM PREPARO fica
   * no passe diga o parceiro (ou a corrida) o que disser; so a PRONTA sai pelo
   * status do canal (`passVisibleWhere`). Filial propria, para cada leitura
   * devolver exatamente estas comandas. A fila ATIVA (sem view, sem status e
   * sem includeFinished) e o que o KDS pede (`KdsKioskPage.tsx`, no painel).
   */
  describe('pedido 6124: comanda aberta ou em preparo nunca some do passe pelo status do canal', () => {
    let filial: string;
    let cozinha: string;
    let bar: string;
    let conexao: string;
    const nomeDe = new Map<string, string>();
    const ator = (): JwtPayload => ({ ...actor(), branchId: filial });
    const nomes = (rows: Array<{ id: string }>) =>
      rows.map((row) => nomeDe.get(row.id) ?? row.id).sort();

    async function comandaDoCanal(
      nome: string,
      opcoes: {
        status: KitchenTicketStatus;
        pedido: OrderStatus;
        origem: OrderOrigin;
        vinculo?: string;
        corrida?: DeliveryStatus;
      },
    ) {
      const criada = await ticket(`6124-${nome}`, {
        branchId: filial,
        stationId: cozinha,
        status: opcoes.status,
        orderStatus: opcoes.pedido,
        origin: opcoes.origem,
      });
      nomeDe.set(criada.id, nome);
      if (opcoes.vinculo) {
        await prisma.channelOrderLink.create({
          data: {
            tenantId,
            branchId: filial,
            connectionId: conexao,
            merchantRef: 'fixture',
            externalId: randomUUID(),
            orderId: criada.orderId,
            externalStatus: opcoes.vinculo,
            authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
            sourceChecksum: 'fixture',
          },
        });
      }
      if (opcoes.corrida) {
        await prisma.deliveryOrder.create({
          data: {
            tenantId,
            branchId: filial,
            orderId: criada.orderId,
            code: `D-${nome}`,
            customerName: 'Fixture',
            addressLine: 'Fixture',
            latitude: 0,
            longitude: 0,
            status: opcoes.corrida,
          },
        });
      }
      return criada;
    }

    beforeAll(async () => {
      await scoped.runInTenant(async () => {
        ({ branchId: filial, kitchenId: cozinha } = await seedBranch(tenantId));
        bar = (
          await prisma.kitchenStation.create({
            data: {
              tenantId,
              branchId: filial,
              name: 'Bar',
              type: StationType.BAR,
            },
          })
        ).id;
        conexao = (
          await prisma.integrationConnection.create({
            data: {
              tenantId,
              branchId: filial,
              provider: 'ifood',
              displayName: 'Fixture',
            },
          })
        ).id;
        // O 6124: iFood de frota propria, em preparo, ja despachado no
        // parceiro (DSP) e com a corrida atribuida.
        const pizza = await comandaDoCanal('em-preparo-dsp-rota-assigned', {
          status: KitchenTicketStatus.IN_PREPARATION,
          pedido: OrderStatus.IN_PREPARATION,
          origem: OrderOrigin.IFOOD,
          vinculo: 'DSP',
          corrida: DeliveryStatus.ASSIGNED,
        });
        // A bebida do mesmo pedido, em preparo no bar.
        const bebida = await prisma.kitchenTicket.create({
          data: {
            tenantId,
            branchId: filial,
            kitchenStationId: bar,
            orderId: pizza.orderId,
            status: KitchenTicketStatus.IN_PREPARATION,
            createdAt: ago(90 * 24),
          },
        });
        tickets['6124-bar-em-preparo-dsp'] = {
          id: bebida.id,
          orderId: pizza.orderId,
        };
        nomeDe.set(bebida.id, 'bar-em-preparo-dsp');
        await comandaDoCanal('aberta-dispatched', {
          status: KitchenTicketStatus.OPEN,
          pedido: OrderStatus.SENT,
          origem: OrderOrigin.IFOOD,
          vinculo: 'DISPATCHED',
        });
        await comandaDoCanal('link-em-preparo-rota-dispatched', {
          status: KitchenTicketStatus.IN_PREPARATION,
          pedido: OrderStatus.IN_PREPARATION,
          origem: OrderOrigin.PUBLIC_LINK,
          corrida: DeliveryStatus.DISPATCHED,
        });
        await comandaDoCanal('pronta-dsp', {
          status: KitchenTicketStatus.READY,
          pedido: OrderStatus.READY,
          origem: OrderOrigin.IFOOD,
          vinculo: 'DSP',
        });
        await comandaDoCanal('pronta-cfm', {
          status: KitchenTicketStatus.READY,
          pedido: OrderStatus.READY,
          origem: OrderOrigin.IFOOD,
          vinculo: 'CFM',
        });
      });
    });

    /** O que a cozinha tem de ver: tudo, menos a PRONTA que o canal levou. */
    const NO_PASSE = [
      'aberta-dispatched',
      'em-preparo-dsp-rota-assigned',
      'link-em-preparo-rota-dispatched',
      'pronta-cfm',
    ];

    ti(
      'a fila ativa da cozinha (a do KDS) nao esconde comanda em preparo',
      async () => {
        expect(nomes(await service.findTickets(ator(), 'kitchen', {}))).toEqual(
          NO_PASSE,
        );
        // Sem query nenhuma, como a rota recebe do KDS.
        expect(nomes(await service.findTickets(ator(), 'kitchen'))).toEqual(
          NO_PASSE,
        );
      },
    );

    ti('o painel da cozinha (view=dashboard) tambem nao', async () => {
      expect(
        nomes(
          await service.findTickets(ator(), 'kitchen', { view: 'dashboard' }),
        ),
      ).toEqual(NO_PASSE);
    });

    ti('o bar ve a bebida em preparo do pedido ja despachado', async () => {
      expect(nomes(await service.findTickets(ator(), 'bar', {}))).toEqual([
        'bar-em-preparo-dsp',
      ]);
      expect(
        nomes(await service.findTickets(ator(), 'bar', { view: 'dashboard' })),
      ).toEqual(['bar-em-preparo-dsp']);
    });

    ti(
      'o historico e a busca por PRONTA seguem vendo a que saiu: o filtro e so do passe',
      async () => {
        expect(
          nomes(
            await service.findTickets(ator(), 'kitchen', {
              includeFinished: true,
            }),
          ),
        ).toEqual([...NO_PASSE, 'pronta-dsp'].sort());
        expect(
          nomes(
            await service.findTickets(ator(), 'kitchen', {
              status: KitchenTicketStatus.READY,
            }),
          ),
        ).toEqual(['pronta-cfm', 'pronta-dsp']);
      },
    );
  });
});
