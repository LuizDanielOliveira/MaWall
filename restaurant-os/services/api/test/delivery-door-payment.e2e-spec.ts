import { randomBytes, randomUUID } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
  UserStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';

jest.setTimeout(120_000);

/**
 * O PAGAMENTO DA PORTA PELO HTTP DE VERDADE (Entregas V3 4.3 — PAY08, PAY09).
 *
 * `AppModule` inteiro: o `ValidationPipe` global, o `CourierLinkGuard` com o
 * link EMITIDO pela Central, o kernel de idempotencia aberto pelo controller
 * publico, e do outro lado o Recolher com `JwtAuthGuard`, `PermissionGuard` e
 * o journal do comando.
 *
 * A SESSAO NAO E FORJADA. Nenhum token e assinado aqui: a operadora tem senha
 * argon2 no banco descartavel e a credencial sai de `AuthService.login` — o
 * MESMO servico do `POST /api/auth/login` (a rota HTTP fica de fora pelo
 * `@RateLimitFailClosed()` sem Redis; ver `delivery-run-receipt.e2e-spec.ts`).
 *
 * PAY08 (§1.5), a corrida inteira pela porta do motoboy: fundo 30; A em
 * dinheiro, R$ 70 com nota de R$ 100 DECLARADA no "Concluir"; B paga por Pix
 * online. O Recolher espera 100 em especie (vendas 70 + fundo 30), 50
 * pre-pago, e o razao ganha UM recebimento — o de A, CASH 70/100/30.
 */

const PORTAL_ORIGIN = 'https://pedir.mawall.test';
const CENTRAL_ORIGIN = 'http://localhost:5173';

const A_TOTAL = 7_000;
const A_NOTA = 10_000;
const B_TOTAL = 5_000;
const FUNDO = 3_000;

const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
  COURIER_LINK: 'true',
  PUBLIC_STOREFRONT: 'true',
  PUBLIC_STORE_ENABLED: 'true',
  TRUST_PROXY: '127.0.0.1/32',
  PUBLIC_STORE_TOKEN_SECRET: '7a'.repeat(32),
  PUBLIC_STORE_ORIGIN: PORTAL_ORIGIN,
  BACKGROUND_JOBS_MODE: 'off',
} as const;

type Session = { authorization: string };

type PortalStop = {
  deliveryId: string;
  attempt: { runId: string | null; no: number } | null;
  payment: {
    state: string;
    dueCents: number | null;
    allowedMethods: string[];
    basis: {
      dueCents: number | null;
      state: string;
      declarationRevision: number | null;
    };
    declaration: { revision: number; outcome: string } | null;
  };
};

type PortalView = {
  capabilities?: { doorPaymentV2: boolean; incidents?: boolean };
  run: { stops: PortalStop[] };
  command?: { outcome: string };
};

type RunDto = {
  id: string;
  version: number;
  collect: {
    eligible: boolean;
    expectedCashCents: number | null;
    cashSalesCents: number;
    changeFundCents: number;
    prepaidCents: number;
    unknown: unknown[];
    summaryVersion: string;
  };
};

describe('Pagamento da porta pelo HTTP (e2e, Entregas V3 4.3)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const originalEnvironment: Record<string, string | undefined> = {};

  const tenantId = randomUUID();
  const branchId = randomUUID();
  const operatorId = randomUUID();
  const operatorEmail = `porta.${randomUUID()}@mawall.invalid`;
  // Gerada a cada execucao: nenhuma credencial fica no fonte.
  const operatorPassword = randomBytes(18).toString('base64url');
  const stationId = randomUUID();
  const productId = randomUUID();
  const ingredientId = randomUUID();
  let session: Session;

  beforeAll(async () => {
    for (const [key, value] of Object.entries(TEST_ENVIRONMENT)) {
      originalEnvironment[key] = process.env[key];
      process.env[key] = value;
    }
    try {
      const { AppModule } =
        jest.requireActual<typeof import('../src/app.module')>(
          '../src/app.module',
        );
      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleFixture.createNestApplication();
      app.setGlobalPrefix('api');
      app.use(cookieParser());
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
        }),
      );
      await app.init();
      prisma = app.get(PrismaService);
      tenantContext = app.get(TenantContextService);
      await seedBranch();
      session = await login(app.get(AuthService));
    } catch (error) {
      restoreEnvironment();
      throw error;
    }
  });

  afterAll(async () => {
    try {
      if (app) await app.close();
    } finally {
      restoreEnvironment();
    }
  });

  it('V3-PAY08: A declarada em dinheiro pelo portal, B paga online — o Recolher espera 100, vendas 70, fundo 30, pre-pago 50, e o razao ganha so CASH 70', async () => {
    const f = await seedPay08();
    const runToken = await issueLink(f.courierId);

    const vista = await readPortal(runToken);
    // As ocorrencias (Entregas V3 4.5) sao anunciadas ao lado.
    expect(vista.capabilities).toEqual({
      doorPaymentV2: true,
      incidents: true,
    });
    const a = stopOf(vista, f.deliveryA);
    const b = stopOf(vista, f.deliveryB);
    expect(a.payment).toMatchObject({
      state: 'DUE',
      dueCents: A_TOTAL,
      basis: { dueCents: A_TOTAL, state: 'DUE', declarationRevision: null },
    });
    expect(b.payment).toMatchObject({
      state: 'PAID',
      basis: { dueCents: null, state: 'PAID', declarationRevision: null },
    });

    // A: "Concluir · recebi R$ 70,00 em dinheiro", nota de R$ 100,00.
    const entregueA = await deliver(runToken, a, {
      paymentBasis: a.payment.basis,
      payment: {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CASH', amountCents: A_TOTAL, tenderedCents: A_NOTA },
        ],
      },
    });
    expect(outcome(entregueA)).toMatchObject({
      status: 200,
      body: { command: { outcome: 'applied' } },
    });
    // B: "Concluir entrega", sem dinheiro.
    const entregueB = await deliver(runToken, b, {
      paymentBasis: b.payment.basis,
    });
    expect(outcome(entregueB)).toMatchObject({
      status: 200,
      body: { command: { outcome: 'applied' } },
    });
    expect(
      stopOf(entregueB.body as PortalView, f.deliveryA).payment.declaration,
    ).toMatchObject({ revision: 1, outcome: 'RECEIVED' });

    // A porta nao move dinheiro: nenhum recebimento antes do Recolher.
    await tenantContext.runWithTenant(tenantId, async () => {
      expect(
        await prisma.externalPaymentRecord.count({
          where: { tenantId, billId: { in: [f.billA, f.billB] } },
        }),
      ).toBe(0);
    });

    // O RECOLHER, na Central, sem resolucao nenhuma.
    const shown = await readRun(f.runId);
    expect(shown.collect).toMatchObject({
      eligible: true,
      unknown: [],
      expectedCashCents: 10_000,
      cashSalesCents: 7_000,
      changeFundCents: FUNDO,
      prepaidCents: B_TOTAL,
    });
    const recolhido = await request(app.getHttpServer())
      .post(`/api/delivery/runs/${f.runId}/collect`)
      .set('Authorization', session.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `delivery.run.collect.${f.runId}.${randomUUID()}`)
      .set('If-Match', `"${shown.version}"`)
      .send({
        summaryVersion: shown.collect.summaryVersion,
        expectedCashCents: shown.collect.expectedCashCents,
      });
    expect(outcome(recolhido)).toMatchObject({
      status: 201,
      body: {
        settlement: 'SETTLED',
        cashCollectedCents: 10_000,
        changeFundReturnedCents: FUNDO,
        differenceCents: 0,
        closed: true,
      },
    });

    await tenantContext.runWithTenant(tenantId, async () => {
      // O RAZAO: so o dinheiro de A, com a nota dita e o troco do fundo.
      const payments = await prisma.externalPaymentRecord.findMany({
        where: { tenantId, billId: { in: [f.billA, f.billB] } },
        select: {
          billId: true,
          method: true,
          amountCents: true,
          tenderedCents: true,
          changeCents: true,
        },
      });
      expect(payments).toEqual([
        {
          billId: f.billA,
          method: 'CASH',
          amountCents: A_TOTAL,
          tenderedCents: A_NOTA,
          changeCents: A_NOTA - A_TOTAL,
        },
      ]);
      // Nenhum movimento de caixa inventado; o estoque debitado UMA vez.
      expect(await prisma.cashMovement.count({ where: { tenantId } })).toBe(0);
      expect(
        await prisma.stockMovement.count({
          where: {
            tenantId,
            type: StockMovementType.SALE_CONSUMPTION,
            referenceId: f.itemA,
          },
        }),
      ).toBe(1);
    });
  });

  it('V3-PAY09: PIX_ONLINE e 400 de validacao; a forma que a loja desligou e 400 em pt-BR; nada e escrito e o recibo nunca e COMPLETED', async () => {
    const f = await seedPixStop();
    const runToken = await issueLink(f.courierId);
    const c = stopOf(await readPortal(runToken), f.deliveryId);
    expect(c.payment.allowedMethods).toEqual([
      'CASH',
      'CREDIT_MACHINE',
      'DEBIT_MACHINE',
    ]);

    const online = await deliver(runToken, c, {
      paymentBasis: c.payment.basis,
      payment: {
        outcome: 'RECEIVED',
        parts: [{ method: 'PIX_ONLINE', amountCents: A_TOTAL }],
      },
    });
    expect(online.status).toBe(400);

    const desligado = await deliver(runToken, c, {
      paymentBasis: c.payment.basis,
      payment: {
        outcome: 'RECEIVED',
        parts: [{ method: 'PIX_EXTERNAL', amountCents: A_TOTAL }],
      },
    });
    expect(outcome(desligado)).toEqual({
      status: 400,
      body: {
        code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
        method: 'PIX_EXTERNAL',
        allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE'],
        message: 'Esta loja não recebe Pix na entrega.',
      },
    });

    await tenantContext.runWithTenant(tenantId, async () => {
      for (const key of [online.key, desligado.key]) {
        const journal = await prisma.idempotencyKey.findFirst({
          where: { tenantId, key },
          select: { status: true },
        });
        expect(journal?.status).not.toBe('COMPLETED');
      }
      expect(
        await prisma.deliveryDoorDeclaration.count({
          where: { tenantId, deliveryId: f.deliveryId },
        }),
      ).toBe(0);
      expect(
        await prisma.deliveryOrder.findFirstOrThrow({
          where: { tenantId, id: f.deliveryId },
          select: { status: true, courierReportedDeliveredAt: true },
        }),
      ).toEqual({ status: 'DISPATCHED', courierReportedDeliveredAt: null });
    });
  });

  // ---------------------------------------------------------------------
  // Apoio
  // ---------------------------------------------------------------------

  /** O "Concluir" do portal: envelope v2, chave da intencao, origem do portal. */
  async function deliver(
    runToken: string,
    stop: PortalStop,
    extra: Record<string, unknown>,
  ): Promise<Response & { key: string }> {
    const intentId = randomUUID().replaceAll('-', '');
    const runId = stop.attempt?.runId ?? null;
    const attempt = stop.attempt?.no ?? 0;
    const key = `courier.v2.deliver.${runId ?? 'legacy'}.${stop.deliveryId}.${attempt}.${intentId}`;
    const response = await request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${stop.deliveryId}/delivered`)
      .set('Origin', PORTAL_ORIGIN)
      .set('Idempotency-Key', key)
      .send({
        ...(runId ? { runId } : {}),
        attempt,
        intentId,
        ...extra,
      });
    return Object.assign(response, { key });
  }

  async function readPortal(runToken: string): Promise<PortalView> {
    const response = await request(app.getHttpServer()).get(
      `/api/public/v1/run/${runToken}`,
    );
    expect(response.status).toBe(200);
    return response.body as PortalView;
  }

  /** A Central manda o link (permissao `delivery.dispatch`, sessao real). */
  async function issueLink(courierId: string): Promise<string> {
    const link = await request(app.getHttpServer())
      .post(`/api/delivery/couriers/${courierId}/link`)
      .set('Authorization', session.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `link-${randomUUID()}`)
      .send({});
    expect(outcome(link).status).toBeLessThan(300);
    const { href } = link.body as { href: string };
    return href.slice(href.lastIndexOf('/') + 1);
  }

  async function readRun(runId: string): Promise<RunDto> {
    const response = await request(app.getHttpServer())
      .get(`/api/delivery/runs/${runId}`)
      .set('Authorization', session.authorization);
    expect(outcome(response).status).toBe(200);
    return response.body as RunDto;
  }

  function stopOf(view: PortalView, deliveryId: string): PortalStop {
    const stop = view.run.stops.find((item) => item.deliveryId === deliveryId);
    if (!stop) throw new Error(`parada ${deliveryId} fora da vista`);
    return stop;
  }

  /** Status e corpo juntos: a falha mostra o corpo da recusa, nao so o numero. */
  function outcome(response: Response) {
    return { status: response.status, body: response.body as unknown };
  }

  async function login(auth: AuthService): Promise<Session> {
    const result = await tenantContext.runWithTenant(tenantId, () =>
      auth.login(operatorEmail, operatorPassword),
    );
    if (result.mfaRequired) {
      throw new Error('a operadora do e2e nao tem segundo fator cadastrado');
    }
    return { authorization: `Bearer ${result.accessToken}` };
  }

  function restoreEnvironment() {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  /**
   * Tenant, filial (Pix na porta DESLIGADO — PAY09), operadora com senha real
   * e o papel minimo da Central, caixa aberto e o cardapio de um prato.
   */
  async function seedBranch() {
    const passwordHash = await argon2.hash(operatorPassword);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear tenant, operadora e caixa do e2e do pagamento da porta',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Pagamento da porta E2E',
            slug: `porta-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Cantina da Porta E2E',
            slug: `porta-e2e-${randomUUID()}`,
            latitude: -23.55,
            longitude: -46.63,
          },
        });
        await prisma.branchSettings.create({
          data: { tenantId, branchId, publicOrderAcceptsPixOnDelivery: false },
        });
        await prisma.user.create({
          data: {
            id: operatorId,
            tenantId,
            branchId,
            name: 'Operadora da Central',
            email: operatorEmail,
            passwordHash,
            passwordConfiguredAt: new Date(),
            authVersion: 1,
            status: UserStatus.ACTIVE,
          },
        });
        const role = await prisma.role.create({
          data: {
            tenantId,
            key: `porta-e2e-${randomUUID().slice(0, 8)}`,
            name: 'Central de entregas E2E',
          },
        });
        for (const [key, name] of [
          ['delivery.view', 'Ver entregas'],
          ['delivery.dispatch', 'Despachar entregas'],
          ['delivery.deliver', 'Baixar entregas'],
          ['delivery.return', 'Registrar retorno'],
        ] as const) {
          const permission = await prisma.permission.upsert({
            where: { key },
            update: {},
            create: { key, name, module: 'delivery' },
          });
          await prisma.rolePermission.create({
            data: { roleId: role.id, permissionId: permission.id },
          });
        }
        await prisma.userRole.create({
          data: { tenantId, userId: operatorId, roleId: role.id },
        });
        await prisma.cashRegister.create({
          data: {
            id: randomUUID(),
            tenantId,
            branchId,
            name: 'Caixa 1',
            status: 'OPEN',
            openedAt: new Date(),
            openedBy: operatorId,
          },
        });
        await prisma.kitchenStation.create({
          data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
        });
        await prisma.ingredient.create({
          data: {
            id: ingredientId,
            tenantId,
            branchId,
            name: 'Insumo',
            unit: UnitOfMeasure.UNIT,
            currentStock: new Prisma.Decimal(20),
            minimumStock: new Prisma.Decimal(0),
            averageCostCents: 100,
          },
        });
        await prisma.product.create({
          data: {
            id: productId,
            tenantId,
            branchId,
            name: 'Prato',
            priceCents: A_TOTAL,
          },
        });
        const recipeId = randomUUID();
        await prisma.recipe.create({
          data: { id: recipeId, tenantId, branchId, productId },
        });
        await prisma.recipeItem.create({
          data: {
            tenantId,
            branchId,
            recipeId,
            ingredientId,
            quantity: new Prisma.Decimal(1),
          },
        });
      },
    );
  }

  /** Um pedido do link publico com conta, ticket e (opcional) um item de estoque. */
  async function seedOrder(options: {
    total: number;
    intent: 'CASH_ON_DELIVERY' | 'PIX_ONLINE' | 'PIX_ON_DELIVERY';
    cashTenderedCents?: number;
    paid: boolean;
    withItem: boolean;
  }) {
    const orderId = randomUUID();
    const billId = randomUUID();
    const itemId = randomUUID();
    await prisma.order.create({
      data: {
        id: orderId,
        tenantId,
        branchId,
        code: `DLV-${randomUUID().slice(0, 8)}`,
        channel: 'DELIVERY',
        origin: 'PUBLIC_LINK',
        status: 'READY',
        createdBy: operatorId,
        subtotalCents: options.total,
        totalCents: options.total,
      },
    });
    if (options.withItem) {
      await prisma.orderItem.create({
        data: {
          id: itemId,
          tenantId,
          branchId,
          orderId,
          productId,
          kitchenStationId: stationId,
          quantity: 1,
          unitPriceCents: options.total,
          status: OrderItemStatus.READY,
          stockTimingSnapshot: 'ON_ITEM_DELIVERED',
          recipeSnapshot: [
            {
              ingredientId,
              ingredientName: 'Insumo',
              quantityPerUnit: '1',
              unitCostCents: 100,
            },
          ],
        },
      });
      await prisma.kitchenTicket.create({
        data: {
          tenantId,
          branchId,
          orderId,
          kitchenStationId: stationId,
          status: 'READY',
          readyAt: new Date(Date.now() - 20 * 60_000),
          items: { create: [{ orderItemId: itemId }] },
        },
      });
    }
    await prisma.bill.create({
      data: {
        id: billId,
        tenantId,
        branchId,
        orderId,
        channel: 'DELIVERY',
        status: options.paid ? 'PAID' : 'PAYMENT_REQUESTED',
        subtotalCents: options.total,
        totalCents: options.total,
        paidCents: options.paid ? options.total : 0,
      },
    });
    await prisma.billItem.create({
      data: {
        tenantId,
        branchId,
        billId,
        nameSnapshot: 'Prato',
        quantity: 1,
        unitPriceCents: options.total,
        totalCents: options.total,
      },
    });
    await prisma.publicOrderTicket.create({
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
        subtotalCents: options.total,
        totalCents: options.total,
        menuEtag: 'etag',
        expiresAt: new Date(Date.now() + 60 * 60_000),
        sourceIpHash: 'hash',
        paymentIntent: options.intent,
        ...(options.cashTenderedCents
          ? {
              cashTenderedCents: options.cashTenderedCents,
              cashChangeCents: options.cashTenderedCents - options.total,
            }
          : {}),
      },
    });
    return { orderId, billId, itemId };
  }

  async function seedCourierRun(changeFundCents: number | null) {
    const courierId = randomUUID();
    const runId = randomUUID();
    const dispatchedAt = new Date(Date.now() - 30 * 60_000);
    await prisma.courier.create({
      data: {
        id: courierId,
        tenantId,
        branchId,
        name: 'Joao da moto',
        status: 'ON_ROUTE',
        isActive: true,
      },
    });
    await prisma.deliveryRun.create({
      data: {
        id: runId,
        tenantId,
        branchId,
        courierId,
        dispatchedAt,
        dispatchedBy: operatorId,
        changeFundCents,
      },
    });
    return { courierId, runId, dispatchedAt };
  }

  async function seedDelivery(input: {
    orderId: string;
    courierId: string;
    runId: string;
    dispatchedAt: Date;
    seq: number;
    total: number;
    prepaid: boolean;
  }) {
    const id = randomUUID();
    await prisma.deliveryOrder.create({
      data: {
        id,
        tenantId,
        branchId,
        orderId: input.orderId,
        code: `#D-${randomUUID().slice(0, 4)}`,
        customerName: `Cliente ${input.seq}`,
        addressLine: `Rua ${input.seq}, ${input.seq}00`,
        latitude: -23.52,
        longitude: -46.63,
        items: [{ name: 'Prato', qty: 1 }],
        totalCents: input.total,
        courierId: input.courierId,
        runId: input.runId,
        attemptNo: 1,
        routeSeq: input.seq,
        distanceMeters: 2_100,
        returnDistanceMeters: 2_100,
        dispatchedAt: input.dispatchedAt,
        status: 'DISPATCHED',
        paymentStatus: input.prepaid ? 'PREPAID' : 'PENDING',
        version: 1,
      },
    });
    return id;
  }

  /** A corrida de PAY08: A dinheiro com nota combinada, B Pix online pago. */
  function seedPay08() {
    return tenantContext.runWithTenant(tenantId, async () => {
      const run = await seedCourierRun(FUNDO);
      const a = await seedOrder({
        total: A_TOTAL,
        intent: 'CASH_ON_DELIVERY',
        cashTenderedCents: A_NOTA,
        paid: false,
        withItem: true,
      });
      const b = await seedOrder({
        total: B_TOTAL,
        intent: 'PIX_ONLINE',
        paid: true,
        withItem: false,
      });
      const deliveryA = await seedDelivery({
        ...run,
        orderId: a.orderId,
        seq: 1,
        total: A_TOTAL,
        prepaid: false,
      });
      const deliveryB = await seedDelivery({
        ...run,
        orderId: b.orderId,
        seq: 2,
        total: B_TOTAL,
        prepaid: true,
      });
      return {
        ...run,
        deliveryA,
        deliveryB,
        billA: a.billId,
        billB: b.billId,
        itemA: a.itemId,
      };
    });
  }

  /** Uma parada com Pix NA PORTA — forma que esta filial desligou. */
  function seedPixStop() {
    return tenantContext.runWithTenant(tenantId, async () => {
      const run = await seedCourierRun(null);
      const order = await seedOrder({
        total: A_TOTAL,
        intent: 'PIX_ON_DELIVERY',
        paid: false,
        withItem: false,
      });
      const deliveryId = await seedDelivery({
        ...run,
        orderId: order.orderId,
        seq: 1,
        total: A_TOTAL,
        prepaid: false,
      });
      return { ...run, deliveryId };
    });
  }
});
