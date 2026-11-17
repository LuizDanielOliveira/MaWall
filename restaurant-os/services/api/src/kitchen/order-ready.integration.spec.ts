import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  IntegrationAuthorityMode,
  KitchenTicketStatus,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  Prisma,
  ProviderCommandType,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { PermissionGuard } from '../auth/guards/permission.guard';
import type { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { ChannelOrderProgressService } from '../integrations/channel-order-progress.service';
import { resolveAuthority } from '../integrations/integration-authority';
import { applyPartnerOrderStatus } from '../integrations/integration-sync.service';
import { StockService } from '../inventory/stock.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { OrderAmendService } from '../orders/order-amend.service';
import { OrdersService } from '../orders/orders.service';
import {
  journeyStepOf,
  type TrackingSnapshot,
} from '../public-store/public-order-tracking';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  addMinutes,
  bandClock,
  configService,
  consumerCancellationRequested,
  createReadyClockTenant,
  impersonated,
  purgeReadyClockWorld,
  readTickets,
  refusalOf,
  scopeOf,
  seedOrder,
  seedReadyClockWorld,
  settingsRowCount,
  type ReadyClockWorld,
  type ReadyWorldPartner,
  type ReadyWorldPerson,
  type SeededOrder,
} from '../testing/ready-clock-world';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { UsersService } from '../users/users.service';
import { KitchenService } from './kitchen.service';
import { OrderReadyController } from './order-ready.controller';
import {
  ORDER_READY_CODES,
  OrderReadyService,
  READY_SIGNAL_REQUESTED_BY,
} from './order-ready.service';
import { ReadyActionAuthorityGuard } from './ready-action-authority.guard';
import { SNOOZE_MINUTES } from './ready-clock';

jest.setTimeout(120_000);

/**
 * AS ROTAS DO PRONTO PELO TEMPO CONTRA O POSTGRES (onda C, C1, 15/11/2026).
 *
 * O servico de verdade (`OrderReadyService`) com o nucleo de verdade
 * (`KitchenService.readyTicketsWithin`), o aviso ao parceiro de verdade
 * (`readySignalPlan`) e as travas de verdade. O mundo e o do B5
 * (`testing/ready-clock-world.ts`): faixa 40-60, Cozinha e Bar, iFood e
 * 99Food falsos donos do pedido, e uma filial sem linha de configuracao.
 *
 * As disputas usam DUAS conexoes reais (`prisma` e `prismaControl`, cada uma
 * com o proprio pool): o KDS que segura a comanda, a alteracao do pedido e o
 * CAN do parceiro correm contra o confirmar como em producao. A prova e o
 * que ficou no banco, nao o que o servico disse.
 */

const PODE_ALTERAR = ['order.item.add', 'order.item.cancel'];

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function sleep(ms: number) {
  return new Promise<void>((done) => setTimeout(done, ms));
}

/** O passo da jornada que o cliente do link le, com o status do pedido. */
function passoDoCliente(status: OrderStatus) {
  const snapshot = {
    ticket: {
      status: PublicOrderTicketStatus.ACCEPTED,
      channel: OrderChannel.TAKEAWAY,
      totalCents: 3_200,
      createdAt: new Date(),
      reviewedAt: new Date(),
      rejectReason: null,
    },
    order: { status },
    delivery: null,
    prepMinutes: null,
    charge: null,
  } as unknown as TrackingSnapshot;
  return journeyStepOf(snapshot);
}

describe('as rotas do pronto pelo tempo (banco real)', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let tenantId: string;
  let world: ReadyClockWorld;
  let service: OrderReadyService;
  let kitchenControl: KitchenService;
  let directOrders: DirectOrderService;
  let amend: OrderAmendService;
  let users: UsersService;
  let progress: ChannelOrderProgressService;
  let config: ReturnType<typeof configService>;
  const emitidos: Array<{ event: string; data: unknown }> = [];
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  const system = <T>(callback: () => T) =>
    harness.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Executar a varredura global de retirada do pronto',
      },
      callback,
    );

  // O emissor registra: aqui se prova o que ficou GRAVADO, e o anuncio so
  // como efeito depois do commit.
  const realtime = {
    emitToBranch: jest.fn(
      (_tenant: string, _branch: string, event: string, data: unknown) => {
        emitidos.push({ event, data });
      },
    ),
    emitToTenant: jest.fn(),
    emitToKitchen: jest.fn(),
    emitToBar: jest.fn(),
    emitToUser: jest.fn(),
    emitToSession: jest.fn(),
    emitToTable: jest.fn(),
  } as unknown as RealtimeService;

  function montarServicos(client: PrismaService, audit?: AuditLogService) {
    const trilha = audit ?? new AuditLogService(client);
    const settings = new SettingsService(client, trilha, realtime);
    const stock = new StockService(client, trilha, realtime, settings);
    const events = new DomainEventsService(client, config);
    const kitchen = new KitchenService(client, trilha, realtime, stock, events);
    const orderReady = new OrderReadyService(client, kitchen, trilha, realtime);
    return { trilha, settings, stock, events, kitchen, orderReady };
  }

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);

    const principal = montarServicos(prisma);
    service = principal.orderReady;
    kitchenControl = montarServicos(prismaControl).kitchen;
    directOrders = new DirectOrderService(
      prisma,
      principal.stock,
      principal.settings,
      principal.events,
      realtime,
      principal.trilha,
    );
    const orders = new OrdersService(
      prisma,
      principal.trilha,
      realtime,
      principal.settings,
      principal.stock,
      principal.events,
    );
    amend = new OrderAmendService(
      prisma,
      directOrders,
      orders,
      principal.stock,
      principal.events,
      realtime,
      principal.trilha,
    );
    users = new UsersService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      harness.tenantContext,
    );
    progress = new ChannelOrderProgressService(prisma);
  });

  beforeEach(async () => {
    emitidos.length = 0;
    tenantId = await createReadyClockTenant(harness, prisma);
    world = await tenantFixture.runInTenant(() =>
      seedReadyClockWorld(prisma, tenantId, {
        // A baixa no pronto: o confirmar prova o estoque junto.
        settings: { stockConsumptionTiming: 'ON_ITEM_READY' },
      }),
    );
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(() =>
      purgeReadyClockWorld(prisma, tenantId),
    );
  });

  afterAll(async () => {
    await Promise.all([
      prisma?.onModuleDestroy(),
      prismaControl?.onModuleDestroy(),
    ]);
  });

  // ---- apoio ---------------------------------------------------------------

  const pessoa = (key: keyof ReadyClockWorld['main']['people']) =>
    world.main.people[key];

  /**
   * Um pedido com UMA comanda da cozinha (o prato, com ficha de 1 insumo),
   * que entrou na cozinha `minutosAtras` e tem o relogio da faixa 40-60.
   */
  function pedidoNoRelogio(
    input: {
      channel?: OrderChannel;
      partner?: ReadyWorldPartner;
      origin?: OrderOrigin;
      minutosAtras?: number;
      externalStatus?: string;
      deliveredBy?: string | null;
      logisticsEvents?: ReturnType<typeof consumerCancellationRequested>[];
    } = {},
  ): Promise<SeededOrder> {
    const startedAt = addMinutes(new Date(), -(input.minutosAtras ?? 45));
    return seedOrder(prisma, world, {
      channel: input.channel ?? OrderChannel.DELIVERY,
      ...(input.origin ? { origin: input.origin } : {}),
      tickets: [
        {
          station: 'kitchen',
          items: [{ product: 'prato' }],
          startedAt,
          clock: bandClock(world.main, startedAt),
        },
      ],
      ...(input.partner
        ? {
            link: {
              partner: input.partner,
              ...(input.externalStatus
                ? { externalStatus: input.externalStatus }
                : {}),
              ...(input.deliveredBy !== undefined
                ? { deliveredBy: input.deliveredBy }
                : {}),
              ...(input.logisticsEvents
                ? { logisticsEvents: input.logisticsEvents }
                : {}),
            },
          }
        : {}),
    });
  }

  function confirmar(
    quem: ReadyWorldPerson,
    pedido: SeededOrder,
    ticketIds: string[] = pedido.ticketIds,
    via: OrderReadyService = service,
  ) {
    return via.confirm(quem.payload, quem.permissions, pedido.orderId, {
      ticketIds,
      intent: 'DUE',
      via: 'card',
    });
  }

  function linhasDoPronto(pedido: SeededOrder) {
    return prisma.providerCommandJournal.findMany({
      where: {
        tenantId,
        connectionId: pedido.link!.connectionId,
        externalId: pedido.link!.externalId,
        type: ProviderCommandType.READY_TO_PICKUP,
      },
      select: { id: true, status: true, requestedBy: true },
    });
  }

  function trilhas(pedido: SeededOrder, action: string) {
    return prisma.auditLog.findMany({
      where: { tenantId, action, entityId: pedido.orderId },
      select: { id: true, userId: true, metadata: true },
    });
  }

  function estoqueDoPrato() {
    return prisma.ingredient.findFirst({
      where: { tenantId, id: world.main.ingredientId },
      select: { currentStock: true },
    });
  }

  function statusDoPedido(pedido: SeededOrder) {
    return prisma.order.findFirst({
      where: { tenantId, id: pedido.orderId },
      select: { status: true },
    });
  }

  /** O CAN do parceiro, pelo caminho de producao, numa transacao da outra conexao. */
  function cancelamentoDoParceiro(
    pedido: SeededOrder,
    tx: Prisma.TransactionClient,
  ) {
    return applyPartnerOrderStatus(
      tx,
      { id: world.ifood.connectionId, tenantId, branchId: world.main.branchId },
      {
        existing: { orderId: pedido.orderId, externalStatus: 'CONFIRMED' },
        externalId: pedido.link!.externalId,
        externalStatus: 'CANCELLED',
        merchantRef: world.ifood.merchantRef,
        decision: resolveAuthority({
          authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
          ownsOrderLifecycle: true,
          ownsStockEffects: true,
          ownsKitchenTickets: true,
          ownsBilling: false,
          ownsFiscal: false,
        }),
        executionRevision: 1,
        cancellation: null,
        now: new Date(),
      },
    );
  }

  /** Uma venda de retirada do painel, com conta (a alteracao exige conta). */
  async function vendaDoPainel() {
    const { order } = await directOrders.create(pessoa('gerente').payload, {
      channel: OrderChannel.TAKEAWAY,
      items: [{ productId: world.main.products.prato.id, quantity: 1 }],
    });
    const tickets = await readTickets(prisma, scopeOf(world), order!.id);
    return {
      orderId: order!.id,
      ticketIds: tickets.map((ticket) => ticket.id),
    };
  }

  function acrescentarBebida(orderId: string) {
    return amend.amend(
      pessoa('gerente').payload,
      orderId,
      {
        items: [
          { productId: world.main.products.prato.id, quantity: 1 },
          { productId: world.main.products.bebida.id, quantity: 1 },
        ],
      },
      PODE_ALTERAR,
    );
  }

  // ---- confirmar -----------------------------------------------------------

  ti(
    'entrega iFood com entregador do iFood: READY, TIME_CONFIRMED, o autor, UMA linha READY_TO_PICKUP do pronto confirmado, as trilhas e a baixa',
    async () => {
      const pedido = await pedidoNoRelogio({ partner: 'IFOOD' });
      const cozinha = pessoa('cozinha');

      const result = await confirmar(cozinha, pedido);

      expect(result).toMatchObject({
        outcome: 'CONFIRMED',
        orderStatus: OrderStatus.READY,
        channelNotice: 'IFOOD_COURIER_QUEUED',
        tickets: [
          {
            id: pedido.ticketIds[0],
            status: KitchenTicketStatus.READY,
            readyHow: 'TIME_CONFIRMED',
            readyByName: cozinha.name,
          },
        ],
      });
      const [ticket] = await readTickets(
        prisma,
        scopeOf(world),
        pedido.orderId,
      );
      expect(ticket).toMatchObject({
        status: KitchenTicketStatus.READY,
        readyHow: 'TIME_CONFIRMED',
        readyById: cozinha.userId,
      });
      expect((await statusDoPedido(pedido))?.status).toBe(OrderStatus.READY);

      const linhas = await linhasDoPronto(pedido);
      expect(linhas).toHaveLength(1);
      expect(linhas[0].requestedBy).toBe(READY_SIGNAL_REQUESTED_BY);

      expect(
        await trilhas(pedido, 'kitchen.order_ready_confirmed'),
      ).toHaveLength(1);
      expect(
        await trilhas(pedido, 'channel_order.ready_to_pickup'),
      ).toHaveLength(1);
      const ticketTrilha = await prisma.auditLog.findMany({
        where: {
          tenantId,
          action: 'kitchen.ticket_ready',
          entityId: pedido.ticketIds[0],
        },
        select: { userId: true },
      });
      expect(ticketTrilha).toEqual([{ userId: cozinha.userId }]);

      expect((await estoqueDoPrato())?.currentStock.toNumber()).toBe(99);
      expect(emitidos.map((entry) => entry.event)).toContain('order.updated');
    },
  );

  ti(
    'falha forcada DEPOIS de enfileirar: nada sobra (nem pronto, nem linha, nem trilha, nem baixa)',
    async () => {
      class TrilhaQueFalha extends AuditLogService {
        override createWithin(
          ...args: Parameters<AuditLogService['createWithin']>
        ) {
          const [, input] = args;
          if (input.action === 'kitchen.order_ready_confirmed') {
            return Promise.reject(new Error('falha forcada'));
          }
          return super.createWithin(...args);
        }
      }
      const quebrado = montarServicos(prisma, new TrilhaQueFalha(prisma));
      const pedido = await pedidoNoRelogio({ partner: 'IFOOD' });

      await expect(
        confirmar(
          pessoa('cozinha'),
          pedido,
          pedido.ticketIds,
          quebrado.orderReady,
        ),
      ).rejects.toThrow('falha forcada');

      const [ticket] = await readTickets(
        prisma,
        scopeOf(world),
        pedido.orderId,
      );
      expect(ticket).toMatchObject({
        status: KitchenTicketStatus.IN_PREPARATION,
        readyAt: null,
        readyHow: null,
        readyById: null,
      });
      expect((await statusDoPedido(pedido))?.status).toBe(
        OrderStatus.IN_PREPARATION,
      );
      expect(await linhasDoPronto(pedido)).toHaveLength(0);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            entityId: { in: [pedido.orderId, ...pedido.ticketIds] },
          },
        }),
      ).toBe(0);
      expect((await estoqueDoPrato())?.currentStock.toNumber()).toBe(100);
    },
  );

  ti(
    'dois confirmar em paralelo: um CONFIRMED, o outro ALREADY_READY; UMA linha e UMA trilha',
    async () => {
      const pedido = await pedidoNoRelogio({ partner: 'IFOOD' });

      const resultados = await Promise.allSettled([
        confirmar(pessoa('cozinha'), pedido),
        confirmar(pessoa('gerente'), pedido),
      ]);

      const confirmados = resultados.filter(
        (entry) =>
          entry.status === 'fulfilled' && entry.value.outcome === 'CONFIRMED',
      );
      expect(confirmados).toHaveLength(1);
      const outro = resultados.find((entry) => !confirmados.includes(entry))!;
      if (outro.status === 'fulfilled') {
        expect(outro.value.outcome).toBe('ALREADY_READY');
      } else {
        // O primeiro segurou o pedido mais de 500 ms nesta maquina: o segundo
        // cede com 409 de disputa, e o reenvio da tela ve "ja estava pronto".
        expect(
          await refusalOf(Promise.reject(outro.reason as Error)),
        ).toMatchObject({
          status: 409,
          body: { code: ORDER_READY_CODES.concurrent },
        });
        expect((await confirmar(pessoa('gerente'), pedido)).outcome).toBe(
          'ALREADY_READY',
        );
      }

      expect(await linhasDoPronto(pedido)).toHaveLength(1);
      expect(
        await trilhas(pedido, 'kitchen.order_ready_confirmed'),
      ).toHaveLength(1);
      expect(
        await trilhas(pedido, 'channel_order.ready_to_pickup'),
      ).toHaveLength(1);
    },
  );

  ti(
    'confirmar x KDS (duas conexoes): o KDS segura a comanda mais de 500 ms, o confirmar cede com 409 CONCURRENT sem gravar, e o KDS conclui',
    async () => {
      const pedido = await pedidoNoRelogio({ channel: OrderChannel.TAKEAWAY });
      const cozinha = pessoa('cozinha');
      const segurou = deferred();
      const ticketId = pedido.ticketIds[0];

      const kds = prismaControl.$transaction(
        async (tx) => {
          // A MESMA trava do KDS (`lockTicketForUpdate`): comanda e pedido num
          // SELECT so.
          await tx.$queryRaw(Prisma.sql`
            SELECT ticket."id"
            FROM "KitchenTicket" AS ticket
            INNER JOIN "Order" AS restaurant_order
              ON restaurant_order."id" = ticket."orderId"
              AND restaurant_order."tenantId" = ticket."tenantId"
              AND restaurant_order."branchId" = ticket."branchId"
            WHERE ticket."id" = ${ticketId}
              AND ticket."tenantId" = ${tenantId}
              AND ticket."branchId" = ${world.main.branchId}
            FOR UPDATE OF ticket, restaurant_order
          `);
          segurou.resolve();
          await sleep(1_200);
          const live = await kitchenControl.liveReadyTicketsWithin(
            tx,
            cozinha.payload,
            pedido.orderId,
          );
          return kitchenControl.readyTicketsWithin(tx, cozinha.payload, {
            tickets: live,
            howOf: () => 'KITCHEN',
            now: new Date(),
            source: 'teste.kds',
          });
        },
        { maxWait: 5_000, timeout: 20_000 },
      );
      await segurou.promise;

      const refusal = await refusalOf(confirmar(cozinha, pedido));
      expect(refusal).toMatchObject({
        status: 409,
        body: { code: ORDER_READY_CODES.concurrent },
      });

      const core = await kds;
      expect(core.tickets.map((ticket) => ticket.readyHow)).toEqual([
        'KITCHEN',
      ]);
      const [ticket] = await readTickets(
        prisma,
        scopeOf(world),
        pedido.orderId,
      );
      expect(ticket).toMatchObject({
        status: KitchenTicketStatus.READY,
        readyHow: 'KITCHEN',
      });
      expect(
        await trilhas(pedido, 'kitchen.order_ready_confirmed'),
      ).toHaveLength(0);
    },
  );

  ti(
    'confirmar x alteracao: em serie os dois terminam (o confirmar antes, a alteracao depois)',
    async () => {
      const venda = await vendaDoPainel();
      const pedido = { orderId: venda.orderId, ticketIds: venda.ticketIds };

      const result = await service.confirm(
        pessoa('gerente').payload,
        pessoa('gerente').permissions,
        pedido.orderId,
        { ticketIds: pedido.ticketIds, intent: 'EARLY', via: 'card' },
      );
      expect(result.outcome).toBe('CONFIRMED');
      expect(result.tickets[0].readyHow).toBe('EARLY');

      await acrescentarBebida(pedido.orderId);

      const tickets = await readTickets(prisma, scopeOf(world), pedido.orderId);
      expect(tickets.map((ticket) => ticket.status).sort()).toEqual(
        [KitchenTicketStatus.IN_PREPARATION, KitchenTicketStatus.READY].sort(),
      );
    },
  );

  ti(
    'acrescimo antes do confirmar: 409 TICKETS_CHANGED e nada gravado',
    async () => {
      const venda = await vendaDoPainel();
      await acrescentarBebida(venda.orderId);

      const refusal = await refusalOf(
        service.confirm(
          pessoa('gerente').payload,
          pessoa('gerente').permissions,
          venda.orderId,
          { ticketIds: venda.ticketIds, intent: 'DUE', via: 'card' },
        ),
      );

      expect(refusal).toMatchObject({
        status: 409,
        body: { code: ORDER_READY_CODES.ticketsChanged },
      });
      const tickets = await readTickets(prisma, scopeOf(world), venda.orderId);
      expect(
        tickets.every((ticket) => ticket.status !== KitchenTicketStatus.READY),
      ).toBe(true);
    },
  );

  ti(
    'confirmar x alteracao ao mesmo tempo: nenhum lado morre de impasse (40P01) nem de 500',
    async () => {
      const venda = await vendaDoPainel();

      const [confirmou, alterou] = await Promise.allSettled([
        service.confirm(
          pessoa('gerente').payload,
          pessoa('gerente').permissions,
          venda.orderId,
          { ticketIds: venda.ticketIds, intent: 'DUE', via: 'card' },
        ),
        acrescentarBebida(venda.orderId),
      ]);

      expect(alterou.status).toBe('fulfilled');
      if (confirmou.status === 'rejected') {
        const refusal = await refusalOf(
          Promise.reject(confirmou.reason as Error),
        );
        expect(refusal.status).toBe(409);
        expect([
          ORDER_READY_CODES.ticketsChanged,
          ORDER_READY_CODES.concurrent,
        ]).toContain((refusal.body as { code?: string }).code);
      } else {
        expect(confirmou.value.outcome).toBe('CONFIRMED');
      }
    },
  );

  ti(
    'CAN do parceiro segurando o pedido: o confirmar espera, e chega depois respondendo CANCELLED',
    async () => {
      const pedido = await pedidoNoRelogio({ partner: 'IFOOD' });
      const segurou = deferred();

      const can = prismaControl.$transaction(
        async (tx) => {
          await cancelamentoDoParceiro(pedido, tx);
          segurou.resolve();
          // Menos que os 500 ms do confirmar: ele espera e ve o cancelado.
          await sleep(200);
        },
        { maxWait: 5_000, timeout: 20_000 },
      );
      await segurou.promise;

      const refusal = await refusalOf(confirmar(pessoa('cozinha'), pedido));
      await can;

      expect(refusal).toMatchObject({
        status: 409,
        body: { code: ORDER_READY_CODES.cancelled },
      });
      expect((await statusDoPedido(pedido))?.status).toBe(
        OrderStatus.CANCELLED,
      );
      expect(await linhasDoPronto(pedido)).toHaveLength(0);
    },
  );

  ti(
    'confirmar e depois o CAN do parceiro: os dois terminam com sucesso, em serie',
    async () => {
      const pedido = await pedidoNoRelogio({ partner: 'IFOOD' });

      expect((await confirmar(pessoa('cozinha'), pedido)).outcome).toBe(
        'CONFIRMED',
      );
      await prismaControl.$transaction((tx) =>
        cancelamentoDoParceiro(pedido, tx),
      );

      expect((await statusDoPedido(pedido))?.status).toBe(
        OrderStatus.CANCELLED,
      );
    },
  );

  ti(
    'confirmar x CAN ao mesmo tempo: nenhum lado morre de impasse nem de 500',
    async () => {
      const pedido = await pedidoNoRelogio({ partner: 'IFOOD' });

      const [confirmou, cancelou] = await Promise.allSettled([
        confirmar(pessoa('cozinha'), pedido),
        prismaControl.$transaction((tx) => cancelamentoDoParceiro(pedido, tx)),
      ]);

      expect(cancelou.status).toBe('fulfilled');
      if (confirmou.status === 'rejected') {
        const refusal = await refusalOf(
          Promise.reject(confirmou.reason as Error),
        );
        expect(refusal.status).toBe(409);
        expect([
          ORDER_READY_CODES.cancelled,
          ORDER_READY_CODES.concurrent,
        ]).toContain((refusal.body as { code?: string }).code);
      } else {
        expect(confirmou.value.outcome).toBe('CONFIRMED');
      }
      expect((await statusDoPedido(pedido))?.status).toBe(
        OrderStatus.CANCELLED,
      );
    },
  );

  ti('vinculo CAN pelo parceiro: 409 CANCELLED', async () => {
    const pedido = await pedidoNoRelogio({
      partner: 'IFOOD',
      externalStatus: 'CAN',
    });

    expect(await refusalOf(confirmar(pessoa('cozinha'), pedido))).toMatchObject(
      {
        status: 409,
        body: { code: ORDER_READY_CODES.cancelled },
      },
    );
  });

  ti('pedido de outra filial: 404 ORDER_NOT_FOUND', async () => {
    const pedido = await pedidoNoRelogio({ channel: OrderChannel.TAKEAWAY });

    expect(
      await refusalOf(confirmar(world.bare.people.gerente, pedido)),
    ).toMatchObject({
      status: 404,
      body: { code: ORDER_READY_CODES.notFound },
    });
  });

  ti(
    'Garcom e Caixa da Tela de Tudo: 403 pelo guarda, com as chaves lidas do banco',
    async () => {
      const guard = new ReadyActionAuthorityGuard();
      for (const key of ['garcom', 'caixaTudo'] as const) {
        const authUser = await users.findAuthUserById(pessoa(key).userId);
        expect(authUser).not.toBeNull();
        const context = {
          switchToHttp: () => ({
            getRequest: () =>
              ({
                user: pessoa(key).payload,
                authUser,
              }) as unknown as AuthenticatedRequest,
          }),
        } as unknown as ExecutionContext;
        expect(() => guard.canActivate(context)).toThrow(
          'Permissão insuficiente',
        );
      }
      const cozinha = await users.findAuthUserById(pessoa('cozinha').userId);
      const ok = {
        switchToHttp: () => ({
          getRequest: () =>
            ({
              user: pessoa('cozinha').payload,
              authUser: cozinha,
            }) as unknown as AuthenticatedRequest,
        }),
      } as unknown as ExecutionContext;
      expect(guard.canActivate(ok)).toBe(true);
    },
  );

  ti(
    'impersonacao do suporte: readyById e o ator, a resposta nao da nome, e a trilha leva o sujeito',
    async () => {
      const pedido = await pedidoNoRelogio({ channel: OrderChannel.TAKEAWAY });
      const cozinha = pessoa('cozinha');
      const sessao = impersonated(cozinha);
      const ator = sessao.act!.sub;

      const result = await service.confirm(
        sessao,
        cozinha.permissions,
        pedido.orderId,
        { ticketIds: pedido.ticketIds, intent: 'DUE', via: 'card' },
      );

      expect(result.tickets[0].readyByName).toBeNull();
      const [ticket] = await readTickets(
        prisma,
        scopeOf(world),
        pedido.orderId,
      );
      expect(ticket.readyById).toBe(ator);
      const confirmacoes = await trilhas(
        pedido,
        'kitchen.order_ready_confirmed',
      );
      expect(confirmacoes).toHaveLength(1);
      expect(confirmacoes[0]).toMatchObject({
        userId: ator,
        metadata: { subjectUserId: cozinha.userId },
      });
    },
  );

  ti(
    'comanda OPEN com relogio (nenhum dos 6 creates a produz): o confirmar a leva a READY, declarado',
    async () => {
      const startedAt = addMinutes(new Date(), -45);
      const pedido = await seedOrder(prisma, world, {
        channel: OrderChannel.TAKEAWAY,
        tickets: [
          {
            station: 'kitchen',
            status: KitchenTicketStatus.OPEN,
            items: [{ product: 'prato' }],
            startedAt,
            clock: bandClock(world.main, startedAt),
          },
        ],
      });

      const result = await confirmar(pessoa('cozinha'), pedido);

      expect(result.outcome).toBe('CONFIRMED');
      const [ticket] = await readTickets(
        prisma,
        scopeOf(world),
        pedido.orderId,
      );
      expect(ticket).toMatchObject({
        status: KitchenTicketStatus.READY,
        readyHow: 'TIME_CONFIRMED',
      });
    },
  );

  // ---- o aviso ao parceiro -------------------------------------------------

  ti(
    'cliente do iFood pediu cancelamento: HELD e nenhuma linha (o pronto grava)',
    async () => {
      const pedido = await pedidoNoRelogio({
        partner: 'IFOOD',
        logisticsEvents: [
          consumerCancellationRequested(addMinutes(new Date(), -1)),
        ],
      });

      const result = await confirmar(pessoa('cozinha'), pedido);

      expect(result).toMatchObject({
        outcome: 'CONFIRMED',
        channelNotice: 'HELD',
      });
      expect(await linhasDoPronto(pedido)).toHaveLength(0);
    },
  );

  ti(
    'retirada da 99Food: PARTNER_SWEEP, nenhuma linha do confirmar, e UMA depois da varredura',
    async () => {
      const pedido = await pedidoNoRelogio({
        partner: 'NINETYNINE_FOOD',
        channel: OrderChannel.TAKEAWAY,
      });

      const result = await confirmar(pessoa('cozinha'), pedido);

      expect(result.channelNotice).toBe('PARTNER_SWEEP');
      expect(await linhasDoPronto(pedido)).toHaveLength(0);

      await system(() => progress.notifyReadyForPickupOrders(new Date()));

      const linhas = await linhasDoPronto(pedido);
      expect(linhas).toHaveLength(1);
      expect(linhas[0].requestedBy).not.toBe(READY_SIGNAL_REQUESTED_BY);
    },
  );

  ti(
    'entrega da 99Food com entregador da 99Food: MANUAL e nenhuma linha, nem depois da varredura',
    async () => {
      const pedido = await pedidoNoRelogio({ partner: 'NINETYNINE_FOOD' });

      const result = await confirmar(pessoa('cozinha'), pedido);

      expect(result.channelNotice).toBe('MANUAL');
      await system(() => progress.notifyReadyForPickupOrders(new Date()));
      expect(await linhasDoPronto(pedido)).toHaveLength(0);
    },
  );

  ti(
    'retirada do link: o cliente so le PRONTO_PARA_RETIRAR depois do toque (o relogio vencido nao abre)',
    async () => {
      const pedido = await pedidoNoRelogio({
        channel: OrderChannel.TAKEAWAY,
        origin: OrderOrigin.PUBLIC_LINK,
        minutosAtras: 70,
      });
      const antes = await statusDoPedido(pedido);
      expect(passoDoCliente(antes!.status)).toBe('EM_PREPARO');

      const result = await confirmar(pessoa('cozinha'), pedido);

      expect(result.channelNotice).toBe('NONE');
      const depois = await statusDoPedido(pedido);
      expect(passoDoCliente(depois!.status)).toBe('PRONTO_PARA_RETIRAR');
    },
  );

  // ---- +5 e desfazer -------------------------------------------------------

  function adiar(quem: ReadyWorldPerson, pedido: SeededOrder) {
    return service.snooze(quem.payload, quem.permissions, pedido.orderId, {
      ticketIds: pedido.ticketIds,
    });
  }

  function desfazer(
    quem: ReadyWorldPerson,
    pedido: SeededOrder,
    snoozeToken: string,
  ) {
    return service.undoSnooze(quem.payload, quem.permissions, pedido.orderId, {
      snoozeToken,
    });
  }

  ti(
    '+5: o deve anda 5 min a partir de agora; status, readyAt, prazo e diario intactos',
    async () => {
      const pedido = await pedidoNoRelogio({ partner: 'IFOOD' });
      const [antes] = await readTickets(prisma, scopeOf(world), pedido.orderId);
      const inicio = Date.now();

      const result = await adiar(pessoa('cozinha'), pedido);

      expect(result.outcome).toBe('SNOOZED');
      const [depois] = await readTickets(
        prisma,
        scopeOf(world),
        pedido.orderId,
      );
      expect(depois.readyDueAt!.getTime()).toBeGreaterThanOrEqual(
        inicio + SNOOZE_MINUTES * 60_000,
      );
      expect(depois.readySnoozedFromAt).toEqual(antes.readyDueAt);
      expect(depois.readySnoozedAt!.toISOString()).toBe(result.snoozeToken);
      expect({
        status: depois.status,
        readyAt: depois.readyAt,
        readyHow: depois.readyHow,
        readyById: depois.readyById,
        readyDeadlineAt: depois.readyDeadlineAt,
        startedAt: depois.startedAt,
      }).toEqual({
        status: antes.status,
        readyAt: antes.readyAt,
        readyHow: antes.readyHow,
        readyById: antes.readyById,
        readyDeadlineAt: antes.readyDeadlineAt,
        startedAt: antes.startedAt,
      });
      expect((await statusDoPedido(pedido))?.status).toBe(
        OrderStatus.IN_PREPARATION,
      );
      expect(await linhasDoPronto(pedido)).toHaveLength(0);
      expect(await trilhas(pedido, 'kitchen.order_ready_snoozed')).toHaveLength(
        1,
      );
    },
  );

  ti(
    '+5 em dois aparelhos: um adia, o outro ve ALREADY_SNOOZED (uma trilha)',
    async () => {
      const pedido = await pedidoNoRelogio({ channel: OrderChannel.TAKEAWAY });

      const resultados = await Promise.allSettled([
        adiar(pessoa('cozinha'), pedido),
        adiar(pessoa('gerente'), pedido),
      ]);

      const adiados = resultados.filter(
        (entry) =>
          entry.status === 'fulfilled' && entry.value.outcome === 'SNOOZED',
      );
      expect(adiados).toHaveLength(1);
      const outro = resultados.find((entry) => !adiados.includes(entry))!;
      if (outro.status === 'fulfilled') {
        expect(outro.value.outcome).toBe('ALREADY_SNOOZED');
      } else {
        expect(
          await refusalOf(Promise.reject(outro.reason as Error)),
        ).toMatchObject({
          status: 409,
          body: { code: ORDER_READY_CODES.concurrent },
        });
        expect((await adiar(pessoa('gerente'), pedido)).outcome).toBe(
          'ALREADY_SNOOZED',
        );
      }
      expect(await trilhas(pedido, 'kitchen.order_ready_snoozed')).toHaveLength(
        1,
      );
    },
  );

  ti(
    '+5, +5 e o desfazer do primeiro: STALE; o desfazer do segundo volta ao deve de antes dele',
    async () => {
      const pedido = await pedidoNoRelogio({ channel: OrderChannel.TAKEAWAY });
      const primeiro = await adiar(pessoa('cozinha'), pedido);
      // Os 5 min passaram: o deve volta a estar vencido (sem tocar o +5).
      const vencido = addMinutes(new Date(), -1);
      await prismaControl.kitchenTicket.updateMany({
        where: {
          tenantId,
          branchId: world.main.branchId,
          id: pedido.ticketIds[0],
        },
        data: { readyDueAt: vencido },
      });
      const segundo = await adiar(pessoa('cozinha'), pedido);
      expect(segundo.outcome).toBe('SNOOZED');

      expect(
        await refusalOf(
          desfazer(pessoa('cozinha'), pedido, primeiro.snoozeToken!),
        ),
      ).toMatchObject({
        status: 409,
        body: { code: ORDER_READY_CODES.undoStale },
      });

      const desfeito = await desfazer(
        pessoa('cozinha'),
        pedido,
        segundo.snoozeToken!,
      );
      expect(desfeito.outcome).toBe('UNDONE');
      const [ticket] = await readTickets(
        prisma,
        scopeOf(world),
        pedido.orderId,
      );
      expect(ticket.readyDueAt).toEqual(vencido);
      expect(ticket.readySnoozedAt).toBeNull();
      expect(ticket.readySnoozedFromAt).toBeNull();
      expect(ticket.status).toBe(KitchenTicketStatus.IN_PREPARATION);
    },
  );

  ti('+5 depois do prazo: a CHECK aceita o deve alem do prazo', async () => {
    const pedido = await pedidoNoRelogio({
      channel: OrderChannel.TAKEAWAY,
      minutosAtras: 70,
    });

    const result = await adiar(pessoa('cozinha'), pedido);

    expect(result.outcome).toBe('SNOOZED');
    const [ticket] = await readTickets(prisma, scopeOf(world), pedido.orderId);
    expect(ticket.readyDueAt!.getTime()).toBeGreaterThan(
      ticket.readyDeadlineAt!.getTime(),
    );
  });

  // ---- a hora do servidor --------------------------------------------------

  ti(
    'GET ready-clock: a Cozinha le a faixa da filial; o Caixa (sem order.view) leva 403; a filial sem linha le os padroes e a linha nao nasce',
    async () => {
      const clock = await service.clock(pessoa('cozinha').payload);
      expect(clock).toMatchObject({
        authority: 'KITCHEN_SCREEN',
        prepMinutes: { min: 40, max: 60 },
        lateAfterMinutes: 20,
        deliveryExtraMinutes: 15,
      });

      // O piso da rota, com o `PermissionGuard` de verdade e as chaves do banco.
      const guard = new PermissionGuard(new Reflector(), users);
      const handler = Object.getOwnPropertyDescriptor(
        OrderReadyController.prototype,
        'clock',
      )?.value as unknown;
      const contextoDe = async (quem: ReadyWorldPerson) => {
        const authUser = await users.findAuthUserById(quem.userId);
        const req = {
          user: { ...quem.payload, authVersion: authUser?.authVersion },
          authUser,
        } as unknown as AuthenticatedRequest;
        return {
          getHandler: () => handler,
          getClass: () => OrderReadyController,
          switchToHttp: () => ({ getRequest: () => req }),
        } as unknown as ExecutionContext;
      };
      await expect(
        guard.canActivate(await contextoDe(pessoa('caixa'))),
      ).rejects.toThrow('Permissão insuficiente');
      await expect(
        guard.canActivate(await contextoDe(pessoa('cozinha'))),
      ).resolves.toBe(true);

      const semLinha = await service.clock(world.bare.people.cozinha.payload);
      expect(semLinha).toMatchObject({
        authority: 'KITCHEN_SCREEN',
        counterOnClock: false,
        overdueAlert: 'AT_DEADLINE',
        prepMinutes: { min: 20, max: 40 },
        lateAfterMinutes: 20,
        deliveryExtraMinutes: 15,
      });
      expect(await settingsRowCount(prisma, world, 'bare')).toBe(0);
    },
  );
});
