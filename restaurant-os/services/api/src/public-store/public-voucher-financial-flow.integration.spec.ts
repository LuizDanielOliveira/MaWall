import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  GeocodePrecisionSource,
  PaymentMethod,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsController } from '../bills/bills.controller';
import { BillsService } from '../bills/bills.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { CouponsService } from '../coupons/coupons.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { RoutingProvider } from '../delivery/routing-provider';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import type { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { DirectOrderService } from '../orders/direct-order.service';
import type { PaymentChargesService } from '../payments/payment-charges.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  DeliveryQuoteService,
  quoteInputsFingerprint,
} from './delivery-quote.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PublicMenuService } from './public-menu.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { PublicOrderService } from './public-order.service';
import { PublicStoreResolverService } from './public-store-resolver.service';

jest.setTimeout(60_000);

const UNIT_CENTS = 2_290;
const ITEMS_CENTS = UNIT_CENTS * 2;
const DELIVERY_CENTS = 500;
const VOUCHER = PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY;

/**
 * Vale na porta e um recebimento manual: nenhum provedor de vale e inventado.
 * Intake, aceite, materializacao, razao, idempotencia e fechamento sao os
 * servicos de producao contra PostgreSQL. Apenas efeitos externos (rota,
 * realtime, telemetria e cobrancas online que nao existem neste fluxo) sao
 * substituidos; o teste reconfere que nenhuma PaymentCharge foi criada.
 */
describe('public voucher: real intake through bill settlement', () => {
  const tenantContext = new TenantContextService();
  let prisma: PrismaService;
  let tenantId: string;
  let config: ConfigService;
  let releaseConfig: Record<string, string>;
  let databaseUrl: string;
  function ti(name: string, callback: () => Promise<void>) {
    it(name, () => tenantContext.runWithTenant(tenantId, callback));
  }

  beforeAll(async () => {
    databaseUrl = process.env.DATABASE_URL ?? '';
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    // Keep the real Prisma test-database guard while testing production
    // release policy in the separate configuration supplied to services.
    prisma = new PrismaService(
      new ConfigService({
        DATABASE_URL: databaseUrl,
        DATABASE_POOL_SIZE: 3,
        NODE_ENV: 'test',
      }),
      tenantContext,
    );
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    releaseConfig = {
      DATABASE_URL: databaseUrl,
      NODE_ENV: 'production',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_PICKUP: 'true',
      PUBLIC_DELIVERY: 'true',
      DELIVERY_ENABLED: 'true',
      PUBLIC_ADDRESS_MAP: 'true',
      PUBLIC_VOUCHER_ON_DELIVERY: 'true',
      PUBLIC_PIX_ONLINE: 'false',
      PUBLIC_CARD_ONLINE: 'false',
      PUBLIC_STORE_TOKEN_SECRET: randomUUID().repeat(2),
    };
    config = new ConfigService(releaseConfig);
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
            name: 'Voucher integration',
            slug: `voucher-${randomUUID()}`,
          },
        }),
    );
  });

  afterEach(async () => {
    await tenantContext.runWithTenant(tenantId, async () => {
      const where = { tenantId };
      // Financial/event relations use RESTRICT: remove only this test tenant,
      // in dependency order, before deleting its disposable fixture root.
      await prisma.cashWalletEntry.deleteMany({ where });
      await prisma.externalPaymentRecord.deleteMany({ where });
      await prisma.cashMovement.deleteMany({ where });
      await prisma.cashRegister.deleteMany({ where });
      await prisma.idempotencyKey.deleteMany({ where });
      await prisma.outboxEvent.deleteMany({ where });
      await prisma.eventStoreEntry.deleteMany({ where });
      await prisma.stockMovement.deleteMany({ where });
      await prisma.deliveryOrder.deleteMany({ where });
      await prisma.publicOrderTicket.deleteMany({ where });
      await prisma.order.deleteMany({ where });
      await prisma.auditLog.deleteMany({ where });
      await prisma.product.deleteMany({ where });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  for (const fulfillment of ['PICKUP', 'DELIVERY'] as const) {
    ti(
      `${fulfillment}: one manual voucher receipt, authoritative total and closed bill after replays`,
      async () => {
        const fixture = await seed();
        const services = buildServices(prisma, config);
        const { store, request } = await prepare(
          fixture,
          services,
          fulfillment,
        );
        const placed = await services.orders.create(
          store,
          request,
          '203.0.113.10',
        );
        const replay = await services.orders.create(
          store,
          request,
          '203.0.113.10',
        );
        expect(replay).toEqual(placed);
        const scope = { tenantId, branchId: fixture.branchId };
        const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
          where: scope,
        });
        const totalCents =
          ITEMS_CENTS + (fulfillment === 'DELIVERY' ? DELIVERY_CENTS : 0);
        expect(ticket).toMatchObject({
          status: 'PENDING_REVIEW',
          paymentIntent: VOUCHER,
          totalCents,
          cashTenderedCents: null,
          cashChangeCents: null,
          orderId: null,
        });
        expect(ticket.releasedToStoreAt).not.toBeNull();
        expect(await prisma.publicOrderTicket.count({ where: scope })).toBe(1);
        expect(await prisma.order.count({ where: scope })).toBe(0);
        expect(await prisma.bill.count({ where: scope })).toBe(0);
        expect(await prisma.externalPaymentRecord.count({ where: scope })).toBe(
          0,
        );

        const accepted = await services.inbox.accept(
          actor(fixture.branchId),
          ticket.id,
        );
        await expect(
          services.inbox.accept(actor(fixture.branchId), ticket.id),
        ).rejects.toMatchObject({ status: 409 });
        expect(await prisma.order.count({ where: scope })).toBe(1);
        const bill = await prisma.bill.findFirstOrThrow({
          where: { ...scope, orderId: accepted.orderId },
        });
        expect(bill).toMatchObject({
          status: 'PAYMENT_REQUESTED',
          subtotalCents: totalCents,
          totalCents,
          paidCents: 0,
          discountCents: 0,
          serviceFeeCents: 0,
        });
        if (fulfillment === 'DELIVERY') {
          const delivery = await prisma.deliveryOrder.findFirstOrThrow({
            where: { ...scope, orderId: accepted.orderId },
          });
          expect(delivery).toMatchObject({
            paymentMethod: PaymentMethod.VOUCHER,
            totalCents,
            deliveryFeeCents: DELIVERY_CENTS,
            amountReceivedCents: null,
            changeCents: 0,
          } satisfies Partial<typeof delivery>);
        }
        await payAndClose(services, fixture.branchId, bill.id, totalCents);
        expect(await prisma.paymentCharge.count({ where: scope })).toBe(0);
      },
    );
  }

  ti(
    'delivery without the map retains the address and settles the full confirmed total including its fee',
    async () => {
      const fixture = await seed();
      releaseConfig.PUBLIC_ADDRESS_MAP = 'false';
      const services = buildServices(prisma, config);
      const { store, request } = await prepare(fixture, services, 'DELIVERY');
      await services.orders.create(store, request, '203.0.113.10');
      const scope = { tenantId, branchId: fixture.branchId };
      const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
        where: scope,
      });
      expect(ticket).toMatchObject({
        addressStreet: 'Avenida Paulista',
        addressNumber: '10',
        addressPostalCode: '01310100',
        latitude: null,
        longitude: null,
        precisionSource: null,
        deliveryFeeCents: DELIVERY_CENTS,
        totalCents: ITEMS_CENTS + DELIVERY_CENTS,
      });
      const accepted = await services.inbox.accept(
        actor(fixture.branchId),
        ticket.id,
      );
      expect(accepted.deliveryCreated).toBe(false);
      expect(await prisma.deliveryOrder.count({ where: scope })).toBe(0);
      const bill = await prisma.bill.findFirstOrThrow({
        where: { ...scope, orderId: accepted.orderId },
      });
      // A route still needs the team, but that does not cancel the delivery
      // agreed with the customer or change its server-authoritative price.
      expect(bill).toMatchObject({
        status: 'PAYMENT_REQUESTED',
        subtotalCents: ITEMS_CENTS + DELIVERY_CENTS,
        totalCents: ITEMS_CENTS + DELIVERY_CENTS,
        paidCents: 0,
      });
      await payAndClose(
        services,
        fixture.branchId,
        bill.id,
        ITEMS_CENTS + DELIVERY_CENTS,
      );
      expect(await prisma.paymentCharge.count({ where: scope })).toBe(0);
    },
  );

  for (const disabled of ['global', 'branch'] as const) {
    ti(
      `${disabled} off refuses a new voucher before ticket, order or ledger creation`,
      async () => {
        const fixture = await seed();
        const services = buildServices(prisma, config);
        if (disabled === 'global')
          releaseConfig.PUBLIC_VOUCHER_ON_DELIVERY = 'false';
        else
          await prisma.branchSettings.updateMany({
            where: { tenantId, branchId: fixture.branchId },
            data: { publicOrderAcceptsVoucher: false },
          });
        const { store, request } = await prepare(fixture, services, 'PICKUP');
        await expect(
          services.orders.create(store, request, '203.0.113.10'),
        ).rejects.toMatchObject({
          status: disabled === 'global' ? 409 : 400,
        });
        const where = { tenantId, branchId: fixture.branchId };
        expect(await prisma.publicOrderTicket.count({ where })).toBe(0);
        expect(await prisma.order.count({ where })).toBe(0);
        expect(await prisma.bill.count({ where })).toBe(0);
        expect(await prisma.externalPaymentRecord.count({ where })).toBe(0);
        expect(await prisma.paymentCharge.count({ where })).toBe(0);
      },
    );
  }

  ti(
    'closing new intake does not strand a voucher already promised to the customer',
    async () => {
      const fixture = await seed();
      const services = buildServices(prisma, config);
      const { store, request } = await prepare(fixture, services, 'DELIVERY');
      await services.orders.create(store, request, '203.0.113.10');
      const scope = { tenantId, branchId: fixture.branchId };
      const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
        where: scope,
      });
      releaseConfig.PUBLIC_VOUCHER_ON_DELIVERY = 'false';
      await prisma.branchSettings.updateMany({
        where: scope,
        data: { publicOrderAcceptsVoucher: false },
      });
      const accepted = await services.inbox.accept(
        actor(fixture.branchId),
        ticket.id,
      );
      const delivery = await prisma.deliveryOrder.findFirstOrThrow({
        where: { ...scope, orderId: accepted.orderId },
      });
      expect(delivery.paymentMethod).toBe(PaymentMethod.VOUCHER);
      const bill = await prisma.bill.findFirstOrThrow({
        where: { ...scope, orderId: accepted.orderId },
      });
      await payAndClose(
        services,
        fixture.branchId,
        bill.id,
        ITEMS_CENTS + DELIVERY_CENTS,
      );
      expect(await prisma.paymentCharge.count({ where: scope })).toBe(0);
    },
  );

  async function seed() {
    const branchId = randomUUID();
    const productId = randomUUID();
    const kitchenStationId = randomUUID();
    const slug = `voucher-${randomUUID()}`;
    await prisma.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Voucher branch',
        slug: 'principal',
        publicOrderingEnabled: true,
        latitude: -23.5613,
        longitude: -46.6565,
        deliveryConfig: {
          maxKm: 10,
          zones: [{ maxKm: 10, feeCents: DELIVERY_CENTS }],
        },
      },
    });
    await prisma.branchSettings.create({
      data: {
        tenantId,
        branchId,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: true,
        publicOrderAcceptsVoucher: true,
        publicOrderAutoAccept: false,
        requireOpenCashRegisterForPayments: true,
      },
    });
    await prisma.branchStorefrontSlug.create({
      data: { slug, tenantId, branchId, createdBy: 'voucher-fixture' },
    });
    await prisma.kitchenStation.create({
      data: { id: kitchenStationId, tenantId, branchId, name: 'Cozinha' },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        branchId,
        kitchenStationId,
        name: 'Prato da casa',
        priceCents: UNIT_CENTS,
      },
    });
    const shift = await prisma.shift.create({
      data: {
        tenantId,
        branchId,
        status: 'OPEN',
        openedAt: new Date(),
        openedBy: 'voucher-fixture',
      },
    });
    await prisma.cashRegister.create({
      data: {
        tenantId,
        branchId,
        shiftId: shift.id,
        name: 'Caixa',
        status: 'OPEN',
        openedAt: new Date(),
        openedBy: 'voucher-fixture',
      },
    });
    return { branchId, productId, slug };
  }

  async function prepare(
    fixture: Awaited<ReturnType<typeof seed>>,
    services: ReturnType<typeof buildServices>,
    fulfillment: 'PICKUP' | 'DELIVERY',
  ) {
    const resolved = await new PublicStoreResolverService(prisma).resolve(
      fixture.slug,
    );
    if (resolved.kind !== 'store')
      throw new Error('Expected the seeded public store');
    let quoteToken: string | undefined;
    if (fulfillment === 'DELIVERY') {
      const quote = await services.quotes.quote(resolved.store, {
        address: {
          postalCode: '01310100',
          street: 'Avenida Paulista',
          district: 'Bela Vista',
          city: 'Sao Paulo',
          state: 'SP',
        },
        number: '10',
        complement: null,
        reference: null,
        coordinate: {
          latitude: -23.5551,
          longitude: -46.6521,
          source: GeocodePrecisionSource.GEOCODE,
          meters: 10,
        },
        inputsFingerprint: quoteInputsFingerprint({
          postalCode: '01310100',
          number: '10',
        }),
        subtotalCents: ITEMS_CENTS,
      });
      expect(quote.delivery).toMatchObject({
        feeCents: DELIVERY_CENTS,
        withinRange: true,
      });
      quoteToken = quote.quoteToken;
    }
    const request: CreatePublicOrderDto = {
      clientRequestId: randomUUID(),
      customerName: 'Cliente do vale',
      customerPhone: '11987654321',
      items: [{ productId: fixture.productId, quantity: 2 }],
      fulfillment,
      quoteToken,
      paymentIntent: VOUCHER,
      cashTenderedCents: 10_000,
      elapsedMs: 9_000,
      privacyNoticeVersion: '2026-09-02',
    };
    return { store: resolved.store, request };
  }

  async function payAndClose(
    services: ReturnType<typeof buildServices>,
    branchId: string,
    billId: string,
    totalCents: number,
  ) {
    const user = actor(branchId);
    const where = { tenantId, branchId, billId };
    const body = { method: PaymentMethod.VOUCHER, amountCents: totalCents };
    // A voucher cannot manufacture change or collect more than the bill.
    await expect(
      services.bills.registerPayment(
        user,
        billId,
        { ...body, amountCents: totalCents + 1 },
        `voucher-over-${randomUUID()}`,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(await prisma.externalPaymentRecord.count({ where })).toBe(0);
    const key = `voucher-receipt-${randomUUID()}`;
    const paid = await services.bills.registerPayment(user, billId, body, key);
    const repeated = await services.bills.registerPayment(
      user,
      billId,
      body,
      key,
    );
    expect(repeated).toEqual(paid);
    const records = await prisma.externalPaymentRecord.findMany({ where });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      method: PaymentMethod.VOUCHER,
      amountCents: totalCents,
      tenderedCents: totalCents,
      changeCents: 0,
    });
    expect(records[0]?.cashRegisterId).not.toBeNull();
    expect(records[0]?.idempotencyKeyId).not.toBeNull();
    expect(
      await prisma.bill.findFirstOrThrow({
        where: { tenantId, branchId, id: billId },
      }),
    ).toMatchObject({ status: 'PAID', totalCents, paidCents: totalCents });
    await services.bills.close(user, billId, {});
    await expect(services.bills.close(user, billId, {})).rejects.toMatchObject({
      status: 400,
      response: { code: 'BILL_ALREADY_CLOSED' },
    });
    // Reopening the same receipt after closure must replay, never receive twice.
    expect(
      await services.bills.registerPayment(user, billId, body, key),
    ).toEqual(paid);
    expect(await prisma.externalPaymentRecord.count({ where })).toBe(1);
    expect(
      await prisma.bill.findFirstOrThrow({
        where: { tenantId, branchId, id: billId },
      }),
    ).toMatchObject({ status: 'CLOSED', totalCents, paidCents: totalCents });
    expect(
      await prisma.auditLog.count({
        where: { tenantId, branchId, entityId: billId, action: 'bill.closed' },
      }),
    ).toBe(1);
  }

  for (const allowOverpayment of [false, true]) {
    ti(
      `cash pickup intake, settlement and replay agree when change is ${allowOverpayment}`,
      async () => {
        const fixture = await seed();
        const where = { tenantId, branchId: fixture.branchId };
        await prisma.branchSettings.updateMany({
          where,
          data: { allowOverpayment, publicOrderMaxChangeCents: 1000 },
        });
        const services = buildServices(prisma, config);
        const { store, request } = await prepare(fixture, services, 'PICKUP');
        request.paymentIntent = PublicOrderPaymentIntent.CASH_ON_DELIVERY;
        request.cashTenderedCents = ITEMS_CENTS + 500;
        if (!allowOverpayment) {
          await expect(
            services.orders.create(store, request, '203.0.113.10'),
          ).rejects.toMatchObject({ status: 400 });
          expect(await prisma.publicOrderTicket.count({ where })).toBe(0);
          request.cashTenderedCents = ITEMS_CENTS;
        }
        const created = await services.orders.create(
          store,
          request,
          '203.0.113.10',
        );
        await services.orders.create(store, request, '203.0.113.10');
        expect(await prisma.publicOrderTicket.count({ where })).toBe(1);
        const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
          where,
        });
        expect(created).toBeDefined();
        expect(ticket.cashChangeCents).toBe(allowOverpayment ? 500 : 0);
        const accepted = await services.inbox.accept(
          actor(fixture.branchId),
          ticket.id,
        );
        const bill = await prisma.bill.findFirstOrThrow({
          where: { ...where, orderId: accepted.orderId },
        });
        const body = {
          method: PaymentMethod.CASH,
          amountCents: request.cashTenderedCents,
        };
        const key = `cash-receipt-${randomUUID()}`;
        const paid = await services.bills.registerPayment(
          actor(fixture.branchId),
          bill.id,
          body,
          key,
        );
        expect(
          await services.bills.registerPayment(
            actor(fixture.branchId),
            bill.id,
            body,
            key,
          ),
        ).toEqual(paid);
        const records = await prisma.externalPaymentRecord.findMany({
          where: { ...where, billId: bill.id },
        });
        expect(records).toHaveLength(1);
        expect(records[0]).toMatchObject({
          amountCents: ITEMS_CENTS,
          tenderedCents: request.cashTenderedCents,
          changeCents: allowOverpayment ? 500 : 0,
        });
        await services.bills.close(actor(fixture.branchId), bill.id, {});
        expect(
          await services.bills.registerPayment(
            actor(fixture.branchId),
            bill.id,
            body,
            key,
          ),
        ).toEqual(paid);
      },
    );
  }

  ti(
    'delivery change does not inherit the counter overpayment policy',
    async () => {
      const fixture = await seed();
      const where = { tenantId, branchId: fixture.branchId };
      await prisma.branchSettings.updateMany({
        where,
        data: { allowOverpayment: false, publicOrderMaxChangeCents: 1000 },
      });
      const services = buildServices(prisma, config);
      const { store, request } = await prepare(fixture, services, 'DELIVERY');
      request.paymentIntent = PublicOrderPaymentIntent.CASH_ON_DELIVERY;
      request.cashTenderedCents = ITEMS_CENTS + DELIVERY_CENTS + 500;
      await services.orders.create(store, request, '203.0.113.10');
      expect(
        await prisma.publicOrderTicket.findFirstOrThrow({ where }),
      ).toMatchObject({ cashChangeCents: 500 });
    },
  );

  function actor(branchId: string): JwtPayload {
    return {
      tenantId,
      branchId,
      sub: 'voucher-fixture',
      email: 'operator@example.invalid',
      authVersion: 1,
    };
  }
});

function buildServices(prisma: PrismaService, config: ConfigService) {
  const realtime = {
    emitToBranch: jest.fn(),
    emitToTenant: jest.fn(),
    emitToKitchen: jest.fn(),
    emitToBar: jest.fn(),
    emitToUser: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const signals = {
    ticketCreated: jest.fn(),
    ticketAccepted: jest.fn(),
    ticketRejectedByOperator: jest.fn(),
    ticketCancelledByCustomer: jest.fn(),
    orderRefusedByCap: jest.fn(),
  } as unknown as PublicStorefrontSignalsService;
  const routing = {
    route: jest.fn().mockResolvedValue({
      geometry: [],
      distanceMeters: 2_000,
      durationSec: 720,
      source: 'mapbox',
      liveTraffic: true,
    }),
  } as unknown as RoutingProvider;
  const charges = {
    refundSettledCharge: jest.fn(),
    settleMigratedCharges: jest.fn().mockResolvedValue(undefined),
  } as unknown as PaymentChargesService;
  const audit = new AuditLogService(prisma);
  const settings = new SettingsService(prisma, audit, realtime);
  const stock = new StockService(prisma, audit, realtime, settings);
  const events = new DomainEventsService(prisma, config);
  const coupons = new CouponsService(prisma);
  const direct = new DirectOrderService(
    prisma,
    stock,
    settings,
    events,
    realtime,
    audit,
  );
  const inbox = new PublicOrderInboxService(
    prisma,
    direct,
    realtime,
    audit,
    charges,
    signals,
    routing,
    events,
    config,
    undefined,
    undefined,
    coupons,
  );
  const quotes = new DeliveryQuoteService(prisma, routing, config, coupons);
  const orders = new PublicOrderService(
    prisma,
    new PublicMenuService(prisma),
    realtime,
    config,
    quotes,
    inbox,
    signals,
    charges,
    coupons,
    events,
    audit,
  );
  const idempotency = new IdempotencyService(prisma);
  const wallet = new CashWalletService(prisma, audit, realtime);
  const bills = new BillsController(
    new BillsService(
      prisma,
      audit,
      realtime,
      settings,
      stock,
      wallet,
      events,
      idempotency,
      config,
    ),
    idempotency,
  );
  return { orders, inbox, quotes, bills };
}
