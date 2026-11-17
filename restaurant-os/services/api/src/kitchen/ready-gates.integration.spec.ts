import {
  KitchenTicketStatus,
  OrderChannel,
  OrderStatus,
  ProviderCommandType,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { PrismaService } from '../database/prisma.service';
import { DeliveryService } from '../delivery/delivery.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { ChannelOrderProgressService } from '../integrations/channel-order-progress.service';
import { ChannelOrderReviewService } from '../integrations/channel-order-review.service';
import { StockService } from '../inventory/stock.service';
import { journeyStepOf } from '../public-store/public-order-tracking';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  addMinutes,
  bandClock,
  configService,
  createReadyClockTenant,
  purgeReadyClockWorld,
  refusalOf,
  seedOrder,
  seedReadyClockWorld,
  type ReadyClockWorld,
  type SeedLinkInput,
  type SeededOrder,
} from '../testing/ready-clock-world';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { KitchenService } from './kitchen.service';

jest.setTimeout(120_000);

/**
 * PRONTO PELO TEMPO: O RELOGIO VENCIDO NAO ABRE PORTAO (onda C4, G2/G3/G5).
 *
 * A trava 2 do plano: nada sai antes do toque. O relogio da comanda so
 * informa; passar do prazo da loja sem ninguem confirmar NAO e pronto. Os
 * portoes do #571 continuam sendo os unicos donos da saida, e este spec anda
 * cada um com uma comanda viva cujo "deve estar pronta" e cujo prazo ja
 * passaram (90 min de cozinha na faixa 40-60 da filial do mundo):
 *  - "Saiu para entrega" do canal (`notifyDispatched`): 409
 *    `CHANNEL_DISPATCH_NOT_READY`, nenhum DISPATCH_ORDER no diario;
 *  - a Central (`DeliveryService.departureBlocksFor`, o predicado unico do
 *    despacho e da Sinapse): `ORDER_NOT_READY`;
 *  - a varredura da retirada (`notifyReadyForPickupOrders`): nao elege;
 *  - o "Avisar o iFood" manual (`notifyReady`): 409
 *    `CHANNEL_READY_NOT_READY` com a praca que falta, tambem para o garcom;
 *  - o passe (`KitchenService.findTickets`): a comanda continua la, inclusive
 *    com o parceiro dizendo que despachou (o caso do 6124);
 *  - o rastreio do cliente (`journeyStepOf` sobre o pedido lido do banco):
 *    "Em preparo", nunca pronto.
 * E por cima de tudo, a FOTO: pedido, comandas e itens saem byte a byte
 * iguais depois de todos os portoes e das varreduras.
 */
const MIN = 60_000;

describe('pronto pelo tempo: o relogio vencido nao abre portao (banco real)', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let tenantId: string;
  let world: ReadyClockWorld;
  let kitchen: KitchenService;
  let review: ChannelOrderReviewService;
  let deliveries: DeliveryService;
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  const inTenant = <T>(callback: () => T) =>
    harness.runInTenant(tenantId, callback);
  /** As varreduras rodam no escopo de sistema, como o scheduler as roda. */
  const system = <T>(callback: () => T) =>
    harness.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Rodar a varredura da retirada como o scheduler a roda',
      },
      callback,
    );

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
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    await prisma.onModuleInit();
    const audit = new AuditLogService(prisma);
    // O emissor e um duble: aqui se prova o que ficou (ou nao) GRAVADO.
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToUser: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    kitchen = new KitchenService(
      prisma,
      audit,
      realtime,
      stock,
      new DomainEventsService(prisma, config),
    );
    review = new ChannelOrderReviewService(prisma, realtime, audit, stock, {
      search: jest.fn(() => Promise.resolve([])),
    } as never);
    // So o predicado da saida e usado: roteirizador, geocodificador, busca de
    // endereco, pedido direto e contas nao entram aqui.
    deliveries = new DeliveryService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      audit,
      realtime,
      {} as never,
    );
  });

  beforeEach(async () => {
    tenantId = await createReadyClockTenant(harness, prisma);
    world = await inTenant(() => seedReadyClockWorld(prisma, tenantId));
  });

  afterEach(async () => {
    await inTenant(() => purgeReadyClockWorld(prisma, tenantId));
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  /**
   * Um pedido com a comanda da cozinha VIVA ha 90 min: o "deve estar pronta"
   * (40 min) e o prazo da loja (60 min) ja passaram, e ninguem confirmou.
   */
  function seedOverdue(input: {
    channel: OrderChannel;
    link?: SeedLinkInput;
  }): Promise<SeededOrder> {
    const now = new Date();
    const startedAt = addMinutes(now, -(world.main.clock.prepMax + 30));
    return seedOrder(prisma, world, {
      channel: input.channel,
      now,
      createdAt: startedAt,
      tickets: [
        {
          station: 'kitchen',
          startedAt,
          clock: bandClock(world.main, startedAt),
          items: [{ product: 'prato' }],
        },
      ],
      ...(input.link ? { link: input.link } : {}),
    });
  }

  /** Pedido, comandas e itens com TODAS as colunas (inclusive `updatedAt`). */
  async function photo(orderId: string) {
    const branchId = world.main.branchId;
    const order = await prisma.order.findFirstOrThrow({
      where: { id: orderId, tenantId, branchId },
    });
    const tickets = await prisma.kitchenTicket.findMany({
      where: { orderId, tenantId, branchId },
      orderBy: { id: 'asc' },
    });
    const items = await prisma.orderItem.findMany({
      where: { orderId, tenantId, branchId },
      orderBy: { id: 'asc' },
    });
    return { order, tickets, items };
  }

  function journalOf(orderLink: SeededOrder, type: ProviderCommandType) {
    if (!orderLink.link) throw new Error('pedido sem vinculo de canal');
    return prisma.providerCommandJournal.count({
      where: {
        tenantId,
        connectionId: orderLink.link.connectionId,
        externalId: orderLink.link.externalId,
        type,
      },
    });
  }

  ti(
    'o pedido semeado esta mesmo vencido e vivo (sem isto o resto passaria por vacuidade)',
    async () => {
      const order = await seedOverdue({
        channel: OrderChannel.TAKEAWAY,
        link: { partner: 'IFOOD' },
      });
      const { order: row, tickets } = await photo(order.orderId);
      const now = Date.now();
      expect(row.status).toBe(OrderStatus.IN_PREPARATION);
      expect(tickets).toHaveLength(1);
      expect(tickets[0].status).toBe(KitchenTicketStatus.IN_PREPARATION);
      expect(tickets[0].readyAt).toBeNull();
      expect(tickets[0].readyDueAt!.getTime()).toBeLessThan(now - 40 * MIN);
      expect(tickets[0].readyDeadlineAt!.getTime()).toBeLessThan(
        now - 20 * MIN,
      );
    },
  );

  ti(
    '"Saiu para entrega" do canal com frota propria: 409 CHANNEL_DISPATCH_NOT_READY e nenhum comando',
    async () => {
      const order = await seedOverdue({
        channel: OrderChannel.DELIVERY,
        link: { partner: 'IFOOD', deliveredBy: null },
      });
      const before = await photo(order.orderId);

      const refusal = await refusalOf(
        review.notifyDispatched(
          world.main.people.gerente.payload,
          order.orderId,
        ),
      );

      expect(refusal.status).toBe(409);
      expect(refusal.body).toMatchObject({
        code: 'CHANNEL_DISPATCH_NOT_READY',
      });
      expect(await journalOf(order, ProviderCommandType.DISPATCH_ORDER)).toBe(
        0,
      );
      expect(await photo(order.orderId)).toEqual(before);
    },
  );

  ti(
    'a Central: o predicado unico da saida responde ORDER_NOT_READY (canal e painel)',
    async () => {
      const channel = await seedOverdue({
        channel: OrderChannel.DELIVERY,
        link: { partner: 'IFOOD', deliveredBy: null },
      });
      const panel = await seedOverdue({ channel: OrderChannel.DELIVERY });
      const before = [await photo(channel.orderId), await photo(panel.orderId)];

      const blocks = await deliveries.departureBlocksFor(
        tenantId,
        world.main.branchId,
        [
          { id: 'parada-do-canal', orderId: channel.orderId },
          { id: 'parada-do-painel', orderId: panel.orderId },
        ],
        new Date(),
      );

      expect(Object.fromEntries(blocks)).toEqual({
        'parada-do-canal': 'ORDER_NOT_READY',
        'parada-do-painel': 'ORDER_NOT_READY',
      });
      expect([
        await photo(channel.orderId),
        await photo(panel.orderId),
      ]).toEqual(before);
    },
  );

  it('a varredura da retirada nao elege o pedido vencido sem pronto', async () => {
    const order = await inTenant(() =>
      seedOverdue({
        channel: OrderChannel.TAKEAWAY,
        link: { partner: 'IFOOD' },
      }),
    );
    const before = await inTenant(() => photo(order.orderId));

    // Duas rodadas, como o scheduler faria em 1 min: o tempo passando nao
    // transforma o prazo vencido em pronto.
    const progress = new ChannelOrderProgressService(prisma);
    await system(() => progress.notifyReadyForPickupOrders(new Date()));
    await system(() =>
      progress.notifyReadyForPickupOrders(new Date(Date.now() + 30_000)),
    );

    await inTenant(async () => {
      expect(await journalOf(order, ProviderCommandType.READY_TO_PICKUP)).toBe(
        0,
      );
      expect(await photo(order.orderId)).toEqual(before);
    });
  });

  ti(
    'o "Avisar o iFood" manual em preparo: 409 com a praca que falta, tambem para o garcom',
    async () => {
      const order = await seedOverdue({
        channel: OrderChannel.TAKEAWAY,
        link: { partner: 'IFOOD' },
      });
      const before = await photo(order.orderId);

      for (const person of [
        world.main.people.cozinha,
        world.main.people.garcom,
      ]) {
        const refusal = await refusalOf(
          review.notifyReady(person.payload, order.orderId),
        );
        expect({ who: person.key, status: refusal.status }).toEqual({
          who: person.key,
          status: 409,
        });
        expect(refusal.body).toEqual(
          expect.objectContaining({
            code: 'CHANNEL_READY_NOT_READY',
            message: 'Falta Cozinha marcar pronto antes de avisar o iFood.',
            details: { stations: ['Cozinha'] },
          }),
        );
      }
      expect(await journalOf(order, ProviderCommandType.READY_TO_PICKUP)).toBe(
        0,
      );
      expect(await photo(order.orderId)).toEqual(before);
    },
  );

  ti('o "Avisar a 99Food" manual em preparo fala da 99Food', async () => {
    const order = await seedOverdue({
      channel: OrderChannel.TAKEAWAY,
      link: { partner: 'NINETYNINE_FOOD' },
    });

    const refusal = await refusalOf(
      review.notifyReady(world.main.people.cozinha.payload, order.orderId),
    );

    expect(refusal.status).toBe(409);
    expect(refusal.body).toEqual(
      expect.objectContaining({
        code: 'CHANNEL_READY_NOT_READY',
        message: 'Falta Cozinha marcar pronto antes de avisar a 99Food.',
      }),
    );
    expect(await journalOf(order, ProviderCommandType.READY_TO_PICKUP)).toBe(0);
  });

  ti(
    'o passe continua mostrando a comanda vencida, mesmo com o parceiro dizendo que despachou (6124)',
    async () => {
      const plain = await seedOverdue({
        channel: OrderChannel.TAKEAWAY,
        link: { partner: 'IFOOD' },
      });
      const dispatched = await seedOverdue({
        channel: OrderChannel.DELIVERY,
        link: { partner: 'IFOOD', externalStatus: 'DISPATCHED' },
      });
      const before = [
        await photo(plain.orderId),
        await photo(dispatched.orderId),
      ];

      const tickets = await kitchen.findTickets(
        world.main.people.cozinha.payload,
        'kitchen',
      );

      const shown = tickets.filter((ticket) =>
        [...plain.ticketIds, ...dispatched.ticketIds].includes(ticket.id),
      );
      expect(shown.map((ticket) => ticket.id).sort()).toEqual(
        [...plain.ticketIds, ...dispatched.ticketIds].sort(),
      );
      const now = Date.now();
      for (const ticket of shown) {
        expect(ticket.status).toBe(KitchenTicketStatus.IN_PREPARATION);
        expect(ticket.readyDeadlineAt!.getTime()).toBeLessThan(now);
      }
      expect([
        await photo(plain.orderId),
        await photo(dispatched.orderId),
      ]).toEqual(before);
    },
  );

  ti(
    'o rastreio do cliente le o pedido do banco e diz "Em preparo", na entrega e na retirada',
    async () => {
      const delivery = await seedOverdue({ channel: OrderChannel.DELIVERY });
      const pickup = await seedOverdue({ channel: OrderChannel.TAKEAWAY });

      for (const seeded of [delivery, pickup]) {
        const { order } = await photo(seeded.orderId);
        const step = journeyStepOf({
          ticket: {
            status: PublicOrderTicketStatus.ACCEPTED,
            channel: order.channel,
            totalCents: order.totalCents,
            createdAt: order.createdAt,
            reviewedAt: order.createdAt,
            rejectReason: null,
          },
          order: { status: order.status, code: order.code },
          delivery: null,
          prepMinutes: {
            min: world.main.clock.prepMin,
            max: world.main.clock.prepMax,
          },
          charge: null,
        });
        expect({ channel: order.channel, step }).toEqual({
          channel: order.channel,
          step: 'EM_PREPARO',
        });
      }
    },
  );
});
