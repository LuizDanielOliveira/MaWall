import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PaymentMethod } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  CourierLinkGuard,
  type CourierRunContext,
  type CourierRunRequest,
} from './courier-link.guard';
import {
  CourierLinkService,
  type CourierPortalView,
} from './courier-link.service';
import { DeliveryService } from './delivery.service';

jest.setTimeout(60_000);

let guardContext: TenantContextService;

/**
 * A PORTA NA VISTA, CONTRA O POSTGRES DE VERDADE (Entregas V3 4.2).
 *
 *   - V3-PAY05: o Pix online SEM conta so e "pago" com a cobranca do ticket
 *     comprovada (PAID/SETTLED), lida em lote pelo `readRun`; a intencao
 *     sozinha e ONLINE_PENDING, com o total a cobrar. Com conta, a conta prova
 *     (saldo aberto = ONLINE_PENDING com o saldo);
 *   - FIN06: a Central (`DeliveryDto.doorPayment`) diz exatamente o que o
 *     portal diz, porque as duas leem a mesma `doorPaymentView`;
 *   - o pagamento na conta avisa a Central depois do commit
 *     (`delivery.updated` com `transition: 'payment'`).
 */
describe('a porta na vista (integracao, Entregas V3 4.2)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  guardContext = harness.tenantContext;
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Porta na vista',
        slug: `porta-na-vista-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.paymentCharge.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.cashRegister.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'V3-PAY05: Pix online SEM conta e SEM cobranca comprovada nao e "pago"; com a cobranca PAID, e',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = await seedStop(prisma, w, {
        intent: 'PIX_ONLINE',
        bill: 'none',
      });
      const { links, delivery } = buildServices(prisma);
      const run = await courierRun(links, w, s.courierId);

      const semProva = stopOf(await links.readRun(run), s.deliveryId).payment;
      expect(semProva).toMatchObject({
        state: 'ONLINE_PENDING',
        dueCents: TOTAL,
        totalCents: TOTAL,
        proven: { paidCents: 0, online: 'NONE' },
      });
      expect(semProva.method).not.toBe('PREPAID');

      // Uma cobranca pendente continua nao provando nada.
      await seedCharge(prisma, w, s.ticketId, 'PENDING');
      expect(
        stopOf(await links.readRun(run), s.deliveryId).payment,
      ).toMatchObject({
        state: 'ONLINE_PENDING',
        proven: { online: 'PENDING' },
      });

      // A cobranca comprovada: agora sim, "pago".
      await seedCharge(prisma, w, s.ticketId, 'PAID');
      const comProva = stopOf(await links.readRun(run), s.deliveryId).payment;
      expect(comProva).toMatchObject({
        state: 'PAID',
        method: 'PREPAID',
        dueCents: null,
        totalCents: null,
        proven: { online: 'PAID' },
      });

      // FIN06: a Central le a MESMA vista.
      const central = await delivery.overview(tenantId, w.branchId);
      const linha = central.deliveries.find((d) => d.id === s.deliveryId);
      expect(linha?.doorPayment).toEqual(comProva);
    },
  );

  ti(
    'V3-PAY05 com conta: Pix online com saldo aberto e ONLINE_PENDING pelo saldo; conta quitada e PAID',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = await seedStop(prisma, w, {
        intent: 'PIX_ONLINE',
        bill: 'PAYMENT_REQUESTED',
        paidCents: 2_000,
      });
      const { links, delivery } = buildServices(prisma);
      const run = await courierRun(links, w, s.courierId);
      const aberta = stopOf(await links.readRun(run), s.deliveryId).payment;
      expect(aberta).toMatchObject({
        state: 'ONLINE_PENDING',
        dueCents: TOTAL - 2_000,
        basis: {
          dueCents: TOTAL - 2_000,
          state: 'ONLINE_PENDING',
          declarationRevision: null,
        },
        proven: { paidCents: 2_000 },
      });
      const central = await delivery.overview(tenantId, w.branchId);
      expect(
        central.deliveries.find((d) => d.id === s.deliveryId)?.doorPayment,
      ).toEqual(aberta);

      await prisma.bill.updateMany({
        where: { id: s.billId, tenantId },
        data: { paidCents: TOTAL },
      });
      expect(
        stopOf(await links.readRun(run), s.deliveryId).payment,
      ).toMatchObject({ state: 'PAID', totalCents: null });
    },
  );

  ti(
    'o pagamento na conta avisa a Central depois do commit: delivery.updated com transition payment',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = await seedStop(prisma, w, {
        intent: 'CASH_ON_DELIVERY',
        bill: 'PAYMENT_REQUESTED',
      });
      await openCashRegister(prisma, w);
      const { bills, realtime } = buildServices(prisma);
      await bills.registerPayment(
        actor(w),
        s.billId!,
        { method: PaymentMethod.PIX_EXTERNAL, amountCents: 1_000 },
        `pagamento-${randomUUID()}`,
      );
      const avisos = (realtime.emitToBranch as jest.Mock).mock.calls.filter(
        ([, , event]) => event === 'delivery.updated',
      );
      expect(avisos).toEqual([
        [
          tenantId,
          w.branchId,
          'delivery.updated',
          { deliveryOrderId: s.deliveryId, transition: 'payment' },
        ],
      ]);
    },
  );
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

const TOTAL = 7_000;

type World = { tenantId: string; branchId: string };

function actor(w: World): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: w.tenantId,
    branchId: w.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

async function seedWorld(
  prisma: PrismaService,
  tenantId: string,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Porta na vista',
      slug: `porta-vista-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  return { tenantId, branchId };
}

async function seedStop(
  prisma: PrismaService,
  w: World,
  options: {
    intent: 'PIX_ONLINE' | 'CASH_ON_DELIVERY';
    bill: 'none' | 'PAYMENT_REQUESTED';
    paidCents?: number;
  },
) {
  const { tenantId, branchId } = w;
  const courierId = randomUUID();
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: 'Entregador da porta',
      status: 'ON_ROUTE',
      isActive: true,
    },
  });
  const orderId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      origin: 'PUBLIC_LINK',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: TOTAL,
      totalCents: TOTAL,
    },
  });
  const billId =
    options.bill === 'none'
      ? null
      : (
          await prisma.bill.create({
            data: {
              tenantId,
              branchId,
              orderId,
              channel: 'DELIVERY',
              status: options.bill,
              subtotalCents: TOTAL,
              totalCents: TOTAL,
              paidCents: options.paidCents ?? 0,
            },
          })
        ).id;
  // A linha da conta: e dela que o recalculo do pagamento soma.
  if (billId) {
    await prisma.billItem.create({
      data: {
        tenantId,
        branchId,
        billId,
        nameSnapshot: 'Prato',
        quantity: 1,
        unitPriceCents: TOTAL,
        totalCents: TOTAL,
      },
    });
  }
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId,
      branchId,
      orderId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
      channel: 'DELIVERY',
      status: 'ACCEPTED',
      customerName: 'Cliente',
      customerPhone: '11999990000',
      itemsSnapshot: [],
      subtotalCents: TOTAL,
      totalCents: TOTAL,
      menuEtag: 'etag',
      expiresAt: new Date(Date.now() + 60 * 60_000),
      sourceIpHash: 'hash',
      paymentIntent: options.intent,
    },
  });
  const deliveryId = randomUUID();
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      orderId,
      code: `#D-${randomUUID().slice(0, 4)}`,
      customerName: 'Cliente',
      addressLine: 'Rua Um, 100',
      latitude: -23.52,
      longitude: -46.63,
      items: [{ name: 'Prato', qty: 1 }],
      totalCents: TOTAL,
      courierId,
      attemptNo: 1,
      routeSeq: 1,
      dispatchedAt: new Date(Date.now() - 30 * 60_000),
      status: 'DISPATCHED',
      paymentStatus: 'PENDING',
    },
  });
  return { courierId, deliveryId, billId, ticketId: ticket.id };
}

async function seedCharge(
  prisma: PrismaService,
  w: World,
  ticketId: string,
  status: 'PENDING' | 'PAID',
) {
  await prisma.paymentCharge.create({
    data: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      publicOrderTicketId: ticketId,
      provider: 'mercadopago',
      providerChargeId: `MP-${randomUUID()}`,
      environment: 'production',
      amountCents: TOTAL,
      status,
      ...(status === 'PAID' ? { paidAt: new Date() } : {}),
      createdBy: 'integration-actor',
      expiresAt: new Date(Date.now() + 15 * 60_000),
    },
  });
}

async function openCashRegister(prisma: PrismaService, w: World) {
  await prisma.cashRegister.create({
    data: {
      id: randomUUID(),
      tenantId: w.tenantId,
      branchId: w.branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
}

function stopOf(view: CourierPortalView, deliveryId: string) {
  const stop = view.run.stops.find((item) => item.deliveryId === deliveryId);
  if (!stop) throw new Error(`parada ${deliveryId} fora da vista`);
  return stop;
}

async function courierRun(
  links: CourierLinkService,
  w: World,
  courierId: string,
): Promise<CourierRunContext> {
  const issued = await links.issue(actor(w), courierId);
  const token = issued.href.slice(issued.href.lastIndexOf('/') + 1);
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await new CourierLinkGuard(
    (links as unknown as { prisma: PrismaService }).prisma,
    guardContext,
  ).canActivate(context);
  return request.courierRun!;
}

function buildServices(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      allowCourtesy: false,
      requireCourtesyReason: true,
      requireOpenCashRegisterForPayments: false,
      allowPartialPayments: true,
      allowOverpayment: false,
    }),
  } as unknown as SettingsService;
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
    } as unknown as StockService,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
  const delivery = new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    bills,
    new IdempotencyService(prisma),
  );
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: 'https://pedir.mawall.test',
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-da-porta-na-vista',
    }),
    audit,
    realtime,
    delivery,
  );
  return { bills, delivery, links, realtime };
}

function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      if (key in extra) return extra[key];
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key in extra) return extra[key];
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
