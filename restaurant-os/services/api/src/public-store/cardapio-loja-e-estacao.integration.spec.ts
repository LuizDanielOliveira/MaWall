import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  OrderStatus,
  ProductType,
  StationType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { CouponsService } from '../coupons/coupons.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { RoutingProvider } from '../delivery/routing-provider';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { KitchenStationsService } from '../kitchen-stations/kitchen-stations.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { OrdersService } from '../orders/orders.service';
import type { PaymentChargesService } from '../payments/payment-charges.service';
import type { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { ProductsService } from '../products/products.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { DeliveryQuoteService } from './delivery-quote.service';
import { PublicMenuService } from './public-menu.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { PublicOrderService } from './public-order.service';
import { PublicStoreResolverService } from './public-store-resolver.service';
import { PUBLIC_ORDER_ITEM_UNAVAILABLE } from './public-store-error-copy';

jest.setTimeout(60_000);

/**
 * O DEFEITO DE 04/11/2026, PONTA A PONTA, CONTRA O BANCO REAL.
 *
 * O dono via todos os produtos "Bloqueado" no painel e os mesmos a venda na loja.
 * O cliente pedia, as vezes pagava, e o aceite recusava: o pedido nunca entrava.
 *
 * Cada trecho ja tinha prova propria, e foi assim que a contradicao passou: a loja
 * provava que vendia, o aceite provava que recusava. O que NENHUM spec fazia era
 * andar o caminho inteiro. Este anda: cardapio publico, criacao do ticket
 * (`PublicOrderService.create`, o que o `POST /orders` chama) e aceite, com os
 * servicos de producao. So o que sai da maquina e duble: roteirizador, realtime e
 * cobranca.
 */
describe('cardapio, loja e praca: do ticket ao aceite (banco real)', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let resolver: PublicStoreResolverService;
  let menu: PublicMenuService;
  let publicOrders: PublicOrderService;
  let inbox: PublicOrderInboxService;
  let directOrders: DirectOrderService;
  let orders: OrdersService;
  let products: ProductsService;
  let stations: KitchenStationsService;
  const tenantIds = new Set<string>();

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    tenantContext = new TenantContextService();
    const config = configService(databaseUrl);
    prisma = new PrismaService(config, tenantContext);
    await prisma.onModuleInit();
    resolver = new PublicStoreResolverService(prisma);
    menu = new PublicMenuService(prisma);
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToUser: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const signals = {
      onPressure: jest.fn(),
      quoteWithoutCartSession: jest.fn(),
      ticketCreated: jest.fn(),
      ticketAccepted: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as unknown as PublicStorefrontSignalsService;
    const charges = {
      refundSettledCharge: jest.fn(),
      settleMigratedCharges: jest.fn(),
    } as unknown as PaymentChargesService;
    const routing = {
      route: jest.fn().mockResolvedValue({
        geometry: [] as [number, number][],
        durationSec: 720,
        distanceMeters: 2_000,
        source: 'mapbox' as const,
        liveTraffic: true,
      }),
    } as unknown as RoutingProvider;
    const audit = new AuditLogService(prisma);
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    const coupons = new CouponsService(prisma);
    const quotes = new DeliveryQuoteService(prisma, routing, config, coupons);
    directOrders = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
    );
    orders = new OrdersService(
      prisma,
      audit,
      realtime,
      settings,
      stock,
      events,
    );
    inbox = new PublicOrderInboxService(
      prisma,
      directOrders,
      realtime,
      audit,
      charges,
      signals,
      routing,
      undefined,
      config,
      undefined,
      undefined,
      coupons,
      orders,
    );
    publicOrders = new PublicOrderService(
      prisma,
      menu,
      realtime,
      config,
      quotes,
      inbox,
      signals,
      charges,
      coupons,
    );
    products = new ProductsService(prisma, realtime, audit);
    stations = new KitchenStationsService(prisma);
  });

  afterEach(async () => {
    for (const tenantId of tenantIds) {
      await tenantContext.runWithTenant(tenantId, async () => {
        const scope = { tenantId };
        await prisma.outboxEvent.deleteMany({ where: scope });
        await prisma.eventStoreEntry.deleteMany({ where: scope });
        // A cobranca migrada no aceite prende a conta, e a conta prende o pedido.
        await prisma.paymentCharge.deleteMany({ where: scope });
        await prisma.order.deleteMany({ where: scope });
        await prisma.recipeItem.deleteMany({ where: scope });
        await prisma.stockMovement.deleteMany({ where: scope });
        await prisma.idempotencyKey.deleteMany({ where: scope });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  type StationSeed = {
    name: string;
    type?: StationType;
    sortOrder?: number;
    isActive?: boolean;
  };

  /**
   * Uma filial pronta para vender pelo link: turno aberto e retirada ligada. O
   * produto e a praca sao o que cada caso muda.
   */
  async function seed(options: {
    stations: StationSeed[];
    productStation?: string | null;
    productType?: ProductType;
    brand?: boolean;
    blockSaleWithoutStock?: boolean;
    allowNegativeStock?: boolean;
    stockConsumptionTiming?:
      'ON_ORDER_SENT' | 'ON_ITEM_READY' | 'ON_ITEM_DELIVERED';
    publicScheduleEnabled?: boolean;
  }) {
    const tenantId = randomUUID();
    const branchId = randomUUID();
    const slug = `loja-${randomUUID().slice(0, 12)}`;
    tenantIds.add(tenantId);
    const scope = { tenantId, branchId };
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Criar tenant global da fixture no banco descartavel',
      },
      () =>
        prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Restaurante',
            slug: `t-${randomUUID()}`,
          },
        }),
    );
    return tenantContext.runWithTenant(tenantId, async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Centro',
          slug: 'centro',
          publicOrderingEnabled: true,
        },
      });
      await prisma.branchSettings.create({
        data: {
          ...scope,
          publicOrderAcceptsPickup: true,
          blockSaleWithoutStock: options.blockSaleWithoutStock ?? false,
          allowNegativeStock: options.allowNegativeStock ?? true,
          stockConsumptionTiming:
            options.stockConsumptionTiming ?? 'ON_ORDER_SENT',
          publicScheduleEnabled: options.publicScheduleEnabled ?? false,
        },
      });
      await prisma.shift.create({
        data: {
          ...scope,
          status: 'OPEN',
          openedAt: new Date(),
          openedBy: randomUUID(),
        },
      });
      const stationIds = new Map<string, string>();
      for (const station of options.stations) {
        const created = await prisma.kitchenStation.create({
          data: {
            ...scope,
            name: station.name,
            type: station.type ?? StationType.KITCHEN,
            sortOrder: station.sortOrder ?? 0,
            isActive: station.isActive ?? true,
          },
        });
        stationIds.set(station.name, created.id);
      }
      const brandId = options.brand ? randomUUID() : null;
      if (brandId) {
        await prisma.brand.create({
          data: { ...scope, id: brandId, name: 'Pizza da Vila' },
        });
      }
      await prisma.branchStorefrontSlug.create({
        data: { ...scope, slug, brandId, createdBy: 'seed' },
      });
      const category = await prisma.category.create({
        data: { ...scope, name: 'Principais' },
      });
      if (brandId) {
        await prisma.categoryBrand.create({
          data: { ...scope, categoryId: category.id, brandId },
        });
      }
      const product = await prisma.product.create({
        data: {
          ...scope,
          categoryId: category.id,
          name: 'Hamburguer',
          priceCents: 2_000,
          preparationTimeMinutes: 10,
          type: options.productType ?? ProductType.SIMPLE,
          kitchenStationId: options.productStation
            ? (stationIds.get(options.productStation) ?? null)
            : null,
        },
      });
      return {
        ...scope,
        slug,
        brandId,
        categoryId: category.id,
        productId: product.id,
        stationIds,
      };
    });
  }

  type Store = Awaited<ReturnType<typeof seed>>;

  const operator = (store: Store): JwtPayload => ({
    sub: randomUUID(),
    tenantId: store.tenantId,
    branchId: store.branchId,
    email: 'gerente@loja.tld',
  });

  const inTenant = <T>(store: Store, callback: () => Promise<T>) =>
    tenantContext.runWithTenant(store.tenantId, callback);

  async function resolved(store: Store) {
    const resolution = await resolver.resolve(store.slug);
    if (resolution.kind !== 'store') throw new Error('loja nao resolveu');
    return resolution.store;
  }

  /** O cardapio que o visitante recebe. */
  async function publicMenu(store: Store) {
    const storeRow = await resolved(store);
    return inTenant(store, () => menu.build(storeRow));
  }

  async function menuItem(store: Store, productId = store.productId) {
    const built = await publicMenu(store);
    return built.categories
      .flatMap((category) => category.items)
      .find((item) => item.id === productId);
  }

  /** O corpo do `POST /orders`, na parte que importa aqui. */
  async function placeTicket(
    store: Store,
    items: Array<{ productId: string; quantity: number }> = [
      { productId: store.productId, quantity: 1 },
    ],
    overrides: Record<string, unknown> = {},
  ) {
    const storeRow = await resolved(store);
    return inTenant(store, () =>
      publicOrders.create(
        storeRow,
        {
          clientRequestId: randomUUID(),
          customerName: 'Maria',
          customerPhone: '11987654321',
          items,
          fulfillment: 'PICKUP',
          paymentIntent: 'CASH_ON_DELIVERY',
          elapsedMs: 9_000,
          ...overrides,
        } as never,
        '203.0.113.10',
      ),
    );
  }

  async function pendingTicketId(store: Store) {
    const ticket = await inTenant(store, () =>
      prisma.publicOrderTicket.findFirstOrThrow({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          status: 'PENDING_REVIEW',
        },
        select: { id: true },
      }),
    );
    return ticket.id;
  }

  /** Do pedido do cliente ate o aceite do operador. */
  async function placeAndAccept(store: Store) {
    await placeTicket(store);
    const ticketId = await pendingTicketId(store);
    return inTenant(store, () => inbox.accept(operator(store), ticketId));
  }

  /** O que o aceite deixou no banco: item, comanda e pedido. */
  async function acceptedFacts(store: Store, orderId: string) {
    return inTenant(store, async () => {
      const scope = { tenantId: store.tenantId, branchId: store.branchId };
      const [order, items, tickets] = await Promise.all([
        prisma.order.findFirstOrThrow({
          where: { ...scope, id: orderId },
          select: { status: true, brandId: true },
        }),
        prisma.orderItem.findMany({
          where: { ...scope, orderId },
          select: { kitchenStationId: true, status: true },
        }),
        prisma.kitchenTicket.findMany({
          where: { ...scope, orderId },
          select: { kitchenStationId: true },
        }),
      ]);
      return { order, items, tickets };
    });
  }

  /** "Nada foi cobrado": recusou antes de qualquer escrita. */
  async function expectNothingWritten(store: Store) {
    await inTenant(store, async () => {
      const scope = { tenantId: store.tenantId, branchId: store.branchId };
      expect({
        tickets: await prisma.publicOrderTicket.count({ where: scope }),
        cobrancas: await prisma.paymentCharge.count({ where: scope }),
        pedidos: await prisma.order.count({ where: scope }),
        estornos: await prisma.refundIntent.count({ where: scope }),
      }).toEqual({ tickets: 0, cobrancas: 0, pedidos: 0, estornos: 0 });
    });
  }

  async function expectRefusedAsItemGone(promise: Promise<unknown>) {
    await expect(promise).rejects.toMatchObject({
      response: { code: PUBLIC_ORDER_ITEM_UNAVAILABLE },
    });
  }

  describe('a cadeia do link publico', () => {
    it('produto com praca: entra na propria praca, com comanda', async () => {
      const store = await seed({
        stations: [
          { name: 'Cozinha' },
          { name: 'Bar', type: StationType.BAR, sortOrder: 5 },
        ],
        productStation: 'Bar',
      });
      expect((await menuItem(store))?.available).toBe(true);

      const accepted = await placeAndAccept(store);

      const facts = await acceptedFacts(store, accepted.orderId);
      const bar = store.stationIds.get('Bar');
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([bar]);
      expect(facts.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
        bar,
      ]);
      expect(facts.order.status).toBe(OrderStatus.IN_PREPARATION);
    });

    it('sem praca: a loja vende, e o pedido entra na cozinha padrao com comanda', async () => {
      const store = await seed({
        stations: [
          // Vem antes na ordem, mas nao e cozinha.
          { name: 'Bar', type: StationType.BAR, sortOrder: 0 },
          { name: 'Cozinha B', sortOrder: 5 },
          { name: 'Cozinha A', sortOrder: 5 },
          // A primeira da ordem, mas esta desligada.
          { name: 'Cozinha velha', sortOrder: -1, isActive: false },
        ],
        productStation: null,
      });
      expect((await menuItem(store))?.available).toBe(true);

      const accepted = await placeAndAccept(store);

      const facts = await acceptedFacts(store, accepted.orderId);
      const padrao = store.stationIds.get('Cozinha A');
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([
        padrao,
      ]);
      expect(facts.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
        padrao,
      ]);
      expect(facts.order.status).toBe(OrderStatus.IN_PREPARATION);
    });

    it('sem praca e sem cozinha ativa: vai para a primeira praca ativa de qualquer tipo', async () => {
      const store = await seed({
        stations: [
          { name: 'Cozinha', sortOrder: 0, isActive: false },
          { name: 'Doces', type: StationType.DESSERT, sortOrder: 2 },
          { name: 'Bar', type: StationType.BAR, sortOrder: 1 },
        ],
        productStation: null,
      });

      const accepted = await placeAndAccept(store);

      const facts = await acceptedFacts(store, accepted.orderId);
      expect(facts.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
        store.stationIds.get('Bar'),
      ]);
    });

    it('praca inativa: a loja mostra esgotado e o ticket recusa antes de cobrar', async () => {
      const store = await seed({
        stations: [
          { name: 'Cozinha' },
          { name: 'Bar', type: StationType.BAR, isActive: false },
        ],
        productStation: 'Bar',
      });

      expect((await menuItem(store))?.available).toBe(false);
      await expectRefusedAsItemGone(placeTicket(store));
      await expectNothingWritten(store);
    });

    it('filial sem nenhuma praca ativa: a loja mostra esgotado e o ticket recusa antes de cobrar', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha', isActive: false }],
        productStation: null,
      });

      expect((await menuItem(store))?.available).toBe(false);
      await expectRefusedAsItemGone(placeTicket(store));
      await expectNothingWritten(store);
    });

    it('filial sem praca nenhuma cadastrada: o mesmo', async () => {
      const store = await seed({ stations: [], productStation: null });

      expect((await menuItem(store))?.available).toBe(false);
      await expectRefusedAsItemGone(placeTicket(store));
      await expectNothingWritten(store);
    });

    it('servico vende sem praca, nasce entregue e nao abre comanda', async () => {
      const store = await seed({
        stations: [],
        productStation: null,
        productType: ProductType.SERVICE,
      });
      expect((await menuItem(store))?.available).toBe(true);

      const accepted = await placeAndAccept(store);

      const facts = await acceptedFacts(store, accepted.orderId);
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([null]);
      expect(facts.tickets).toEqual([]);
      expect(facts.order.status).toBe(OrderStatus.DELIVERED);
    });

    it('o dono desliga a praca depois do ticket: o aceite recusa e o ticket continua na fila', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }, { name: 'Bar', type: StationType.BAR }],
        productStation: 'Bar',
      });
      await placeTicket(store);
      const ticketId = await pendingTicketId(store);
      await inTenant(store, () =>
        prisma.kitchenStation.updateMany({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: store.stationIds.get('Bar'),
          },
          data: { isActive: false },
        }),
      );

      await expect(
        inTenant(store, () => inbox.accept(operator(store), ticketId)),
      ).rejects.toThrow('Praça inativa');

      expect(await pendingTicketId(store)).toBe(ticketId);
    });

    /*
     * JA PAGO, A PRACA DESLIGADA NAO VIRA ESTORNO. O dinheiro entrou, e o dono
     * desligou a praca depois: o pedido desvia para a padrao, com aviso.
     */
    describe('pedido pago com a praca desligada depois', () => {
      async function paidTicket(store: Store) {
        await placeTicket(store);
        const ticketId = await pendingTicketId(store);
        await inTenant(store, async () => {
          await prisma.publicOrderTicket.updateMany({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              id: ticketId,
            },
            data: { paymentIntent: 'PIX_ONLINE' },
          });
          await prisma.paymentCharge.create({
            data: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              publicOrderTicketId: ticketId,
              provider: 'mercadopago',
              amountCents: 2_000,
              status: 'PAID',
              createdBy: 'prova-praca',
            },
          });
        });
        return ticketId;
      }

      const turnOff = (store: Store, name: string) =>
        inTenant(store, () =>
          prisma.kitchenStation.updateMany({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              id: store.stationIds.get(name),
            },
            data: { isActive: false },
          }),
        );

      it('desvia para a padrao, avisa na comanda, na resposta e na auditoria', async () => {
        const store = await seed({
          stations: [
            { name: 'Cozinha' },
            { name: 'Bar', type: StationType.BAR },
          ],
          productStation: 'Bar',
        });
        const ticketId = await paidTicket(store);
        await turnOff(store, 'Bar');

        const accepted = await inTenant(store, () =>
          inbox.accept(operator(store), ticketId),
        );

        const padrao = store.stationIds.get('Cozinha');
        const facts = await acceptedFacts(store, accepted.orderId);
        expect(facts.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
          padrao,
        ]);
        expect(facts.items.map((item) => item.kitchenStationId)).toEqual([
          padrao,
        ]);
        expect(accepted.stationNotice).toBe(
          'Pedido pago: a praça Bar está desligada, e Hamburguer saiu em Cozinha.',
        );
        await inTenant(store, async () => {
          const item = await prisma.orderItem.findFirstOrThrow({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              orderId: accepted.orderId,
            },
            select: { notes: true },
          });
          expect(item.notes).toBe('Praça Bar desligada: veio para Cozinha.');
          await expect(
            prisma.auditLog.count({
              where: {
                tenantId: store.tenantId,
                branchId: store.branchId,
                action: 'public_order.station_diverted',
                entityId: ticketId,
              },
            }),
          ).resolves.toBe(1);
          await expect(
            prisma.refundIntent.count({
              where: { tenantId: store.tenantId, branchId: store.branchId },
            }),
          ).resolves.toBe(0);
        });
      });

      it('praca propria desligada e nenhuma ativa: aceita nela, com o aviso', async () => {
        const store = await seed({
          stations: [{ name: 'Bar', type: StationType.BAR }],
          productStation: 'Bar',
        });
        const ticketId = await paidTicket(store);
        await turnOff(store, 'Bar');

        const accepted = await inTenant(store, () =>
          inbox.accept(operator(store), ticketId),
        );

        const facts = await acceptedFacts(store, accepted.orderId);
        expect(facts.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
          store.stationIds.get('Bar'),
        ]);
        expect(accepted.stationNotice).toBe(
          'Pedido pago: Hamburguer saiu na praça Bar, que está desligada.',
        );
        await inTenant(store, async () => {
          const item = await prisma.orderItem.findFirstOrThrow({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              orderId: accepted.orderId,
            },
            select: { notes: true },
          });
          expect(item.notes).toBe('Praça Bar está desligada.');
        });
      });

      it('sem praca propria e sem nenhuma ativa continua recusando: o ticket espera na fila', async () => {
        const store = await seed({
          stations: [{ name: 'Cozinha' }],
          productStation: null,
        });
        const ticketId = await paidTicket(store);
        await turnOff(store, 'Cozinha');

        await expect(
          inTenant(store, () => inbox.accept(operator(store), ticketId)),
        ).rejects.toThrow('não tem nenhuma praça ativa');

        expect(await pendingTicketId(store)).toBe(ticketId);
      });

      it('sem cobranca paga a recusa continua', async () => {
        const store = await seed({
          stations: [
            { name: 'Cozinha' },
            { name: 'Bar', type: StationType.BAR },
          ],
          productStation: 'Bar',
        });
        await placeTicket(store);
        const ticketId = await pendingTicketId(store);
        await turnOff(store, 'Bar');

        await expect(
          inTenant(store, () => inbox.accept(operator(store), ticketId)),
        ).rejects.toThrow('Praça inativa');
      });
    });

    it('a etag do cardapio muda quando a disponibilidade calculada muda', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: 'Cozinha',
      });
      const setActive = (isActive: boolean) =>
        inTenant(store, () =>
          prisma.kitchenStation.updateMany({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              id: store.stationIds.get('Cozinha'),
            },
            data: { isActive },
          }),
        );

      const before = await publicMenu(store);
      await setActive(false);
      const off = await publicMenu(store);
      await setActive(true);
      const back = await publicMenu(store);

      // Nenhuma linha de produto mudou: so a praca. O cliente com o cardapio em
      // cache precisa receber o esgotado mesmo assim.
      expect(off.etag).not.toBe(before.etag);
      expect(off.categories[0].items[0].available).toBe(false);
      expect(back.etag).toBe(before.etag);
    });

    it('a praca continua fora do payload publico', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha secreta' }],
        productStation: 'Cozinha secreta',
      });

      const payload = JSON.stringify(await publicMenu(store));

      expect(payload).not.toContain('kitchenStation');
      expect(payload).not.toContain('Cozinha secreta');
      expect(payload).not.toContain(store.stationIds.get('Cozinha secreta'));
      expect(payload).not.toContain('"type"');
    });
  });

  describe('a trava de estoque antes do dinheiro', () => {
    async function withRecipe(store: Store, currentStock: number) {
      await inTenant(store, async () => {
        const scope = { tenantId: store.tenantId, branchId: store.branchId };
        const ingredient = await prisma.ingredient.create({
          data: { ...scope, name: 'Carne', unit: 'KG', currentStock },
        });
        const recipe = await prisma.recipe.create({
          data: { ...scope, productId: store.productId },
        });
        await prisma.recipeItem.create({
          data: {
            ...scope,
            recipeId: recipe.id,
            ingredientId: ingredient.id,
            quantity: 1,
          },
        });
      });
    }

    it('trava ligada e insumo zerado: o ticket recusa antes de cobrar', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: 'Cozinha',
        blockSaleWithoutStock: true,
      });
      await withRecipe(store, 0);

      await expectRefusedAsItemGone(placeTicket(store));
      await expectNothingWritten(store);
    });

    it('trava ligada conta o insumo do pedido inteiro, como o piso da baixa', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: 'Cozinha',
        blockSaleWithoutStock: true,
      });
      await withRecipe(store, 1);

      await expectRefusedAsItemGone(
        placeTicket(store, [
          { productId: store.productId, quantity: 1 },
          { productId: store.productId, quantity: 1 },
        ]),
      );
      await expectNothingWritten(store);
    });

    it('trava ligada e saldo que cobre: passa pelo ticket e pelo aceite', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
        blockSaleWithoutStock: true,
      });
      await withRecipe(store, 5);

      const accepted = await placeAndAccept(store);

      const facts = await acceptedFacts(store, accepted.orderId);
      expect(facts.tickets).toHaveLength(1);
    });

    it('trava desligada: o ticket nao olha estoque', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: 'Cozinha',
      });
      await withRecipe(store, 0);

      await expect(placeTicket(store)).resolves.toBeDefined();
    });

    it('a recusa diz qual prato acabou', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: 'Cozinha',
        blockSaleWithoutStock: true,
      });
      await withRecipe(store, 0);

      await expect(placeTicket(store)).rejects.toMatchObject({
        response: {
          code: PUBLIC_ORDER_ITEM_UNAVAILABLE,
          message: 'Hamburguer acabou. Nada foi cobrado.',
        },
      });
    });

    /*
     * O PISO TAMBEM VALE COM `allowNegativeStock=false`, sem a trava: era o buraco.
     * O ticket olhava so `blockSaleWithoutStock`, o Pix era cobrado, e o aceite
     * recusava no `consumeIfAvailable`.
     */
    describe('allowNegativeStock=false, com a trava desligada', () => {
      const semSaldoNegativo = {
        stations: [{ name: 'Cozinha' }],
        productStation: 'Cozinha',
        blockSaleWithoutStock: false,
        allowNegativeStock: false,
        stockConsumptionTiming: 'ON_ORDER_SENT' as const,
      };

      it('insumo zerado: o ticket recusa antes de cobrar', async () => {
        const store = await seed(semSaldoNegativo);
        await withRecipe(store, 0);

        await expectRefusedAsItemGone(placeTicket(store));
        await expectNothingWritten(store);
      });

      it('e o aceite de fato recusaria: a regra e a mesma do piso', async () => {
        const store = await seed(semSaldoNegativo);
        await withRecipe(store, 1);
        await placeTicket(store);
        const ticketId = await pendingTicketId(store);
        await inTenant(store, () =>
          prisma.ingredient.updateMany({
            where: { tenantId: store.tenantId, branchId: store.branchId },
            data: { currentStock: 0 },
          }),
        );

        await expect(
          inTenant(store, () => inbox.accept(operator(store), ticketId)),
        ).rejects.toThrow();

        expect(await pendingTicketId(store)).toBe(ticketId);
      });

      it('saldo que cobre: passa pelo ticket e pelo aceite', async () => {
        const store = await seed(semSaldoNegativo);
        await withRecipe(store, 3);

        const accepted = await placeAndAccept(store);

        const facts = await acceptedFacts(store, accepted.orderId);
        expect(facts.tickets).toHaveLength(1);
      });

      /*
       * O TIMING PADRAO DA FILIAL. Com `ON_ITEM_DELIVERED` o aceite nao baixa nada e,
       * sem a trava, nao recusa: quem bate no piso e a entrega. O ticket recusa pela
       * mesma regra, porque o insumo que falta hoje e a entrega travada amanha.
       */
      describe('no timing padrao, ON_ITEM_DELIVERED', () => {
        const entrega = {
          ...semSaldoNegativo,
          stockConsumptionTiming: 'ON_ITEM_DELIVERED' as const,
        };

        it('insumo zerado: o ticket recusa antes de cobrar', async () => {
          const store = await seed(entrega);
          await withRecipe(store, 0);

          await expectRefusedAsItemGone(placeTicket(store));
          await expectNothingWritten(store);
        });

        it('o saldo que acaba depois do ticket nao trava o aceite: nada baixou ainda', async () => {
          const store = await seed(entrega);
          await withRecipe(store, 1);
          await placeTicket(store);
          const ticketId = await pendingTicketId(store);
          await inTenant(store, () =>
            prisma.ingredient.updateMany({
              where: { tenantId: store.tenantId, branchId: store.branchId },
              data: { currentStock: 0 },
            }),
          );

          const accepted = await inTenant(store, () =>
            inbox.accept(operator(store), ticketId),
          );

          const facts = await acceptedFacts(store, accepted.orderId);
          expect(facts.tickets).toHaveLength(1);
          await inTenant(store, async () => {
            await expect(
              prisma.stockMovement.count({
                where: { tenantId: store.tenantId, branchId: store.branchId },
              }),
            ).resolves.toBe(0);
          });
        });
      });

      it('linha de servico com receita tambem recusa', async () => {
        const store = await seed({
          ...semSaldoNegativo,
          productStation: null,
          productType: ProductType.SERVICE,
          stockConsumptionTiming: 'ON_ITEM_READY',
        });
        await withRecipe(store, 0);

        await expectRefusedAsItemGone(placeTicket(store));
        await expectNothingWritten(store);
      });
    });

    describe('agendado', () => {
      const scheduledFor = () =>
        new Date(Date.now() + 3 * 60 * 60_000).toISOString();

      /*
       * O ticket nao olha o estoque de hoje, e quem confere e o aceite, na hora do
       * preparo: sem cobranca nao ha dinheiro para virar estorno, e o operador decide.
       */
      it('sem cobranca online nao olha o estoque de hoje, e o aceite confere na hora do preparo', async () => {
        const store = await seed({
          stations: [{ name: 'Cozinha' }],
          productStation: 'Cozinha',
          blockSaleWithoutStock: true,
          publicScheduleEnabled: true,
        });
        await withRecipe(store, 0);

        await placeTicket(store, undefined, { scheduledFor: scheduledFor() });
        const ticketId = await pendingTicketId(store);
        const accept = () =>
          inTenant(store, () => inbox.accept(operator(store), ticketId));

        // Longe da hora, ninguem aceita.
        await expect(accept()).rejects.toThrow(
          'ainda nao entrou na fila de preparo',
        );

        // Chegou a hora e o insumo nao veio: recusa, e o ticket espera.
        await inTenant(store, () =>
          prisma.publicOrderTicket.updateMany({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              id: ticketId,
            },
            data: { scheduledFor: new Date(Date.now() + 60_000) },
          }),
        );
        await expect(accept()).rejects.toThrow('Estoque insuficiente');
        expect(await pendingTicketId(store)).toBe(ticketId);

        // O insumo chegou: aceita e abre a comanda.
        await inTenant(store, () =>
          prisma.ingredient.updateMany({
            where: { tenantId: store.tenantId, branchId: store.branchId },
            data: { currentStock: 5 },
          }),
        );
        const accepted = await accept();

        const facts = await acceptedFacts(store, accepted.orderId);
        expect(facts.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
          store.stationIds.get('Cozinha'),
        ]);
      });

      it('com Pix online continua travado: o dinheiro entra agora', async () => {
        const store = await seed({
          stations: [{ name: 'Cozinha' }],
          productStation: 'Cozinha',
          blockSaleWithoutStock: true,
          publicScheduleEnabled: true,
        });
        await withRecipe(store, 0);

        await expectRefusedAsItemGone(
          placeTicket(store, undefined, {
            scheduledFor: scheduledFor(),
            paymentIntent: 'PIX_ONLINE',
          }),
        );
        await expectNothingWritten(store);
      });

      it('para agora, em dinheiro, continua travado', async () => {
        const store = await seed({
          stations: [{ name: 'Cozinha' }],
          productStation: 'Cozinha',
          blockSaleWithoutStock: true,
          publicScheduleEnabled: true,
        });
        await withRecipe(store, 0);

        await expectRefusedAsItemGone(placeTicket(store));
      });
    });
  });

  describe('loja de marca: a mesma regra', () => {
    it('sem praca: entra na cozinha padrao, com comanda, e o pedido nasce na marca', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
        brand: true,
      });
      expect((await menuItem(store))?.available).toBe(true);

      const accepted = await placeAndAccept(store);

      const facts = await acceptedFacts(store, accepted.orderId);
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([
        store.stationIds.get('Cozinha'),
      ]);
      expect(facts.tickets).toHaveLength(1);
      expect(facts.order.brandId).toBe(store.brandId);
    });

    it('praca inativa: esgotado na marca, e o ticket recusa antes de cobrar', async () => {
      const store = await seed({
        stations: [
          { name: 'Cozinha' },
          { name: 'Bar', type: StationType.BAR, isActive: false },
        ],
        productStation: 'Bar',
        brand: true,
      });

      expect((await menuItem(store))?.available).toBe(false);
      await expectRefusedAsItemGone(placeTicket(store));
      await expectNothingWritten(store);
    });

    it('filial sem nenhuma praca ativa: esgotado na marca tambem', async () => {
      const store = await seed({
        stations: [],
        productStation: null,
        brand: true,
      });

      expect((await menuItem(store))?.available).toBe(false);
      await expectRefusedAsItemGone(placeTicket(store));
      await expectNothingWritten(store);
    });
  });

  describe('venda direta', () => {
    const sale = (store: Store, user = operator(store)) =>
      inTenant(store, () =>
        directOrders.create(user, {
          channel: 'TAKEAWAY',
          items: [{ productId: store.productId, quantity: 1 }],
        }),
      );

    it('sem praca entra na padrao, com comanda', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
      });

      const created = await sale(store);

      const facts = await acceptedFacts(store, created.order.id);
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([
        store.stationIds.get('Cozinha'),
      ]);
      expect(facts.tickets).toHaveLength(1);
    });

    it('filial sem nenhuma praca ativa recusa, com a frase que diz isso', async () => {
      const store = await seed({ stations: [], productStation: null });

      await expect(sale(store)).rejects.toThrow(
        'Esta filial não tem nenhuma praça ativa',
      );
    });

    it('visao Rua: nasce entregue, sem cozinha, e nao precisa de praca', async () => {
      const store = await seed({ stations: [], productStation: null });
      const street = randomUUID();
      await inTenant(store, () =>
        prisma.user.create({
          data: {
            id: street,
            tenantId: store.tenantId,
            branchId: store.branchId,
            email: `rua-${randomUUID()}@test.local`,
            name: 'Vendedor de rua',
            passwordHash: 'x',
            operationalView: 'STREET',
          },
        }),
      );

      const created = await sale(store, { ...operator(store), sub: street });

      const facts = await acceptedFacts(store, created.order.id);
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([null]);
      expect(facts.tickets).toEqual([]);
      expect(facts.order.status).toBe(OrderStatus.DELIVERED);
    });

    it('visao Rua com outra praca ativa tambem nao vai para a padrao', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
      });
      const street = randomUUID();
      await inTenant(store, () =>
        prisma.user.create({
          data: {
            id: street,
            tenantId: store.tenantId,
            branchId: store.branchId,
            email: `rua-${randomUUID()}@test.local`,
            name: 'Vendedor de rua',
            passwordHash: 'x',
            operationalView: 'STREET',
          },
        }),
      );

      const created = await sale(store, { ...operator(store), sub: street });

      const facts = await acceptedFacts(store, created.order.id);
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([null]);
      expect(facts.tickets).toEqual([]);
    });

    it('servico nao usa a padrao', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
        productType: ProductType.SERVICE,
      });

      const created = await sale(store);

      const facts = await acceptedFacts(store, created.order.id);
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([null]);
      expect(facts.tickets).toEqual([]);
    });
  });

  describe('salao, garcom e conta na mesa', () => {
    /** O que `TableSessionsService.open` grava: sessao, conta e mesa ocupada. */
    async function openTable(store: Store) {
      return inTenant(store, async () => {
        const scope = { tenantId: store.tenantId, branchId: store.branchId };
        const openedBy = randomUUID();
        const table = await prisma.restaurantTable.create({
          data: { ...scope, code: '7', capacity: 4 },
        });
        const session = await prisma.tableSession.create({
          data: {
            ...scope,
            tableId: table.id,
            openedBy,
            waiterId: openedBy,
            status: TableSessionStatus.OPEN,
          },
        });
        await prisma.bill.create({
          data: {
            ...scope,
            tableSessionId: session.id,
            status: BillStatus.OPEN,
            subtotalCents: 0,
            serviceFeeCents: 0,
            discountCents: 0,
            totalCents: 0,
            paidCents: 0,
          },
        });
        await prisma.restaurantTable.updateMany({
          where: { ...scope, id: table.id },
          data: { status: TableStatus.OCCUPIED, currentSessionId: session.id },
        });
        return session.id;
      });
    }

    async function draftWithItem(store: Store, sessionId: string) {
      const user = operator(store);
      return inTenant(store, async () => {
        const order = await orders.create(user, { tableSessionId: sessionId });
        const withItem = await orders.addItem(user, order.id, {
          productId: store.productId,
          quantity: 1,
        });
        return { user, orderId: order.id, withItem };
      });
    }

    it('garcom: o rascunho ja nasce na padrao e o envio abre a comanda nela', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
      });
      const sessionId = await openTable(store);

      const { user, orderId } = await draftWithItem(store, sessionId);
      const padrao = store.stationIds.get('Cozinha');
      const draft = await acceptedFacts(store, orderId);
      expect(draft.items.map((item) => item.kitchenStationId)).toEqual([
        padrao,
      ]);
      expect(draft.tickets).toEqual([]);

      await inTenant(store, () => orders.send(user, orderId, {}));

      const sent = await acceptedFacts(store, orderId);
      expect(sent.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
        padrao,
      ]);
    });

    it('rascunho antigo sem praca: o envio grava a padrao no item e abre a comanda', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
      });
      const sessionId = await openTable(store);
      const { user, orderId } = await draftWithItem(store, sessionId);
      await inTenant(store, () =>
        prisma.orderItem.updateMany({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            orderId,
          },
          data: { kitchenStationId: null },
        }),
      );

      await inTenant(store, () => orders.send(user, orderId, {}));

      const padrao = store.stationIds.get('Cozinha');
      const sent = await acceptedFacts(store, orderId);
      expect(sent.items.map((item) => item.kitchenStationId)).toEqual([padrao]);
      expect(sent.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
        padrao,
      ]);
    });

    it('filial sem nenhuma praca ativa: o garcom nao consegue lancar', async () => {
      const store = await seed({ stations: [], productStation: null });
      const sessionId = await openTable(store);

      await expect(draftWithItem(store, sessionId)).rejects.toThrow(
        'Esta filial não tem nenhuma praça ativa',
      );
    });

    it('o dono desliga a praca com o rascunho aberto: o envio recusa', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }, { name: 'Grelha', sortOrder: 2 }],
        productStation: 'Grelha',
      });
      const sessionId = await openTable(store);
      const { user, orderId } = await draftWithItem(store, sessionId);
      await inTenant(store, () =>
        prisma.kitchenStation.updateMany({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: store.stationIds.get('Grelha'),
          },
          data: { isActive: false },
        }),
      );

      await expect(
        inTenant(store, () => orders.send(user, orderId, {})),
      ).rejects.toThrow('Praça inativa');

      const draft = await acceptedFacts(store, orderId);
      expect(draft.tickets).toEqual([]);
      expect(draft.order.status).toBe(OrderStatus.DRAFT);
    });

    it('conta na mesa: o pedido nasce enviado, na padrao', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
      });
      const sessionId = await openTable(store);

      const created = await inTenant(store, () =>
        orders.createSentForSession(operator(store), {
          tableSessionId: sessionId,
          items: [{ productId: store.productId, quantity: 1 }],
        }),
      );

      const padrao = store.stationIds.get('Cozinha');
      const facts = await acceptedFacts(store, created.order.id);
      expect(facts.items.map((item) => item.kitchenStationId)).toEqual([
        padrao,
      ]);
      expect(facts.tickets.map((ticket) => ticket.kitchenStationId)).toEqual([
        padrao,
      ]);
    });

    it('conta na mesa: filial sem praca ativa recusa', async () => {
      const store = await seed({ stations: [], productStation: null });
      const sessionId = await openTable(store);

      await expect(
        inTenant(store, () =>
          orders.createSentForSession(operator(store), {
            tableSessionId: sessionId,
            items: [{ productId: store.productId, quantity: 1 }],
          }),
        ),
      ).rejects.toThrow('Esta filial não tem nenhuma praça ativa');
    });
  });

  describe('o painel le a mesma resposta', () => {
    it('`/products` diz para onde vai quem nao tem praca, e `/kitchen-stations` qual e a padrao', async () => {
      const store = await seed({
        stations: [
          { name: 'Bar', type: StationType.BAR },
          { name: 'Cozinha', sortOrder: 3 },
        ],
        productStation: null,
      });
      const user = operator(store);

      const [list, stationRows] = await inTenant(store, () =>
        Promise.all([products.findAll(user), stations.findAll(user)]),
      );

      expect(list[0]).toMatchObject({
        fallbackStation: {
          id: store.stationIds.get('Cozinha'),
          name: 'Cozinha',
        },
      });
      expect(
        stationRows
          .filter((station) => station.isDefault)
          .map((station) => station.name),
      ).toEqual(['Cozinha']);
    });

    it('filial sem praca ativa: `fallbackStation` e null, e ninguem e a padrao', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha', isActive: false }],
        productStation: null,
      });
      const user = operator(store);

      const [list, stationRows] = await inTenant(store, () =>
        Promise.all([products.findAll(user), stations.findAll(user)]),
      );

      expect(list[0]).toMatchObject({ fallbackStation: null });
      expect(stationRows.map((station) => station.isDefault)).toEqual([false]);
    });

    it('produto com praca e servico nao carregam o campo', async () => {
      const store = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: 'Cozinha',
      });
      const service = await seed({
        stations: [{ name: 'Cozinha' }],
        productStation: null,
        productType: ProductType.SERVICE,
      });

      const own = await inTenant(store, () =>
        products.findAll(operator(store)),
      );
      const served = await inTenant(service, () =>
        products.findAll(operator(service)),
      );

      expect(own[0]).not.toHaveProperty('fallbackStation');
      expect(served[0]).not.toHaveProperty('fallbackStation');
    });
  });
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'PUBLIC_STORE_ENABLED') return 'true';
      if (key === 'PUBLIC_STOREFRONT') return 'true';
      if (key === 'PUBLIC_PICKUP') return 'true';
      if (key === 'DELIVERY_ENABLED') return 'true';
      if (key === 'PUBLIC_DELIVERY') return 'true';
      if (key === 'PUBLIC_ADDRESS_MAP') return 'true';
      if (key === 'PUBLIC_PIX_ONLINE') return 'true';
      if (key === 'PUBLIC_STORE_TOKEN_SECRET') return 'ab'.repeat(32);
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
