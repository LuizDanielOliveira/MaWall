import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { BillStatus, PaymentMethod } from '@prisma/client';
import { Client } from 'pg';
import request from 'supertest';
import { AuditActorContextService } from '../audit/audit-actor-context.service';
import { BillsController } from '../bills/bills.controller';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { KitchenService } from '../kitchen/kitchen.service';
import { TableSessionsController } from '../table-sessions/table-sessions.controller';
import { TableSessionsService } from '../table-sessions/table-sessions.service';
import {
  TenantIntegrationHarness,
  defineTenantIntegrationTest,
} from '../testing/tenant-integration-harness';
import { UserAuthorizationService } from '../users/user-authorization.service';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { type JwtPayload } from './auth.types';
import { WAITER_FINANCIAL_PERMISSIONS } from './waiter-financial-boundary';

jest.setTimeout(30_000);
const TOTAL = 4_000;
const SECRET = 'local-waiter-boundary-fixture-only';
const harness = new TenantIntegrationHarness();

/** JWT, guards, identidade, kernel de pagamento e Postgres reais. Sem gateway. */
describe('garçom — fronteira HTTP de recebimento pelo caixa', () => {
  let prisma: PrismaService;
  let app: INestApplication;
  let users: UsersService;
  let authorization: UserAuthorizationService;
  let tenantId: string;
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
    const audit = { create: jest.fn(), createWithin: jest.fn() };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
      disconnectUser: jest.fn(),
    };
    authorization = new UserAuthorizationService(prisma, config);
    users = new UsersService(
      prisma,
      audit as never,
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
      allowPartialPayments: true,
      allowOverpayment: false,
      allowDiscounts: true,
      requireDiscountReason: false,
      defaultDiscountLimitPercent: 100,
      serviceFeePercent: 0,
    };
    const idempotency = new IdempotencyService(prisma);
    const bills = new BillsService(
      prisma,
      audit as never,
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
    const module = await Test.createTestingModule({
      controllers: [BillsController, TableSessionsController],
      providers: [
        { provide: KitchenService, useValue: {} },
        {
          provide: TableSessionsService,
          useValue: new TableSessionsService(
            prisma,
            audit as never,
            realtime as never,
            NOOP_DOMAIN_EVENTS,
            bills,
          ),
        },
        { provide: BillsService, useValue: bills },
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
    await app.init();
  });

  beforeEach(async () => {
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
    };
  }

  ti(
    'garçom solicita fechamento, sem pagar, encerrar nem liberar a mesa; caixa recebe e conclui',
    async () => {
      const f = await seed();
      const waiter = await f.actor([f.waiter.id]);
      const response = await request(app.getHttpServer() as Server)
        .patch(`/bills/${f.bill.id}/request-payment`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .send({ note: 'Encaminhada ao caixa' })
        .expect(200);
      expect((response.body as { status: string }).status).toBe(
        BillStatus.PAYMENT_REQUESTED,
      );
      expect((response.body as { paidCents: number }).paidCents).toBe(0);
      await request(app.getHttpServer() as Server)
        .patch(`/table-sessions/${f.session.id}/close`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .send({ force: true })
        .expect(400);
      const event = await prisma.tableSessionEvent.findFirstOrThrow({
        where: {
          tenantId,
          tableSessionId: f.session.id,
          type: 'bill.payment_requested',
        },
      });
      expect(event.createdBy).toBe(waiter.user.id);
      expect(
        (
          await prisma.restaurantTable.findUniqueOrThrow({
            where: { id: f.table.id },
          })
        ).status,
      ).toBe('WAITING_PAYMENT');
      expect(
        (
          await prisma.tableSession.findUniqueOrThrow({
            where: { id: f.session.id },
          })
        ).status,
      ).toBe('OPEN');
      expect(
        await prisma.externalPaymentRecord.count({
          where: { tenantId, billId: f.bill.id },
        }),
      ).toBe(0);

      const cashier = await f.actor([f.cashier.id]);
      const paid = await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${cashier.token}`)
        .set('idempotency-key', randomUUID())
        .send({ method: PaymentMethod.CASH, amountCents: TOTAL })
        .expect(201);
      expect((paid.body as { status: string }).status).toBe(BillStatus.PAID);
      await request(app.getHttpServer() as Server)
        .patch(`/table-sessions/${f.session.id}/close`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .send({ force: true })
        .expect(400);
      const closed = await request(app.getHttpServer() as Server)
        .patch(`/bills/${f.bill.id}/close`)
        .set('Authorization', `Bearer ${cashier.token}`)
        .send({})
        .expect(200);
      expect((closed.body as { status: string }).status).toBe(
        BillStatus.CLOSED,
      );
      expect(
        await prisma.externalPaymentRecord.count({
          where: { tenantId, billId: f.bill.id },
        }),
      ).toBe(1);
    },
  );

  ti(
    'chamada direta recusa todas as formas de pagamento e fechamento mesmo com cargo adicional',
    async () => {
      const f = await seed();
      const waiter = await f.actor([f.waiter.id, f.extra.id]);
      for (const method of Object.values(PaymentMethod)) {
        await request(app.getHttpServer() as Server)
          .post(`/bills/${f.bill.id}/payments`)
          .set('Authorization', `Bearer ${waiter.token}`)
          .set('idempotency-key', randomUUID())
          .send({ method, amountCents: TOTAL, note: 'tentativa direta' })
          .expect(403);
      }
      for (const path of ['close', 'discount']) {
        await request(app.getHttpServer() as Server)
          .patch(`/bills/${f.bill.id}/${path}`)
          .set('Authorization', `Bearer ${waiter.token}`)
          .send({ discountCents: TOTAL })
          .expect(403);
      }
      await request(app.getHttpServer() as Server)
        .put(`/bills/${f.bill.id}/splits`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .send({})
        .expect(403);
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
      expect(await prisma.idempotencyKey.count({ where: { tenantId } })).toBe(
        0,
      );
      expect(
        (await prisma.bill.findUniqueOrThrow({ where: { id: f.bill.id } }))
          .status,
      ).toBe(BillStatus.OPEN);
      const identity = await users.findAuthUserById(waiter.user.id);
      expect(identity?.permissions).toContain('bill.request_payment');
      expect(
        identity?.permissions.filter((key) =>
          (WAITER_FINANCIAL_PERMISSIONS as readonly string[]).includes(key),
        ),
      ).toEqual([]);
      await expect(
        authorization.assertCanGrantPermissionKeys(waiter.payload, [
          'bill.payment.register',
        ]),
      ).rejects.toThrow(
        'Não é permitido administrar privilégios superiores aos próprios.',
      );
    },
  );

  ti(
    'duplo cargo Caixa permite recebimento e revogação vale no próximo HTTP sem trocar JWT',
    async () => {
      const f = await seed();
      const dual = await f.actor([f.waiter.id, f.cashier.id]);
      const identity = await users.findAuthUserById(dual.user.id);
      expect(identity?.permissions).toContain('bill.payment.register');
      // Cargo Caixa não herda a cortesia que sobrou por drift no Garçom.
      expect(identity?.permissions).not.toContain('bill.courtesy.apply');
      await request(app.getHttpServer() as Server)
        .patch(`/bills/${f.bill.id}/request-payment`)
        .set('Authorization', `Bearer ${dual.token}`)
        .send({})
        .expect(200);
      const receipt = await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${dual.token}`)
        .set('idempotency-key', randomUUID())
        .send({ method: PaymentMethod.CASH, amountCents: 100 })
        .expect(201);
      expect((receipt.body as { paidCents: number }).paidCents).toBe(100);
      await prisma.userRole.deleteMany({
        where: { tenantId, userId: dual.user.id, roleId: f.cashier.id },
      });
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${dual.token}`)
        .set('idempotency-key', randomUUID())
        .send({ method: PaymentMethod.CASH, amountCents: TOTAL })
        .expect(403);
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(1);
    },
  );

  ti('identidade não aceita tenant/filial forjados no token', async () => {
    const f = await seed();
    const waiter = await f.actor([f.waiter.id]);
    const forged = await jwt.signAsync(
      { ...waiter.payload, branchId: randomUUID() },
      { secret: SECRET, expiresIn: '5m' },
    );
    await request(app.getHttpServer() as Server)
      .patch(`/bills/${f.bill.id}/request-payment`)
      .set('Authorization', `Bearer ${forged}`)
      .send({})
      .expect(401);
    expect(
      (await prisma.bill.findUniqueOrThrow({ where: { id: f.bill.id } }))
        .status,
    ).toBe(BillStatus.OPEN);
  });

  async function addDeliveredItem(
    f: Awaited<ReturnType<typeof seed>>,
    cancelled = false,
  ) {
    const product = await prisma.product.create({
      data: {
        tenantId,
        branchId: f.branch.id,
        name: 'Produto gratuito',
        priceCents: 0,
      },
    });
    const order = await prisma.order.create({
      data: {
        tenantId,
        branchId: f.branch.id,
        tableSessionId: f.session.id,
        status: cancelled ? 'CANCELLED' : 'DELIVERED',
        createdBy: 'fixture',
        sentAt: new Date(),
      },
    });
    return prisma.orderItem.create({
      data: {
        tenantId,
        branchId: f.branch.id,
        orderId: order.id,
        productId: product.id,
        quantity: 1,
        unitPriceCents: 0,
        status: cancelled ? 'CANCELLED' : 'DELIVERED',
        sentAt: new Date(),
        deliveredAt: cancelled ? null : new Date(),
      },
    });
  }

  for (const kind of [
    'manual-gratis',
    'enviado-gratis',
    'desconto-integral',
  ] as const) {
    ti(
      `consumo ${kind} exige conclusão pelo caixa mesmo com total zero e force`,
      async () => {
        const f = await seed();
        const item =
          kind === 'enviado-gratis' ? await addDeliveredItem(f) : null;
        await prisma.billItem.updateMany({
          where: { tenantId, billId: f.bill.id },
          data: {
            ...(item ? { orderItemId: item.id } : {}),
            ...(kind === 'desconto-integral'
              ? {}
              : { unitPriceCents: 0, totalCents: 0 }),
          },
        });
        await prisma.bill.update({
          where: { id: f.bill.id },
          data: {
            subtotalCents: kind === 'desconto-integral' ? TOTAL : 0,
            discountCents: kind === 'desconto-integral' ? TOTAL : 0,
            totalCents: 0,
          },
        });
        const waiter = await f.actor([f.waiter.id]);
        const requested = await request(app.getHttpServer() as Server)
          .patch(`/bills/${f.bill.id}/request-payment`)
          .set('Authorization', `Bearer ${waiter.token}`)
          .send({})
          .expect(200);
        expect((requested.body as { status: string }).status).toBe(
          BillStatus.PAID,
        );
        const refused = await request(app.getHttpServer() as Server)
          .patch(`/table-sessions/${f.session.id}/close`)
          .set('Authorization', `Bearer ${waiter.token}`)
          .send({ force: true })
          .expect(409);
        expect((refused.body as { code: string }).code).toBe(
          'SESSION_BILL_REQUIRES_CASHIER',
        );
        expect(
          (
            await prisma.tableSession.findUniqueOrThrow({
              where: { id: f.session.id },
            })
          ).status,
        ).toBe('OPEN');
        expect(
          (await prisma.bill.findUniqueOrThrow({ where: { id: f.bill.id } }))
            .closedAt,
        ).toBeNull();
        expect(
          await prisma.externalPaymentRecord.count({ where: { tenantId } }),
        ).toBe(0);
        expect(await prisma.cashMovement.count({ where: { tenantId } })).toBe(
          0,
        );
        expect((requested.body as { paidCents: number }).paidCents).toBe(0);
        const cashier = await f.actor([f.cashier.id]);
        await request(app.getHttpServer() as Server)
          .patch(`/bills/${f.bill.id}/close`)
          .set('Authorization', `Bearer ${cashier.token}`)
          .send({})
          .expect(200);
        await request(app.getHttpServer() as Server)
          .patch(`/table-sessions/${f.session.id}/close`)
          .set('Authorization', `Bearer ${waiter.token}`)
          .send({})
          .expect(200);
        expect(
          (
            await prisma.tableSession.findUniqueOrThrow({
              where: { id: f.session.id },
            })
          ).status,
        ).toBe('CLOSED');
      },
    );
  }

  ti('sessão realmente vazia continua liberável pelo garçom', async () => {
    const f = await seed();
    await prisma.billItem.deleteMany({
      where: { tenantId, billId: f.bill.id },
    });
    await prisma.bill.update({
      where: { id: f.bill.id },
      data: { subtotalCents: 0, totalCents: 0 },
    });
    const waiter = await f.actor([f.waiter.id]);
    await request(app.getHttpServer() as Server)
      .patch(`/table-sessions/${f.session.id}/close`)
      .set('Authorization', `Bearer ${waiter.token}`)
      .send({})
      .expect(200);
    expect(
      (
        await prisma.tableSession.findUniqueOrThrow({
          where: { id: f.session.id },
        })
      ).status,
    ).toBe('CLOSED');
    expect(
      await prisma.externalPaymentRecord.count({ where: { tenantId } }),
    ).toBe(0);
  });

  ti(
    'item cancelado não vira consumo ativo para impedir liberar a sessão',
    async () => {
      const f = await seed();
      const cancelled = await addDeliveredItem(f, true);
      await prisma.billItem.updateMany({
        where: { tenantId, billId: f.bill.id },
        data: {
          orderItemId: cancelled.id,
          unitPriceCents: 0,
          totalCents: 0,
        },
      });
      await prisma.bill.update({
        where: { id: f.bill.id },
        data: { subtotalCents: 0, totalCents: 0 },
      });
      const waiter = await f.actor([f.waiter.id]);
      await request(app.getHttpServer() as Server)
        .patch(`/table-sessions/${f.session.id}/close`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .send({})
        .expect(200);
      expect(
        (
          await prisma.tableSession.findUniqueOrThrow({
            where: { id: f.session.id },
          })
        ).status,
      ).toBe('CLOSED');
    },
  );

  ti(
    'item enviado sem linha projetada na conta também impede fechamento vazio',
    async () => {
      const f = await seed();
      await prisma.billItem.deleteMany({
        where: { tenantId, billId: f.bill.id },
      });
      await prisma.bill.update({
        where: { id: f.bill.id },
        data: { subtotalCents: 0, totalCents: 0 },
      });
      await addDeliveredItem(f);
      const waiter = await f.actor([f.waiter.id]);
      await request(app.getHttpServer() as Server)
        .patch(`/table-sessions/${f.session.id}/close`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .send({ force: true })
        .expect(409);
      expect(
        (
          await prisma.tableSession.findUniqueOrThrow({
            where: { id: f.session.id },
          })
        ).status,
      ).toBe('OPEN');
    },
  );

  for (const totalCents of [0, TOTAL]) {
    ti(
      `cancelar sessão não apaga consumo manual de ${totalCents} centavos`,
      async () => {
        const f = await seed();
        await prisma.billItem.updateMany({
          where: { tenantId, billId: f.bill.id },
          data: { unitPriceCents: totalCents, totalCents },
        });
        await prisma.bill.update({
          where: { id: f.bill.id },
          data: { subtotalCents: totalCents, totalCents },
        });
        const waiter = await f.actor([f.waiter.id]);
        const response = await request(app.getHttpServer() as Server)
          .patch(`/table-sessions/${f.session.id}/cancel`)
          .set('Authorization', `Bearer ${waiter.token}`)
          .send({ reason: 'Tentativa de liberar conta com consumo' })
          .expect(409);
        expect((response.body as { code: string }).code).toBe(
          'SESSION_BILL_REQUIRES_CASHIER',
        );
        expect(
          (
            await prisma.tableSession.findUniqueOrThrow({
              where: { id: f.session.id },
            })
          ).status,
        ).toBe('OPEN');
        const bill = await prisma.bill.findUniqueOrThrow({
          where: { id: f.bill.id },
        });
        expect(bill.status).toBe(BillStatus.OPEN);
        expect(bill.closedAt).toBeNull();
      },
    );
  }

  ti(
    'cancelar sessão vazia continua descartando rascunhos explicitamente',
    async () => {
      const f = await seed();
      await prisma.billItem.deleteMany({
        where: { tenantId, billId: f.bill.id },
      });
      await prisma.bill.update({
        where: { id: f.bill.id },
        data: { subtotalCents: 0, totalCents: 0 },
      });
      const draft = await prisma.order.create({
        data: {
          tenantId,
          branchId: f.branch.id,
          tableSessionId: f.session.id,
          status: 'DRAFT',
          createdBy: 'fixture',
        },
      });
      const waiter = await f.actor([f.waiter.id]);
      await request(app.getHttpServer() as Server)
        .patch(`/table-sessions/${f.session.id}/cancel`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .send({ reason: 'Sem consumo; descartar rascunho' })
        .expect(200);
      expect(
        (
          await prisma.order.findUniqueOrThrow({
            where: { id: draft.id },
          })
        ).status,
      ).toBe('CANCELLED');
      expect(
        (
          await prisma.tableSession.findUniqueOrThrow({
            where: { id: f.session.id },
          })
        ).status,
      ).toBe('CANCELLED');
    },
  );

  ti(
    'cargo Caixa vazio não reativa dinheiro herdado de cargo personalizado',
    async () => {
      const f = await seed();
      await prisma.rolePermission.deleteMany({
        where: {
          roleId: f.cashier.id,
          permission: { key: { in: ['bill.payment.register', 'bill.close'] } },
        },
      });
      const waiter = await f.actor([f.waiter.id, f.extra.id, f.cashier.id]);
      await expect(
        authorization.assertCanAssignRoles(
          waiter.payload,
          [f.cashier.id],
          waiter.user.id,
        ),
      ).rejects.toThrow(
        'A alteração do próprio cargo exige outro administrador autorizado.',
      );
      await request(app.getHttpServer() as Server)
        .patch(`/bills/${f.bill.id}/request-payment`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .send({})
        .expect(200);
      await request(app.getHttpServer() as Server)
        .post(`/bills/${f.bill.id}/payments`)
        .set('Authorization', `Bearer ${waiter.token}`)
        .set('idempotency-key', randomUUID())
        .send({ method: PaymentMethod.CASH, amountCents: TOTAL })
        .expect(403);
      await expect(
        authorization.assertCanGrantPermissionKeys(waiter.payload, [
          'bill.payment.register',
        ]),
      ).rejects.toThrow(
        'Não é permitido administrar privilégios superiores aos próprios.',
      );
      expect(
        await prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );

  ti(
    'migração remove grants legados só do Garçom e pode ser repetida',
    async () => {
      const f = await seed();
      const sql = readFileSync(
        resolve(
          __dirname,
          '../../prisma/migrations/20261017030000_waiter_cashier_payment_boundary/migration.sql',
        ),
        'utf8',
      );
      const db = new Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
      try {
        await db.query(sql);
        await db.query(sql);
      } finally {
        await db.end();
      }
      const remaining = await prisma.rolePermission.findMany({
        where: { roleId: f.waiter.id },
        select: { permission: { select: { key: true } } },
      });
      expect(remaining.map(({ permission }) => permission.key).sort()).toEqual([
        'bill.request_payment',
        'bill.view',
        'system.access',
        'table.session.close',
      ]);
      const cashier = await prisma.rolePermission.count({
        where: { roleId: f.cashier.id },
      });
      expect(cashier).toBe(4);
      const custom = await prisma.rolePermission.count({
        where: { roleId: f.extra.id },
      });
      expect(custom).toBe(WAITER_FINANCIAL_PERMISSIONS.length + 2);
    },
  );
});
