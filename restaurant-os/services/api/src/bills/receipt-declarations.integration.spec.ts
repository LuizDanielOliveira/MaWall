import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PaymentMethod } from '@prisma/client';
import request from 'supertest';
import { AuditActorContextService } from '../audit/audit-actor-context.service';
import { BillsController } from '../bills/bills.controller';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { KitchenService } from '../kitchen/kitchen.service';
import { AuditLogService } from '../audit/audit.service';
import { BillReceiptDeclarationsService } from './receipt-declarations.service';
import { TableSessionsController } from '../table-sessions/table-sessions.controller';
import { TableSessionsService } from '../table-sessions/table-sessions.service';
import {
  TenantIntegrationHarness,
  defineTenantIntegrationTest,
} from '../testing/tenant-integration-harness';
import { UserAuthorizationService } from '../users/user-authorization.service';
import { UsersService } from '../users/users.service';
import { AuthService } from '../auth/auth.service';
import { type JwtPayload } from '../auth/auth.types';
import { WAITER_FINANCIAL_PERMISSIONS } from '../auth/waiter-financial-boundary';

jest.setTimeout(30_000);
const TOTAL = 4_000;
const SECRET = 'local-waiter-boundary-fixture-only';
const harness = new TenantIntegrationHarness();

/** JWT, guards, identidade, kernel de pagamento e Postgres reais. Sem gateway. */
describe('HTTP: garçom declara recebimento e caixa confere', () => {
  let prisma: PrismaService;
  let app: INestApplication;
  let users: UsersService;
  let authorization: UserAuthorizationService;
  let tenantId: string;
  let directController: BillsController;
  let allowPartialPayments = true;
  const jwt = new JwtService();
  const ti = defineTenantIntegrationTest(() => ({
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  }));

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    const values: Record<string, unknown> = {
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_SIZE: 2,
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: SECRET,
    };
    const config = {
      get: (key: string, fallback?: unknown) => values[key] ?? fallback,
      getOrThrow: (key: string) => {
        if (values[key] === undefined)
          throw new Error(`Missing configuration ${key}`);
        return values[key];
      },
    } as unknown as ConfigService;
    prisma = harness.createPrisma(config);
    await prisma.onModuleInit();
    const audit = new AuditLogService(prisma);
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
      disconnectUser: jest.fn(),
    };
    authorization = new UserAuthorizationService(prisma, config);
    users = new UsersService(
      prisma,
      audit,
      realtime as never,
      authorization,
      {} as never,
      harness.tenantContext,
    );
    const settings = {
      timezone: 'America/Sao_Paulo',
      currency: 'BRL',
      locale: 'pt-BR',
      blockBillRequestWithPendingProduction: false,
      allowCourtesy: true,
      requireCourtesyReason: true,
      requireOpenCashRegisterForPayments: false,
      get allowPartialPayments() {
        return allowPartialPayments;
      },
      allowOverpayment: false,
      allowDiscounts: true,
      requireDiscountReason: false,
      defaultDiscountLimitPercent: 100,
      serviceFeePercent: 0,
    };
    const idempotency = new IdempotencyService(prisma);
    const bills = new BillsService(
      prisma,
      audit,
      realtime as never,
      {
        ensureBranchSettings: () => Promise.resolve(settings),
        getBranchSettings: () => Promise.resolve(settings),
        getRegionalization: () =>
          Promise.resolve({ ...settings, timeZone: settings.timezone }),
      } as never,
      { consumeOrderItemsAtTiming: jest.fn() } as never,
      { holdWithin: jest.fn() } as never,
      NOOP_DOMAIN_EVENTS,
      idempotency,
    );
    const receiptService = new BillReceiptDeclarationsService(
      prisma,
      bills,
      audit,
      realtime as never,
      { ensureBranchSettings: () => Promise.resolve(settings) } as never,
    );
    directController = new BillsController(
      bills,
      idempotency,
      undefined,
      receiptService,
    );
    const module = await Test.createTestingModule({
      controllers: [BillsController, TableSessionsController],
      providers: [
        { provide: KitchenService, useValue: {} },
        {
          provide: TableSessionsService,
          useValue: new TableSessionsService(
            prisma,
            audit,
            realtime as never,
            NOOP_DOMAIN_EVENTS,
            bills,
          ),
        },
        { provide: BillsService, useValue: bills },
        {
          provide: BillReceiptDeclarationsService,
          useValue: new BillReceiptDeclarationsService(
            prisma,
            bills,
            audit,
            realtime as never,
            { ensureBranchSettings: () => Promise.resolve(settings) } as never,
          ),
        },
        { provide: IdempotencyService, useValue: idempotency },
        { provide: UsersService, useValue: users },
        { provide: ConfigService, useValue: config },
        { provide: JwtService, useValue: jwt },
        { provide: TenantContextService, useValue: harness.tenantContext },
        { provide: AuthService, useValue: {} },
        { provide: AuditActorContextService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use((_req: unknown, _res: unknown, next: () => void) =>
      harness.tenantContext.open(next),
    );
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  beforeEach(async () => {
    allowPartialPayments = true;
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Fronteira garçom/caixa',
        slug: `waiter-boundary-${tenantId}`,
      },
    });
  });
  afterEach(async () => {
    await harness.runInTenant(tenantId, async () => {
      await prisma.billReceiptDeclaration.deleteMany({ where: { tenantId } });
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.billItem.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.onModuleDestroy();
  });

  async function seed() {
    const branch = await prisma.branch.create({
      data: { tenantId, name: 'Principal', slug: `branch-${randomUUID()}` },
    });
    const table = await prisma.restaurantTable.create({
      data: {
        tenantId,
        branchId: branch.id,
        code: 'M1',
        capacity: 4,
        status: 'OCCUPIED',
      },
    });
    const session = await prisma.tableSession.create({
      data: {
        tenantId,
        branchId: branch.id,
        tableId: table.id,
        openedBy: 'fixture',
      },
    });
    await prisma.restaurantTable.update({
      where: { id: table.id },
      data: { currentSessionId: session.id },
    });
    const bill = await prisma.bill.create({
      data: {
        tenantId,
        branchId: branch.id,
        tableSessionId: session.id,
        status: 'OPEN',
        subtotalCents: TOTAL,
        totalCents: TOTAL,
      },
    });
    await prisma.billItem.create({
      data: {
        tenantId,
        branchId: branch.id,
        billId: bill.id,
        nameSnapshot: 'Pedido da mesa',
        quantity: 1,
        unitPriceCents: TOTAL,
        totalCents: TOTAL,
      },
    });
    const permissions = new Map<string, string>();
    for (const key of [
      'system.access',
      'bill.view',
      'bill.request_payment',
      'table.session.close',
      'user.manage',
      'role.manage',
      ...WAITER_FINANCIAL_PERMISSIONS,
    ]) {
      const permission = await prisma.permission.upsert({
        where: { key },
        create: { key, name: key, module: key.split('.')[0] },
        update: {},
      });
      permissions.set(key, permission.id);
    }
    async function role(key: string, keys: readonly string[]) {
      return prisma.role.create({
        data: {
          tenantId,
          key,
          name: key,
          isSystem: key !== 'extra',
          permissions: {
            create: keys.map((permission) => ({
              permissionId: permissions.get(permission)!,
            })),
          },
        },
      });
    }
    const waiter = await role('waiter', [
      'system.access',
      'bill.view',
      'bill.request_payment',
      'table.session.close',
      ...WAITER_FINANCIAL_PERMISSIONS,
    ]);
    const cashier = await role('cashier', [
      'system.access',
      'bill.view',
      'bill.payment.register',
      'bill.close',
    ]);
    const extra = await role('extra', [
      'user.manage',
      'role.manage',
      ...WAITER_FINANCIAL_PERMISSIONS,
    ]);
    async function actor(roleIds: string[]) {
      const user = await prisma.user.create({
        data: {
          tenantId,
          branchId: branch.id,
          name: 'Operador',
          email: `operator-${randomUUID()}@mawall.invalid`,
          passwordHash: 'fixture-no-password-login',
        },
      });
      await prisma.userRole.createMany({
        data: roleIds.map((roleId) => ({ tenantId, userId: user.id, roleId })),
      });
      const payload: JwtPayload = {
        sub: user.id,
        tenantId,
        branchId: branch.id,
        email: user.email,
        authVersion: user.authVersion,
      };
      return {
        user,
        payload,
        token: await jwt.signAsync(payload, {
          secret: SECRET,
          expiresIn: '5m',
        }),
      };
    }
    return {
      branch,
      table,
      session,
      bill,
      waiter,
      cashier,
      extra,
      actor,
      permissions,
      role,
    };
  }

  type ReceiptBill = {
    status: string;
    paidCents: number;
    totalCents: number;
    receiptDeclarations: Array<{
      id: string;
      version: number;
      status: string;
      declaredBy: string;
      declaredByName: string;
      reviewedBy: string | null;
      paymentId: string | null;
      basisFingerprint?: string;
    }>;
  };

  async function ready() {
    const f = await seed();
    const waiter = await f.actor([f.waiter.id]);
    const cashier = await f.actor([f.cashier.id]);
    await request(app.getHttpServer() as Server)
      .patch(`/bills/${f.bill.id}/request-payment`)
      .set('Authorization', `Bearer ${waiter.token}`)
      .send({})
      .expect(200);
    const declare = (
      body: Record<string, unknown> = {},
      token = waiter.token,
      key = randomUUID(),
    ) =>
      request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/receipt-declarations`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({
          intentId: randomUUID(),
          expectedRemainingCents: TOTAL,
          method: PaymentMethod.CASH,
          amountCents: TOTAL,
          ...body,
        });
    return { ...f, waiterActor: waiter, cashierActor: cashier, declare };
  }

  ti(
    'declara sem dinheiro e sem quitação; só caixa confirma pelo kernel e conclui',
    async () => {
      const f = await ready();
      const key = randomUUID();
      const intentId = randomUUID();
      const declared = await f
        .declare({ intentId, proofReference: 'Referência 123' }, undefined, key)
        .expect(201);
      const bill = declared.body as ReceiptBill;
      expect(bill.status).toBe('PAYMENT_REQUESTED');
      expect(bill.paidCents).toBe(0);
      expect(bill.receiptDeclarations).toHaveLength(1);
      const receipt = bill.receiptDeclarations[0];
      expect(receipt).toMatchObject({
        status: 'PENDING_REVIEW',
        declaredBy: f.waiterActor.user.id,
        declaredByName: 'Operador',
        paymentId: null,
      });
      expect(receipt).not.toHaveProperty('basisFingerprint');
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
      expect(await prisma.cashMovement.count({ where: { tenantId } })).toBe(0);
      const journal = await prisma.idempotencyKey.findFirstOrThrow({
        where: { tenantId, key },
      });
      expect(journal.scope).toBe(`branch:${f.branch.id}:bill.receipt.declare`);
      expect(JSON.stringify(journal.response)).not.toContain('Referência 123');
      await f
        .declare({ intentId, proofReference: 'Referência 123' }, undefined, key)
        .expect(201);
      await f
        .declare({ intentId, proofReference: 'Referência 123' })
        .expect(201);
      expect(
        await prisma.billReceiptDeclaration.count({ where: { tenantId } }),
      ).toBe(1);
      const payment = {
        method: PaymentMethod.CASH,
        amountCents: TOTAL,
        receiptDeclarationId: receipt.id,
        expectedDeclarationVersion: receipt.version,
        expectedRemainingCents: TOTAL,
      };
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${f.waiterActor.token}`)
        .set('Idempotency-Key', randomUUID())
        .send(payment)
        .expect(403);
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/receipt-declarations/${receipt.id}/reject`)
        .set('Authorization', `Bearer ${f.waiterActor.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ expectedVersion: 1, reason: 'Não confere' })
        .expect(403);
      const confirmKey = randomUUID();
      const paid = await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .set('Idempotency-Key', confirmKey)
        .send(payment)
        .expect(201);
      expect((paid.body as ReceiptBill).paidCents).toBe(TOTAL);
      expect((paid.body as ReceiptBill).receiptDeclarations[0]).toMatchObject({
        status: 'CONFIRMED',
        version: 2,
        reviewedBy: f.cashierActor.user.id,
      });
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .set('Idempotency-Key', confirmKey)
        .send(payment)
        .expect(201);
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(1);
      await request(app.getHttpServer() as Server)
        .patch(`/bills/${f.bill.id}/close`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .send({})
        .expect(200);
      expect(
        await prisma.auditLog.count({
          where: { tenantId, action: 'bill.receipt_declared' },
        }),
      ).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: { tenantId, action: 'bill.receipt_confirmed' },
        }),
      ).toBe(1);
    },
  );

  ti(
    'rejeição mantém histórico e libera saldo sem criar pagamento',
    async () => {
      const f = await ready();
      const declared = await f.declare().expect(201);
      const receipt = (declared.body as ReceiptBill).receiptDeclarations[0];
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ method: 'CASH', amountCents: TOTAL })
        .expect(409);
      const rejectKey = randomUUID();
      const rejected = await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/receipt-declarations/${receipt.id}/reject`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .set('Idempotency-Key', rejectKey)
        .send({ expectedVersion: 1, reason: 'Comprovante não corresponde' })
        .expect(201);
      expect(
        (rejected.body as ReceiptBill).receiptDeclarations[0],
      ).toMatchObject({ status: 'REJECTED', version: 2, paymentId: null });
      expect((rejected.body as ReceiptBill).paidCents).toBe(0);
      const journal = await prisma.idempotencyKey.findFirstOrThrow({
        where: { tenantId, key: rejectKey },
      });
      expect(journal.scope).toBe(`branch:${f.branch.id}:bill.receipt.reject`);
      await f.declare().expect(201);
      expect(
        await prisma.billReceiptDeclaration.count({ where: { tenantId } }),
      ).toBe(2);
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );

  ti(
    'HTTP valida métodos, valor, cerca obrigatória e rejeita identidade fornecida pelo cliente',
    async () => {
      const f = await ready();
      for (const body of [
        { method: 'COURTESY' },
        { method: 'PENDING' },
        { method: 'PIX_ONLINE' },
        { amountCents: 0 },
        { amountCents: 1.5 },
        { expectedRemainingCents: null },
        { expectedRemainingCents: undefined },
        { declaredBy: f.cashierActor.user.id },
        { proofReference: 'x'.repeat(241) },
      ]) {
        await f.declare(body).expect(400);
      }
      await f.declare({ expectedRemainingCents: TOTAL - 1 }).expect(409);
      await f.declare({ amountCents: TOTAL + 1 }).expect(400);
      const receipt = ((await f.declare().expect(201)).body as ReceiptBill)
        .receiptDeclarations[0];
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          method: 'CASH',
          amountCents: TOTAL,
          receiptDeclarationId: receipt.id,
        })
        .expect(400);
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/receipt-declarations/${receipt.id}/reject`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ expectedVersion: 1, reason: '   ' })
        .expect(400);
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );

  ti(
    'sem bill.view não revela conta por declaração, rejeição ou confirmação',
    async () => {
      const f = await ready();
      const blindWaiter = await f.role('blind-waiter', [
        'system.access',
        'bill.request_payment',
      ]);
      const blindCashier = await f.role('blind-cashier', [
        'system.access',
        'bill.payment.register',
      ]);
      const w = await f.actor([blindWaiter.id]);
      const c = await f.actor([blindCashier.id]);
      await f.declare({}, w.token).expect(403);
      const receipt = ((await f.declare().expect(201)).body as ReceiptBill)
        .receiptDeclarations[0];
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${c.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          method: 'CASH',
          amountCents: TOTAL,
          receiptDeclarationId: receipt.id,
          expectedDeclarationVersion: 1,
          expectedRemainingCents: TOTAL,
        })
        .expect(403);
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/receipt-declarations/${receipt.id}/reject`)
        .set('Authorization', `Bearer ${c.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ expectedVersion: 1, reason: 'Não confere' })
        .expect(403);
    },
  );

  ti(
    'política de parcial aceita parte integral e recusa fração da parte',
    async () => {
      const f = await ready();
      allowPartialPayments = false;
      const split = await prisma.billSplit.create({
        data: {
          tenantId,
          branchId: f.branch.id,
          billId: f.bill.id,
          name: 'Parte A',
          totalCents: TOTAL / 2,
        },
      });
      await prisma.billSplit.create({
        data: {
          tenantId,
          branchId: f.branch.id,
          billId: f.bill.id,
          name: 'Parte B',
          totalCents: TOTAL / 2,
        },
      });
      await f
        .declare({ billSplitId: split.id, amountCents: TOTAL / 4 })
        .expect(400);
      const result = await f
        .declare({ billSplitId: split.id, amountCents: TOTAL / 2 })
        .expect(201);
      const receipt = (result.body as ReceiptBill).receiptDeclarations[0];
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          method: 'CASH',
          amountCents: TOTAL / 2,
          billSplitId: split.id,
          receiptDeclarationId: receipt.id,
          expectedDeclarationVersion: 1,
          expectedRemainingCents: TOTAL,
        })
        .expect(201);
    },
  );
  ti(
    'controller real mantém a costura transacional de declarar e rejeitar',
    async () => {
      const f = await ready();
      const result = await directController.declareReceipt(
        f.waiterActor.payload,
        f.bill.id,
        {
          intentId: randomUUID(),
          expectedRemainingCents: TOTAL,
          method: PaymentMethod.CASH,
          amountCents: TOTAL,
        },
        randomUUID(),
      );
      const receipt = result.receiptDeclarations[0];
      const rejected = await directController.rejectReceipt(
        f.cashierActor.payload,
        f.bill.id,
        receipt.id,
        { expectedVersion: 1, reason: 'Conferência divergente' },
        randomUUID(),
      );
      expect(rejected.receiptDeclarations[0].status).toBe('REJECTED');
      expect(rejected.paidCents).toBe(0);
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );

  ti(
    'não aceita declaração de garçom em conta de delivery ou sessão encerrada',
    async () => {
      const f = await ready();
      const order = await prisma.order.create({
        data: {
          tenantId,
          branchId: f.branch.id,
          channel: 'DELIVERY',
          createdBy: f.waiterActor.user.id,
        },
      });
      await prisma.bill.update({
        where: { id: f.bill.id },
        data: { tableSessionId: null, orderId: order.id, channel: 'DELIVERY' },
      });
      await f.declare().expect(400);
      expect(
        await prisma.billReceiptDeclaration.count({ where: { tenantId } }),
      ).toBe(0);
      await prisma.bill.update({
        where: { id: f.bill.id },
        data: {
          tableSessionId: f.session.id,
          orderId: null,
          channel: 'DINE_IN',
        },
      });
      await prisma.tableSession.update({
        where: { id: f.session.id },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
      await f.declare().expect(400);
      expect(
        await prisma.billReceiptDeclaration.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );

  ti(
    'declarações ficam na filial da conta e não podem ser transferidas por IDs na rota',
    async () => {
      const f = await ready();
      const otherBranch = await prisma.branch.create({
        data: { tenantId, name: 'Outra filial', slug: randomUUID() },
      });
      const otherOrder = await prisma.order.create({
        data: {
          tenantId,
          branchId: otherBranch.id,
          channel: 'DELIVERY',
          createdBy: f.waiterActor.user.id,
        },
      });
      const otherBill = await prisma.bill.create({
        data: {
          orderId: otherOrder.id,
          channel: 'DELIVERY',
          tenantId,
          branchId: otherBranch.id,
          status: 'PAYMENT_REQUESTED',
          totalCents: TOTAL,
        },
      });
      const receipt = ((await f.declare().expect(201)).body as ReceiptBill)
        .receiptDeclarations[0];
      await request(app.getHttpServer() as Server)
        .post(`/bills/${otherBill.id}/receipt-declarations`)
        .set('Authorization', `Bearer ${f.waiterActor.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          intentId: randomUUID(),
          expectedRemainingCents: TOTAL,
          method: 'CASH',
          amountCents: TOTAL,
        })
        .expect(400);
      await request(app.getHttpServer() as Server)
        .post(
          `/bills/${otherBill.id}/receipt-declarations/${receipt.id}/reject`,
        )
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ expectedVersion: 1, reason: 'Outra filial' })
        .expect(404);
      expect(
        await prisma.billReceiptDeclaration.count({ where: { tenantId } }),
      ).toBe(1);
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );

  ti(
    'caixa não conclui uma conta zerada enquanto há recebimento pendente de conferência',
    async () => {
      const f = await ready();
      await f.declare().expect(201);
      await prisma.billItem.updateMany({
        where: { tenantId, billId: f.bill.id },
        data: { unitPriceCents: 0, totalCents: 0 },
      });
      const blocked = await request(app.getHttpServer() as Server)
        .patch(`/bills/${f.bill.id}/close`)
        .set('Authorization', `Bearer ${f.cashierActor.token}`)
        .send({})
        .expect(409);
      expect((blocked.body as { code: string }).code).toBe(
        'RECEIPT_DECLARATION_PENDING',
      );
      expect(
        (
          await prisma.bill.findFirstOrThrow({
            where: { tenantId, id: f.bill.id },
          })
        ).closedAt,
      ).toBeNull();
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );
});
