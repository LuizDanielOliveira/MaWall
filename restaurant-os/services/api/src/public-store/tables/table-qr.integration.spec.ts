import { createHash, randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { defer, lastValueFrom } from 'rxjs';
import {
  BillStatus,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { AuditLogService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/auth.types';
import { CouponsService } from '../../coupons/coupons.service';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import type { RoutingProvider } from '../../delivery/routing-provider';
import { DomainEventsService } from '../../domain-events/domain-events.service';
import { HttpIdempotencyInterceptor } from '../../domain-events/http-idempotency.interceptor';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { StockService } from '../../inventory/stock.service';
import type { PublicStorefrontSignalsService } from '../../observability/public-storefront-signals.service';
import { DirectOrderService } from '../../orders/direct-order.service';
import { OrdersService } from '../../orders/orders.service';
import type { PaymentChargesService } from '../../payments/payment-charges.service';
import type { RealtimeService } from '../../realtime/realtime.service';
import { SettingsService } from '../../settings/settings.service';
import { DeliveryQuoteService } from '../delivery-quote.service';
import type { CreatePublicOrderDto } from '../dto/create-public-order.dto';
import { PublicBranchesService } from '../public-branches.service';
import { PublicCatalogController } from '../public-catalog.controller';
import { PublicMenuService } from '../public-menu.service';
import { PublicOrderInboxService } from '../public-order-inbox.service';
import { PublicOrderService } from '../public-order.service';
import { PublicOrderContextService } from '../public-order-context.service';
import { StoreCustomerSessionResolver } from '../customer/store-customer.guard';
import { tableContextRefOf } from '../public-order-context';
import { lockBoundTableAdmission } from '../public-order-table-binding';
import { Prisma } from '@prisma/client';
import type { ResolvedStore } from '../public-store-resolver.service';
import {
  PUBLIC_COUPON_UNAVAILABLE,
  PUBLIC_TABLE_CLOSED,
  PUBLIC_TABLE_NOT_FOUND,
  PUBLIC_TABLE_SESSION_CHANGED,
} from '../public-store-error-copy';
import { TableQrAdminController } from './table-qr-admin.controller';
import { TableQrAdminService } from './table-qr-admin.service';

jest.setTimeout(90_000);

/**
 * PEDIDO NA MESA PELO QR, DE PONTA A PONTA, CONTRA O POSTGRES (Loja App v5,
 * onda 1c — D5 / D26 / D28 / S-06 / S-24).
 *
 * O que so o banco prova:
 *
 *   1. o dono emite o QR (o token volta UMA vez; no banco fica o SHA-256) e o
 *      `GET /table/:token` resolve `{ tableLabel, sessionOpen }` — SO na loja
 *      que o emitiu: o mesmo token no slug de OUTRO tenant e 404;
 *   2. com a mesa FECHADA o pedido e recusado (409 `PUBLIC_TABLE_CLOSED`) e
 *      nenhum ticket nasce; com a mesa ABERTA o ticket nasce `DINE_IN` com
 *      `tableId` + hash, e NAO e aceito automaticamente mesmo com o
 *      autoaceite ligado na filial;
 *   3. o aceite humano pendura o pedido na SESSAO ABERTA: `Order` com
 *      `tableSessionId`, comanda na praca, linha na CONTA DA MESA (nenhuma
 *      conta nova), total da conta atualizado, ticket `ACCEPTED` apontando
 *      para o pedido, mesa em `ORDER_IN_PROGRESS`;
 *   4. rotacionar o QR mata o token antigo (404 na leitura e no pedido) e o
 *      novo passa a valer; a lista do dono mostra o hash novo e a rotacao;
 *   5. (revisao da onda 1c) a emissao pelo interceptor HTTP REAL nao deixa o
 *      token em `IdempotencyKey` (M1), e duas emissoes simultaneas deixam UM
 *      QR ativo (m1); cupom na mesa e recusado sem escrita (M4); a fila do
 *      operador mostra a mesa e se o QR ainda vale (M3); e a mesa fechada e
 *      reaberta depois do pedido recusa o aceite sem tocar na conta nova (M2).
 */
describe('mesa por QR — emissao, leitura, pedido e aceite (Loja App v5, 1c)', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let config: ConfigService;
  let catalog: PublicCatalogController;
  let qr: TableQrAdminService;
  let orders: PublicOrderService;
  let inbox: PublicOrderInboxService;
  let quotes: DeliveryQuoteService;
  let idempotency: IdempotencyService;
  let realtime: RealtimeService;
  let emitToBranch: jest.Mock;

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
    config = configService(databaseUrl);
    prisma = new PrismaService(config, tenantContext);
    await prisma.onModuleInit();

    emitToBranch = jest.fn();
    realtime = {
      emitToBranch,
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
        durationSec: 600,
        distanceMeters: 1_000,
        source: 'mapbox' as const,
        liveTraffic: false,
      }),
    } as unknown as RoutingProvider;

    const audit = new AuditLogService(prisma);
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    const coupons = new CouponsService(prisma);
    const menu = new PublicMenuService(prisma);
    quotes = new DeliveryQuoteService(prisma, routing, config, coupons);
    idempotency = new IdempotencyService(prisma);
    const directOrders = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
    );
    // O servico REAL de pedidos: e ele quem pendura o pedido na conta da mesa,
    // e um duble aqui nao provaria nada sobre a conta.
    const ordersService = new OrdersService(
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
      events,
      config,
      undefined,
      undefined,
      coupons,
      ordersService,
    );
    orders = new PublicOrderService(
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
    const branches = new PublicBranchesService(prisma);
    catalog = new PublicCatalogController(branches, config);
    qr = new TableQrAdminService(prisma, audit);
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('two QRs in the same branch keep each order in its original table, attendance and bill', async () => {
    const loja = await seedStore(prisma, tenantContext, 'same-branch-tables');
    const dono = manager(loja);
    const otherTableId = randomUUID();
    const outraMesa = { ...loja, tableId: otherTableId };
    const within = <T>(fn: () => T) =>
      tenantContext.runWithTenant(loja.tenantId, fn);
    await within(() =>
      prisma.restaurantTable.create({
        data: {
          id: otherTableId,
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          code: '13',
          capacity: 4,
        },
      }),
    );
    const mesa12 = await abrirMesa(prisma, tenantContext, loja, dono.sub);
    const mesa13 = await abrirMesa(prisma, tenantContext, outraMesa, dono.sub);
    const qr12 = await within(() => qr.issue(dono, loja.tableId));
    const qr13 = await within(() => qr.issue(dono, otherTableId));
    expect(qr12.token).not.toBe(qr13.token);
    const ref12 = tableContextRefOf(loja.tableId, mesa12.sessionId);
    const ref13 = tableContextRefOf(otherTableId, mesa13.sessionId);
    await expect(
      within(() => catalog.tableOf(loja.store, qr12.token, 'v5')),
    ).resolves.toMatchObject({ tableLabel: 'Mesa 12', tableContextRef: ref12 });
    await expect(
      within(() => catalog.tableOf(loja.store, qr13.token, 'v5')),
    ).resolves.toMatchObject({ tableLabel: 'Mesa 13', tableContextRef: ref13 });

    // A reference or a client-supplied table identifier cannot redirect QR 12.
    await expect(
      within(() =>
        orders.create(
          loja.store,
          {
            ...pedido(loja, qr12.token),
            orderProtocol: 'v5',
            tableContextRef: ref13,
          },
          '203.0.113.23',
        ),
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: PUBLIC_TABLE_SESSION_CHANGED },
    });
    expect(
      await within(() =>
        prisma.publicOrderTicket.count({
          where: { tenantId: loja.tenantId, branchId: loja.branchId },
        }),
      ),
    ).toBe(0);

    for (const entry of [
      { token: qr12.token, ref: ref12, tableId: loja.tableId, ...mesa12 },
      { token: qr13.token, ref: ref13, tableId: otherTableId, ...mesa13 },
    ]) {
      const body: CreatePublicOrderDto = {
        ...pedido(loja, entry.token),
        orderProtocol: 'v5',
        tableContextRef: entry.ref,
        privacyNoticePresentedVersion: '2026-10-01',
      };
      await within(() => orders.create(loja.store, body, '203.0.113.23'));
      const ticket = await within(() =>
        prisma.publicOrderTicket.findFirstOrThrow({
          where: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            clientRequestId: body.clientRequestId,
          },
        }),
      );
      expect(ticket).toMatchObject({
        tableId: entry.tableId,
        tableSessionId: entry.sessionId,
        privacyNoticePresentedVersion: '2026-10-01',
        privacyNoticeVersion: null,
        privacyConsentAt: null,
      });
      const accepted = await within(() => inbox.accept(dono, ticket.id));
      const order = await within(() =>
        prisma.order.findFirstOrThrow({
          where: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            id: accepted.orderId,
          },
        }),
      );
      expect(order.tableSessionId).toBe(entry.sessionId);
      expect(
        await within(() =>
          prisma.billItem.count({
            where: {
              tenantId: loja.tenantId,
              branchId: loja.branchId,
              billId: entry.billId,
            },
          }),
        ),
      ).toBe(2);
      expect(
        await within(() =>
          prisma.kitchenTicket.count({
            where: {
              tenantId: loja.tenantId,
              branchId: loja.branchId,
              orderId: accepted.orderId,
            },
          }),
        ),
      ).toBe(1);
    }
    const bills = await within(() =>
      prisma.bill.findMany({
        where: { tenantId: loja.tenantId, branchId: loja.branchId },
        select: { id: true, tableSessionId: true, totalCents: true },
      }),
    );
    expect(bills).toHaveLength(2);
    expect(bills).toEqual(
      expect.arrayContaining([
        {
          id: mesa12.billId,
          tableSessionId: mesa12.sessionId,
          totalCents: CONTA_DA_MESA_CENTS,
        },
        {
          id: mesa13.billId,
          tableSessionId: mesa13.sessionId,
          totalCents: CONTA_DA_MESA_CENTS,
        },
      ]),
    );
  });

  it('v5 persists exact attendance; receipt permits original QR or rotated QR only in that same OPEN attendance', async () => {
    const loja = await seedStore(prisma, tenantContext, 'v5-receipt');
    const dono = manager(loja);
    const emitted = await tenantContext.runWithTenant(loja.tenantId, () =>
      qr.issue(dono, loja.tableId),
    );
    const opened = await abrirMesa(prisma, tenantContext, loja, dono.sub);
    const tableContextRef = tableContextRefOf(loja.tableId, opened.sessionId);
    const body = {
      ...pedido(loja, emitted.token),
      orderProtocol: 'v5' as const,
      tableContextRef,
    };
    const contexts = new PublicOrderContextService(
      prisma,
      config,
      new StoreCustomerSessionResolver(prisma),
      idempotency,
    );
    const within = <T>(fn: () => T) =>
      tenantContext.runWithTenant(loja.tenantId, fn);
    await expect(
      within(() => catalog.tableOf(loja.store, emitted.token, 'v5')),
    ).resolves.toEqual({
      tableLabel: 'Mesa 12',
      sessionOpen: true,
      tableContextRef,
    });
    await expect(
      within(() => catalog.tableOf(loja.store, emitted.token)),
    ).resolves.toEqual({ tableLabel: 'Mesa 12', sessionOpen: true });
    await within(() =>
      contexts.authorizePlacement(loja.store, body, undefined),
    );
    const result = await within(() =>
      idempotency.runTransactional({
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        scope: 'public-order.create',
        key: body.clientRequestId,
        request: PublicOrderService.canonicalIdempotencyRequest(body),
        receiptVersion: 2,
        resourceType: 'PublicOrderTicket',
        serializeResult: (receipt) => orders.serializePublicReceipt(receipt),
        replayResult: (stored) =>
          orders.replayPublicReceipt(loja.store, stored),
        handler: () => orders.create(loja.store, body, '203.0.113.22'),
      }),
    );
    const ticket = await within(() =>
      prisma.publicOrderTicket.findFirstOrThrow({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          clientRequestId: body.clientRequestId,
        },
      }),
    );
    expect(ticket.tableSessionId).toBe(opened.sessionId);
    expect(ticket.totalCents).toBe(TOTAL_DO_PEDIDO_CENTS);
    expect(JSON.stringify(ticket)).not.toContain(emitted.token);
    const card = jest.spyOn(orders, 'cobrarCartaoSeNecessario');
    const pix = jest.spyOn(orders, 'emitirPixSeNecessario');
    const query = {
      orderProtocol: 'v5' as const,
      clientRequestId: body.clientRequestId,
      tableContextRef,
      tableToken: emitted.token,
    };
    await expect(
      within(() => contexts.receipt(loja.store, query, undefined)),
    ).resolves.toEqual({ state: 'COMPLETED', receipt: result });
    await expect(
      within(() =>
        contexts.receipt(
          loja.store,
          { ...query, tableToken: undefined },
          undefined,
        ),
      ),
    ).rejects.toMatchObject({ status: 404 });
    const rotated = await within(() => qr.issue(dono, loja.tableId));
    await expect(
      within(() =>
        contexts.receipt(
          loja.store,
          { ...query, tableToken: rotated.token },
          undefined,
        ),
      ),
    ).resolves.toEqual({ state: 'COMPLETED', receipt: result });
    await fecharMesa(prisma, tenantContext, loja, opened.sessionId);
    await abrirMesa(prisma, tenantContext, loja, dono.sub);
    await expect(
      within(() => contexts.receipt(loja.store, query, undefined)),
    ).resolves.toEqual({ state: 'COMPLETED', receipt: result });
    await expect(
      within(() =>
        contexts.receipt(
          loja.store,
          { ...query, tableToken: rotated.token },
          undefined,
        ),
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      within(() => inbox.accept(dono, ticket.id)),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: PUBLIC_TABLE_SESSION_CHANGED },
    });
    expect(card).not.toHaveBeenCalled();
    expect(pix).not.toHaveBeenCalled();
    card.mockRestore();
    pix.mockRestore();
  });

  it('Bill→Table lock waits and re-reads a close committed after the initial attendance read', async () => {
    const loja = await seedStore(prisma, tenantContext, 'v5-close-race');
    const dono = manager(loja);
    const emitted = await tenantContext.runWithTenant(loja.tenantId, () =>
      qr.issue(dono, loja.tableId),
    );
    const opened = await abrirMesa(prisma, tenantContext, loja, dono.sub);
    let blockerEntered!: () => void;
    let release!: () => void;
    let initialRead!: () => void;
    const held = new Promise<void>((resolve) => {
      blockerEntered = resolve;
    });
    const releaseBarrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = new Promise<void>((resolve) => {
      initialRead = resolve;
    });
    const blocker = tenantContext.runWithTenant(loja.tenantId, () =>
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Bill" WHERE "tenantId" = ${loja.tenantId} AND "branchId" = ${loja.branchId} AND "id" = ${opened.billId} FOR UPDATE`,
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "RestaurantTable" WHERE "tenantId" = ${loja.tenantId} AND "branchId" = ${loja.branchId} AND "id" = ${loja.tableId} FOR UPDATE`,
        );
        blockerEntered();
        await releaseBarrier;
        await tx.tableSession.updateMany({
          where: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            id: opened.sessionId,
          },
          data: { status: TableSessionStatus.CLOSED, closedAt: new Date() },
        });
      }),
    );
    await held;
    const admission = tenantContext.runWithTenant(loja.tenantId, () =>
      prisma.$transaction(async (tx) => {
        let reads = 0;
        const wrapped = Object.create(tx) as Prisma.TransactionClient;
        Object.defineProperty(wrapped, 'tableSession', {
          value: {
            findFirst: async (args: Prisma.TableSessionFindFirstArgs) => {
              const row = await tx.tableSession.findFirst(args);
              if (++reads === 1) initialRead();
              return row;
            },
          },
        });
        await lockBoundTableAdmission(wrapped, loja.store, {
          tableId: loja.tableId,
          sessionId: opened.sessionId,
          tokenHash: emitted.tokenHash,
        });
      }),
    );
    const outcome = admission.then(
      () => null,
      (error: unknown) => error,
    );
    try {
      await read;
    } finally {
      release();
    }
    await blocker;
    expect(await outcome).toMatchObject({
      status: 409,
      response: { code: PUBLIC_TABLE_SESSION_CHANGED },
    });
    expect(
      await tenantContext.runWithTenant(loja.tenantId, () =>
        prisma.publicOrderTicket.count({
          where: { tenantId: loja.tenantId, branchId: loja.branchId },
        }),
      ),
    ).toBe(0);
  });

  it('emite, le, recusa com a mesa fechada, aceita com a mesa aberta e rotaciona', async () => {
    const loja = await seedStore(prisma, tenantContext, 'mesa-qr');
    const outra = await seedStore(prisma, tenantContext, 'mesa-qr-outra');
    const dono = manager(loja);

    // 1. EMISSAO: o token volta em claro uma vez; no banco, so o hash.
    const emitido = await tenantContext.runWithTenant(loja.tenantId, () =>
      qr.issue(dono, loja.tableId),
    );
    expect(emitido).toMatchObject({
      tableId: loja.tableId,
      tableLabel: 'Mesa 12',
      rotated: false,
      fragment: `#mesa=${emitido.token}`,
    });
    expect(emitido.tokenHash).toBe(sha256(emitido.token));
    const noBanco = await tenantContext.runWithTenant(loja.tenantId, () =>
      prisma.tableQrToken.findMany({
        where: { tenantId: loja.tenantId, branchId: loja.branchId },
      }),
    );
    expect(noBanco).toHaveLength(1);
    expect(noBanco[0]).toMatchObject({
      tokenHash: emitido.tokenHash,
      active: true,
      createdBy: dono.sub,
    });
    expect(JSON.stringify(noBanco)).not.toContain(emitido.token);
    const auditoria = await tenantContext.runWithTenant(loja.tenantId, () =>
      prisma.auditLog.findMany({
        where: {
          tenantId: loja.tenantId,
          action: 'storefront.table_qr_issued',
        },
      }),
    );
    expect(auditoria).toHaveLength(1);
    expect(JSON.stringify(auditoria)).not.toContain(emitido.token);

    // 2. LEITURA PUBLICA: a mesa identificada, ainda fechada; noutro tenant, 404.
    await expect(
      tenantContext.runWithTenant(loja.tenantId, () =>
        catalog.tableOf(loja.store, emitido.token),
      ),
    ).resolves.toEqual({ tableLabel: 'Mesa 12', sessionOpen: false });
    await expect(
      tenantContext.runWithTenant(outra.tenantId, () =>
        catalog.tableOf(outra.store, emitido.token),
      ),
    ).rejects.toMatchObject({ status: 404 });

    // 3. PEDIDO COM A MESA FECHADA: 409, nada gravado.
    await expect(
      tenantContext.runWithTenant(loja.tenantId, () =>
        orders.create(loja.store, pedido(loja, emitido.token), '203.0.113.9'),
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: PUBLIC_TABLE_CLOSED },
    });
    expect(
      await tenantContext.runWithTenant(loja.tenantId, () =>
        prisma.publicOrderTicket.count({
          where: { tenantId: loja.tenantId, branchId: loja.branchId },
        }),
      ),
    ).toBe(0);

    // O garcom abre a mesa.
    const sessao = await abrirMesa(prisma, tenantContext, loja, dono.sub);
    await expect(
      tenantContext.runWithTenant(loja.tenantId, () =>
        catalog.tableOf(loja.store, emitido.token),
      ),
    ).resolves.toEqual({ tableLabel: 'Mesa 12', sessionOpen: true });

    // 4. PEDIDO COM A MESA ABERTA: ticket DINE_IN, mesa + hash, sem autoaceite.
    const recibo = await tenantContext.runWithTenant(loja.tenantId, () =>
      orders.create(loja.store, pedido(loja, emitido.token), '203.0.113.9'),
    );
    expect(recibo.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);
    // A meia a meia cobrou SO o sabor mais caro (D6) — e esse e o total que o
    // aceite, abaixo, tem de reproduzir na conta da mesa.
    expect(recibo.totalCents).toBe(TOTAL_DO_PEDIDO_CENTS);
    // Da tempo ao `deferAfterCommit` de compatibilidade rodar, se rodasse.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const ticket = await tenantContext.runWithTenant(loja.tenantId, () =>
      prisma.publicOrderTicket.findFirstOrThrow({
        where: { tenantId: loja.tenantId, branchId: loja.branchId },
      }),
    );
    expect(ticket).toMatchObject({
      channel: OrderChannel.DINE_IN,
      tableId: loja.tableId,
      tableQrTokenHash: emitido.tokenHash,
      // Autoaceite LIGADO na filial e mesmo assim o ticket espera um humano.
      status: PublicOrderTicketStatus.PENDING_REVIEW,
      orderId: null,
      reviewedBy: null,
      deliveryFeeCents: 0,
      addressLabel: null,
    });
    expect(JSON.stringify(ticket)).not.toContain(emitido.token);

    // 5. ACEITE HUMANO: o pedido entra na CONTA DA MESA.
    const aceite = await tenantContext.runWithTenant(loja.tenantId, () =>
      inbox.accept(dono, ticket.id),
    );
    expect(aceite).toEqual({
      ticketId: ticket.id,
      orderId: expect.any(String) as string,
      deliveryCreated: false,
    });
    await tenantContext.runWithTenant(loja.tenantId, async () => {
      const order = await prisma.order.findFirstOrThrow({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: aceite.orderId,
        },
      });
      expect(order).toMatchObject({
        tableSessionId: sessao.sessionId,
        channel: OrderChannel.DINE_IN,
        origin: OrderOrigin.PUBLIC_LINK,
        status: OrderStatus.IN_PREPARATION,
        customerName: 'Cliente Mesa',
        // O MESMO total que o cliente confirmou: o pedido interno precifica a
        // meia a meia pela mesma regra do ticket (D6), ou o aceite nao existe.
        subtotalCents: TOTAL_DO_PEDIDO_CENTS,
        totalCents: TOTAL_DO_PEDIDO_CENTS,
      });
      expect(order.code).toMatch(/^#M-[0-9A-F]{6}$/);
      expect(order.sentAt).not.toBeNull();

      const itens = await prisma.orderItem.findMany({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          orderId: order.id,
        },
      });
      expect(itens).toHaveLength(2);
      const burger = itens.find((item) => item.productId === loja.productId)!;
      const pizza = itens.find((item) => item.productId === loja.pizzaId)!;
      expect(burger).toMatchObject({
        quantity: 2,
        unitPriceCents: 2_290,
        notes: 'sem cebola',
        kitchenStationId: loja.kitchenStationId,
        status: 'IN_PREPARATION',
      });
      expect(pizza).toMatchObject({
        quantity: 1,
        unitPriceCents: 4_990 + 1_500,
        kitchenStationId: loja.kitchenStationId,
        status: 'IN_PREPARATION',
      });
      // O retrato dos sabores na comanda: a Portuguesa com o preco dela, a
      // Calabresa a zero ("inclusa no preco do maior") — o que a cozinha le.
      const sabores = await prisma.orderItemModifier.findMany({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          orderItemId: pizza.id,
        },
        orderBy: { nameSnapshot: 'asc' },
      });
      expect(
        sabores.map((s) => [s.nameSnapshot, s.priceCents, s.quantity]),
      ).toEqual([
        ['Calabresa', 0, 1],
        ['Portuguesa', 1_500, 1],
      ]);

      // Uma praca so (Cozinha): os dois itens saem na MESMA comanda.
      const comandas = await prisma.kitchenTicket.count({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          orderId: order.id,
        },
      });
      expect(comandas).toBe(1);

      // A conta da MESA recebeu as linhas; nenhuma conta nova nasceu.
      const linhas = await prisma.billItem.findMany({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          billId: sessao.billId,
        },
      });
      expect(linhas).toHaveLength(2);
      expect(
        linhas.map((linha) => [linha.orderItemId, linha.totalCents]).sort(),
      ).toEqual(
        [
          [burger.id, 2 * 2_290],
          [pizza.id, 4_990 + 1_500],
        ].sort(),
      );
      const conta = await prisma.bill.findFirstOrThrow({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: sessao.billId,
        },
      });
      expect(conta).toMatchObject({
        status: BillStatus.OPEN,
        subtotalCents: TOTAL_DO_PEDIDO_CENTS,
        totalCents: CONTA_DA_MESA_CENTS,
      });
      expect(
        await prisma.bill.count({
          where: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            orderId: order.id,
          },
        }),
      ).toBe(0);

      const depois = await prisma.publicOrderTicket.findFirstOrThrow({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: ticket.id,
        },
      });
      expect(depois).toMatchObject({
        status: PublicOrderTicketStatus.ACCEPTED,
        orderId: order.id,
        reviewedBy: dono.sub,
      });

      const mesa = await prisma.restaurantTable.findFirstOrThrow({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: loja.tableId,
        },
      });
      expect(mesa.status).toBe(TableStatus.ORDER_IN_PROGRESS);
    });
    expect(emitToBranch).toHaveBeenCalledWith(
      loja.tenantId,
      loja.branchId,
      'public_order.accepted',
      { ticketId: ticket.id, orderId: aceite.orderId, deliveryCreated: false },
    );

    // 6. ROTACAO: o QR antigo morre; o novo passa a valer.
    const rotacionado = await tenantContext.runWithTenant(loja.tenantId, () =>
      qr.issue(dono, loja.tableId),
    );
    expect(rotacionado.rotated).toBe(true);
    expect(rotacionado.token).not.toBe(emitido.token);
    await expect(
      tenantContext.runWithTenant(loja.tenantId, () =>
        catalog.tableOf(loja.store, emitido.token),
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      tenantContext.runWithTenant(loja.tenantId, () =>
        orders.create(loja.store, pedido(loja, emitido.token), '203.0.113.9'),
      ),
    ).rejects.toMatchObject({
      status: 404,
      response: { code: PUBLIC_TABLE_NOT_FOUND },
    });
    await expect(
      tenantContext.runWithTenant(loja.tenantId, () =>
        catalog.tableOf(loja.store, rotacionado.token),
      ),
    ).resolves.toEqual({ tableLabel: 'Mesa 12', sessionOpen: true });

    const lista = await tenantContext.runWithTenant(loja.tenantId, () =>
      qr.list(dono),
    );
    expect(lista.activeCount).toBe(1);
    expect(lista.tables).toEqual([
      expect.objectContaining({
        tableId: loja.tableId,
        tableLabel: 'Mesa 12',
        active: expect.objectContaining({
          tokenHash: rotacionado.tokenHash,
        }) as unknown,
        rotatedCount: 1,
      }),
    ]);
    expect(JSON.stringify(lista)).not.toContain(rotacionado.token);
    expect(JSON.stringify(lista)).not.toContain(emitido.token);
  });

  /*
   * REVISAO DA ONDA 1c, M1 + m1 — o token em claro NAO pode sobreviver em
   * recibo idempotente, e dois cliques simultaneos nao deixam dois QRs vivos.
   *
   * O caso de cima chama `qr.issue` direto e por isso nunca via a TERCEIRA
   * escrita da emissao: o recibo do kernel HTTP (`IdempotencyKey.response`),
   * que guardava `{ token, fragment: '#mesa=<token>' }` inteiro. Aqui a
   * chamada atravessa o interceptor REAL, com o `Reflector` real lendo os
   * decorators reais do controller — exatamente o caminho da requisicao.
   */
  it('emitir pelo kernel HTTP real nao grava o token em recibo nenhum, e emissoes simultaneas deixam UM QR ativo', async () => {
    const loja = await seedStore(prisma, tenantContext, 'mesa-qr-recibo');
    const dono = manager(loja);
    const interceptor = new HttpIdempotencyInterceptor(
      idempotency,
      new Reflector(),
      config,
    );
    const controller = new TableQrAdminController(qr);

    const emitido = await tenantContext.runWithTenant(loja.tenantId, () =>
      lastValueFrom(
        interceptor.intercept(
          contextoDeEmissao(dono, loja.tableId, randomUUID()),
          { handle: () => defer(() => controller.issue(dono, loja.tableId)) },
        ),
      ),
    );
    expect(emitido.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    await tenantContext.runWithTenant(loja.tenantId, async () => {
      const recibos = await prisma.idempotencyKey.findMany({
        where: { tenantId: loja.tenantId },
      });
      // Nenhuma linha do journal carrega o token — nem no `response`, nem em
      // coluna nenhuma. E a rota nem abre recibo (`ONE_TIME_SECRET`).
      expect(JSON.stringify(recibos)).not.toContain(emitido.token);
      expect(
        recibos.filter((recibo) =>
          recibo.scope.startsWith('storefront-tables'),
        ),
      ).toHaveLength(0);
    });

    // m1: dois cliques do dono chegando juntos (cada um com a sua chave, como
    // o `apiFetch` faz). A trava da mesa serializa: sobra UM QR ativo.
    await Promise.all([
      tenantContext.runWithTenant(loja.tenantId, () =>
        qr.issue(dono, loja.tableId),
      ),
      tenantContext.runWithTenant(loja.tenantId, () =>
        qr.issue(dono, loja.tableId),
      ),
    ]);
    const ativos = await tenantContext.runWithTenant(loja.tenantId, () =>
      prisma.tableQrToken.count({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          tableId: loja.tableId,
          active: true,
        },
      }),
    );
    expect(ativos).toBe(1);
  });

  /*
   * REVISAO DA ONDA 1c, M2 + M3 + M4.
   *
   * M4: cupom no pedido de mesa e recusado ANTES de qualquer escrita — o
   * desconto iria para a conta COMPARTILHADA, onde o desconto manual do garcom
   * o substitui.
   * M2: a mesa fecha e reabre entre o pedido e o aceite; o aceite recusa com
   * `PUBLIC_TABLE_SESSION_CHANGED` e NADA cai na conta de quem chegou depois.
   * M3: a fila do operador diz DE QUAL MESA e o ticket e se o QR dele ainda
   * vale — sem nunca publicar o hash.
   */
  it('cupom na mesa e recusado; a fila mostra a mesa; mesa reaberta depois do pedido recusa o aceite sem tocar na conta nova', async () => {
    const loja = await seedStore(prisma, tenantContext, 'mesa-reaberta');
    const dono = manager(loja);
    const emitido = await tenantContext.runWithTenant(loja.tenantId, () =>
      qr.issue(dono, loja.tableId),
    );
    const primeira = await abrirMesa(prisma, tenantContext, loja, dono.sub);

    // M4: um envelope de retirada ASSINADO com cupom, usado num pedido de mesa.
    const comCupom = quotes.issueQuoteToken({
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      latitude: null,
      longitude: null,
      precisionSource: null,
      precisionMeters: null,
      distanceMeters: 0,
      feeCents: 0,
      withinRange: true,
      estimated: false,
      address: {
        street: '',
        number: '',
        complement: null,
        district: '',
        city: '',
        state: '',
        postalCode: '',
        reference: null,
      },
      exp: Date.now() + 600_000,
      etaMinutes: null,
      couponId: randomUUID(),
      couponCode: 'BEMVINDO15',
      discountCents: 1_500,
      subtotalCents: TOTAL_DO_PEDIDO_CENTS,
      fulfillment: 'PICKUP',
    });
    await expect(
      tenantContext.runWithTenant(loja.tenantId, () =>
        orders.create(
          loja.store,
          { ...pedido(loja, emitido.token), quoteToken: comCupom },
          '203.0.113.21',
        ),
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: PUBLIC_COUPON_UNAVAILABLE, fulfillment: 'TABLE' },
    });
    expect(
      await tenantContext.runWithTenant(loja.tenantId, () =>
        prisma.publicOrderTicket.count({
          where: { tenantId: loja.tenantId, branchId: loja.branchId },
        }),
      ),
    ).toBe(0);

    // O pedido legitimo, com a primeira sessao aberta.
    await tenantContext.runWithTenant(loja.tenantId, () =>
      orders.create(loja.store, pedido(loja, emitido.token), '203.0.113.21'),
    );
    const ticket = await tenantContext.runWithTenant(loja.tenantId, () =>
      prisma.publicOrderTicket.findFirstOrThrow({
        where: { tenantId: loja.tenantId, branchId: loja.branchId },
      }),
    );
    expect(ticket.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);

    // M3: o operador ve DE QUAL mesa e o pedido, e que o QR ainda vale.
    const fila = await tenantContext.runWithTenant(loja.tenantId, () =>
      inbox.list(dono),
    );
    expect(fila).toHaveLength(1);
    expect(fila[0].table).toEqual({
      tableId: loja.tableId,
      label: 'Mesa 12',
      qrActive: true,
    });
    expect(JSON.stringify(fila)).not.toContain(emitido.tokenHash);
    expect(JSON.stringify(fila)).not.toContain(emitido.token);

    // A mesa fecha (o casal pagou e foi embora) e reabre para outra familia.
    await fecharMesa(prisma, tenantContext, loja, primeira.sessionId);
    const segunda = await abrirMesa(prisma, tenantContext, loja, dono.sub);

    await expect(
      tenantContext.runWithTenant(loja.tenantId, () =>
        inbox.accept(dono, ticket.id),
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: PUBLIC_TABLE_SESSION_CHANGED },
    });
    await tenantContext.runWithTenant(loja.tenantId, async () => {
      expect(
        await prisma.billItem.count({
          where: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            billId: segunda.billId,
          },
        }),
      ).toBe(0);
      expect(
        await prisma.order.count({
          where: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            tableSessionId: segunda.sessionId,
          },
        }),
      ).toBe(0);
      const depois = await prisma.publicOrderTicket.findFirstOrThrow({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: ticket.id,
        },
      });
      expect(depois).toMatchObject({
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        orderId: null,
        reviewedBy: null,
      });
    });

    // M3: o dono rotaciona o QR (a foto dele vazou); a fila passa a avisar
    // que o pedido foi feito com um QR que nao vale mais.
    await tenantContext.runWithTenant(loja.tenantId, () =>
      qr.issue(dono, loja.tableId),
    );
    const filaDepois = await tenantContext.runWithTenant(loja.tenantId, () =>
      inbox.list(dono),
    );
    expect(filaDepois[0].table).toEqual({
      tableId: loja.tableId,
      label: 'Mesa 12',
      qrActive: false,
    });
  });
});

/**
 * O `ExecutionContext` que o Nest monta para `POST /v1/storefront/tables/:tableId/qr`
 * — com o HANDLER e a CLASSE reais, que e de onde o interceptor le a politica.
 */
function contextoDeEmissao(
  user: JwtPayload,
  tableId: string,
  idempotencyKey: string,
): ExecutionContext {
  const request = {
    method: 'POST',
    baseUrl: '/v1/storefront/tables',
    route: { path: '/:tableId/qr' },
    params: { tableId },
    query: {},
    body: {},
    user,
    header: (name: string) =>
      name.toLowerCase() === 'idempotency-key' ? idempotencyKey : undefined,
  };
  return {
    getType: () => 'http',
    // eslint-disable-next-line @typescript-eslint/unbound-method
    getHandler: () => TableQrAdminController.prototype.issue,
    getClass: () => TableQrAdminController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

/** O que `TableSessionsService.close` deixa: sessao CLOSED, mesa livre. */
async function fecharMesa(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  loja: { tenantId: string; branchId: string; tableId: string },
  sessionId: string,
) {
  await tenantContext.runWithTenant(loja.tenantId, async () => {
    await prisma.tableSession.updateMany({
      where: {
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        id: sessionId,
      },
      data: { status: TableSessionStatus.CLOSED, closedAt: new Date() },
    });
    await prisma.restaurantTable.updateMany({
      where: {
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        id: loja.tableId,
      },
      data: { status: TableStatus.AVAILABLE, currentSessionId: null },
    });
  });
}

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/** Dois burgers e uma pizza meia a meia (Calabresa + Portuguesa: cobra so a Portuguesa). */
const TOTAL_DO_PEDIDO_CENTS = 2 * 2_290 + (4_990 + 1_500);

/**
 * A conta da mesa ja nasce com a taxa de servico da filial (default de 10%):
 * enquanto ela esta OPEN, a taxa acompanha o subtotal, igual ao que o garcom
 * e o caixa veem antes de pedir a conta.
 */
const CONTA_DA_MESA_CENTS =
  TOTAL_DO_PEDIDO_CENTS + Math.round(TOTAL_DO_PEDIDO_CENTS * 0.1);

function pedido(
  loja: {
    productId: string;
    pizzaId: string;
    calabresaId: string;
    portuguesaId: string;
  },
  tableToken: string,
): CreatePublicOrderDto {
  return {
    clientRequestId: randomUUID(),
    customerName: 'Cliente Mesa',
    customerPhone: '11988887777',
    items: [
      { productId: loja.productId, quantity: 2, note: 'sem cebola' },
      {
        productId: loja.pizzaId,
        quantity: 1,
        modifiers: [
          { modifierId: loja.calabresaId, quantity: 1 },
          { modifierId: loja.portuguesaId, quantity: 1 },
        ],
      },
    ],
    fulfillment: 'TABLE',
    tableToken,
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
  };
}

function manager(a: { tenantId: string; branchId: string }): JwtPayload {
  return {
    sub: randomUUID(),
    tenantId: a.tenantId,
    branchId: a.branchId,
    email: 'dono@loja.tld',
  };
}

/**
 * Uma loja publicada com UMA mesa ("12"), dois produtos com praca (um burger
 * simples e uma pizza meia a meia, ver abaixo) e o turno aberto — o minimo
 * para o pedido de mesa atravessar do QR ate a comanda.
 * Autoaceite LIGADO de proposito: o teste prova que a mesa fica de fora dele.
 */
async function seedStore(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  prefix: string,
) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const productId = randomUUID();
  const pizzaId = randomUUID();
  const saboresId = randomUUID();
  const calabresaId = randomUUID();
  const portuguesaId = randomUUID();
  const categoryId = randomUUID();
  const kitchenStationId = randomUUID();
  const tableId = randomUUID();
  const slug = `${prefix}-${randomUUID().slice(0, 8)}`;

  await tenantContext.runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Criar tenant global da fixture no banco descartavel',
    },
    () =>
      prisma.tenant.create({
        data: { id: tenantId, name: 'Restaurante', slug: `t-${randomUUID()}` },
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
        tenantId,
        branchId,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsTable: true,
        publicOrderAutoAccept: true,
      },
    });
    await prisma.branchStorefrontSlug.create({
      data: { slug, tenantId, branchId, createdBy: 'seed' },
    });
    await prisma.category.create({
      data: { id: categoryId, tenantId, branchId, name: 'Principais' },
    });
    await prisma.kitchenStation.create({
      data: { id: kitchenStationId, tenantId, branchId, name: 'Cozinha' },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        branchId,
        categoryId,
        kitchenStationId,
        name: 'Burger da Mesa',
        priceCents: 2_290,
      },
    });
    /*
     * A PIZZA MEIA A MEIA (D6, `pricingMode: MAX_OF_SELECTED`): dois sabores
     * custam SO o mais caro. Esta no seed porque o aceite da mesa precifica
     * o pedido interno de novo, com o `OrdersService`, e o total dele tem de
     * bater com o que o cliente confirmou — uma segunda regra de preco (a do
     * PDV, que soma os dois sabores) recusaria o aceite para sempre. Foi o
     * defeito que o verificador da onda 1c encontrou e corrigiu.
     */
    await prisma.product.create({
      data: {
        id: pizzaId,
        tenantId,
        branchId,
        categoryId,
        kitchenStationId,
        name: 'Pizza Meia a Meia',
        priceCents: 4_990,
      },
    });
    await prisma.modifierGroup.create({
      data: {
        id: saboresId,
        tenantId,
        branchId,
        name: 'Sabores',
        minSelected: 1,
        maxSelected: 2,
        isRequired: true,
        pricingMode: 'MAX_OF_SELECTED',
      },
    });
    await prisma.modifier.createMany({
      data: [
        {
          id: calabresaId,
          tenantId,
          branchId,
          modifierGroupId: saboresId,
          name: 'Calabresa',
          priceCents: 1_000,
          sortOrder: 0,
        },
        {
          id: portuguesaId,
          tenantId,
          branchId,
          modifierGroupId: saboresId,
          name: 'Portuguesa',
          priceCents: 1_500,
          sortOrder: 1,
        },
      ],
    });
    await prisma.productModifierGroup.create({
      data: {
        tenantId,
        branchId,
        productId: pizzaId,
        modifierGroupId: saboresId,
      },
    });
    await prisma.shift.create({
      data: {
        tenantId,
        branchId,
        status: 'OPEN',
        openedAt: new Date(),
        openedBy: randomUUID(),
      },
    });
    await prisma.restaurantTable.create({
      data: { id: tableId, tenantId, branchId, code: '12', capacity: 4 },
    });

    const store: ResolvedStore = {
      tenantId,
      branchId,
      slug,
      name: 'Centro',
      logoUrl: null,
      coverUrl: null,
      description: null,
      addressLabel: null,
      contactPhone: null,
      timezone: 'America/Sao_Paulo',
      currency: 'BRL',
    };
    return {
      tenantId,
      branchId,
      productId,
      pizzaId,
      calabresaId,
      portuguesaId,
      kitchenStationId,
      tableId,
      slug,
      store,
    };
  });
}

/** O que `TableSessionsService.open` grava: sessao OPEN, conta OPEN, mesa ocupada. */
async function abrirMesa(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  loja: { tenantId: string; branchId: string; tableId: string },
  openedBy: string,
) {
  return tenantContext.runWithTenant(loja.tenantId, async () => {
    const session = await prisma.tableSession.create({
      data: {
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        tableId: loja.tableId,
        openedBy,
        waiterId: openedBy,
        status: TableSessionStatus.OPEN,
      },
    });
    const bill = await prisma.bill.create({
      data: {
        tenantId: loja.tenantId,
        branchId: loja.branchId,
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
      where: {
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        id: loja.tableId,
      },
      data: { status: TableStatus.OCCUPIED, currentSessionId: session.id },
    });
    return { sessionId: session.id, billId: bill.id };
  });
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      const values: Record<string, unknown> = {
        DATABASE_URL: databaseUrl,
        DATABASE_POOL_SIZE: 3,
        NODE_ENV: 'test',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_TABLE: 'true',
        PUBLIC_PIX_ONLINE: 'false',
        PUBLIC_STORE_TOKEN_SECRET: 'ab'.repeat(32),
      };
      return key in values ? values[key] : fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
