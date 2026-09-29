import { randomUUID } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
  UserStatus,
} from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';
import { hashTrackingToken } from '../src/public-store/public-order.service';

jest.setTimeout(120_000);

/**
 * V3-PHY01 PELO HTTP DE VERDADE (Entregas V3, incremento 2).
 *
 * O spec de integracao prova o nucleo com os servicos montados a mao. Este
 * prova o CAMINHO do motoboy com o `AppModule` inteiro: o link emitido pela
 * Central, o `CourierLinkGuard`, o kernel de idempotencia aberto pelo
 * controller publico com a chave deterministica do celular
 * (`courier.delivered.<id>`), a transacao ambiente, e o acompanhamento publico
 * do cliente lendo o resultado.
 *
 * O que se afirma, no banco e na resposta:
 *   - so o "Entreguei" acontece, e pedido, itens, comanda e estoque ficam
 *     certos; nenhum recebimento nasce do gesto;
 *   - a retentativa com a MESMA chave devolve o recibo e nao grava nada novo;
 *   - o acompanhamento publico do cliente mostra ENTREGUE.
 */
const TENANT_ID = randomUUID();
const BRANCH_ID = randomUUID();
const USER_ID = randomUUID();
const COURIER_ID = randomUUID();
const RUN_ID = randomUUID();
const ORDER_ID = randomUUID();
const ITEM_ID = randomUUID();
const TICKET_ID = randomUUID();
const DELIVERY_ID = randomUUID();
const INGREDIENT_ID = randomUUID();
const STORE_SLUG = `conclusao-fisica-e2e-${TENANT_ID.slice(0, 8)}`;
const TRACKING_TOKEN = `rastreio-${randomUUID()}${randomUUID()}`;
const USER_EMAIL = `central.${TENANT_ID.slice(0, 8)}@mawall.invalid`;
const TOTAL_CENTS = 3_000;

const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
  COURIER_LINK: 'true',
  PUBLIC_STOREFRONT: 'true',
  // O storefront so abre com o portao legado junto (fail-closed de REL-00).
  PUBLIC_STORE_ENABLED: 'true',
  // Exigida com o storefront ligado (rate limit por IP); o supertest fala
  // direto com o servidor local, entao o unico "proxy" e o loopback.
  TRUST_PROXY: '127.0.0.1/32',
  // 64 hex, como o schema de ambiente exige; so vale no banco descartavel.
  PUBLIC_STORE_TOKEN_SECRET: '5e'.repeat(32),
  PUBLIC_STORE_ORIGIN: 'https://pedir.mawall.test',
  BACKGROUND_JOBS_MODE: 'off',
} as const;

describe('Entreguei pelo HTTP conclui pedido e estoque antes do recolhimento (e2e, V3-PHY01)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let jwt: JwtService;
  let config: ConfigService;
  const originalEnvironment: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const [key, value] of Object.entries(TEST_ENVIRONMENT)) {
      originalEnvironment[key] = process.env[key];
      process.env[key] = value;
    }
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
    jwt = app.get(JwtService);
    config = app.get(ConfigService);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear a conclusao fisica do e2e HTTP no banco descartavel',
      },
      () => seed(),
    );
  });

  afterAll(async () => {
    await app?.close();
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('o link da Central, o Entreguei do portal, a retentativa e o acompanhamento do cliente', async () => {
    const token = await jwt.signAsync(
      {
        sub: USER_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        email: USER_EMAIL,
        authVersion: 1,
        amr: ['pwd'],
      },
      {
        secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: '10m',
      },
    );

    // 1. A CENTRAL manda o link ao entregador.
    const link = await request(app.getHttpServer())
      .post(`/api/delivery/couriers/${COURIER_ID}/link`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `link-${randomUUID()}`)
      .send({});
    expect(link.status).toBeLessThan(300);
    const { href } = link.body as { href: string };
    expect(typeof href).toBe('string');
    const runToken = href.slice(href.lastIndexOf('/') + 1);
    expect(runToken.length).toBeGreaterThan(20);

    // 2. O MOTOBOY toca "Entreguei", com a chave deterministica do celular.
    const chave = `courier.delivered.${DELIVERY_ID}`;
    const entregue = await request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${DELIVERY_ID}/delivered`)
      .set('Origin', TEST_ENVIRONMENT.PUBLIC_STORE_ORIGIN)
      .set('Idempotency-Key', chave)
      .send({});
    expectStatus(entregue, 200);

    const depois = await retrato();
    expect(depois).toMatchObject({
      entrega: {
        status: 'DELIVERED',
        settledAt: null,
        paymentStatus: 'PENDING',
      },
      pedido: 'DELIVERED',
      item: { status: OrderItemStatus.DELIVERED, consumido: true },
      comanda: 'DELIVERED',
      movimentos: 1,
      estoque: 9,
      recebimentos: 0,
      conta: { status: 'OPEN', paidCents: 0 },
    });
    expect(depois.autorDoMovimento).toBe(`courier:${COURIER_ID}`);

    // 3. A RETENTATIVA do mesmo toque: recibo, e nada novo no banco.
    const replay = await request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${DELIVERY_ID}/delivered`)
      .set('Origin', TEST_ENVIRONMENT.PUBLIC_STORE_ORIGIN)
      .set('Idempotency-Key', chave)
      .send({});
    expectStatus(replay, 200);
    expect(await retrato()).toEqual(depois);

    // 4. O CLIENTE, no acompanhamento publico: ENTREGUE.
    const rastreio = await request(app.getHttpServer()).get(
      `/api/public/v1/s/${STORE_SLUG}/t/${TRACKING_TOKEN}`,
    );
    expectStatus(rastreio, 200);
    expect((rastreio.body as { journeyStep?: unknown }).journeyStep).toBe(
      'ENTREGUE',
    );
  });

  async function retrato() {
    return tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Ler o resultado da conclusao fisica do e2e HTTP',
      },
      async () => {
        const [entrega, pedido, item, comanda, movimentos, estoque] =
          await Promise.all([
            prisma.deliveryOrder.findFirstOrThrow({
              where: { id: DELIVERY_ID, tenantId: TENANT_ID },
              select: { status: true, settledAt: true, paymentStatus: true },
            }),
            prisma.order.findFirstOrThrow({
              where: { id: ORDER_ID, tenantId: TENANT_ID },
              select: { status: true },
            }),
            prisma.orderItem.findFirstOrThrow({
              where: { id: ITEM_ID, tenantId: TENANT_ID },
              select: { status: true, stockConsumedAt: true },
            }),
            prisma.kitchenTicket.findFirstOrThrow({
              where: { id: TICKET_ID, tenantId: TENANT_ID },
              select: { status: true },
            }),
            prisma.stockMovement.findMany({
              where: {
                tenantId: TENANT_ID,
                type: StockMovementType.SALE_CONSUMPTION,
              },
              select: { createdBy: true },
            }),
            prisma.ingredient.findFirstOrThrow({
              where: { id: INGREDIENT_ID, tenantId: TENANT_ID },
              select: { currentStock: true },
            }),
          ]);
        const [recebimentos, conta, eventos] = await Promise.all([
          prisma.externalPaymentRecord.count({
            where: { tenantId: TENANT_ID },
          }),
          prisma.bill.findFirstOrThrow({
            where: { orderId: ORDER_ID, tenantId: TENANT_ID },
            select: { status: true, paidCents: true },
          }),
          prisma.eventStoreEntry.count({ where: { tenantId: TENANT_ID } }),
        ]);
        return {
          entrega,
          pedido: pedido.status,
          item: {
            status: item.status,
            consumido: item.stockConsumedAt !== null,
          },
          comanda: comanda.status,
          movimentos: movimentos.length,
          autorDoMovimento: movimentos[0]?.createdBy ?? null,
          estoque: Number(estoque.currentStock),
          recebimentos,
          conta,
          eventos,
        };
      },
    );
  }

  async function seed() {
    await prisma.tenant.create({
      data: {
        id: TENANT_ID,
        name: 'Conclusao fisica HTTP',
        slug: `conclusao-fisica-http-${TENANT_ID.slice(0, 8)}`,
      },
    });
    await prisma.branch.create({
      data: {
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        name: 'Cantina HTTP',
        slug: `cantina-http-${TENANT_ID.slice(0, 8)}`,
        latitude: -23.55,
        longitude: -46.63,
        publicOrderingEnabled: true,
      },
    });
    await prisma.branchStorefrontSlug.create({
      data: {
        slug: STORE_SLUG,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        createdBy: 'e2e-fixture',
      },
    });
    await prisma.user.create({
      data: {
        id: USER_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Central E2E',
        email: USER_EMAIL,
        passwordHash: 'not-used-by-http-e2e',
        authVersion: 1,
        status: UserStatus.ACTIVE,
      },
    });
    const permissions = await Promise.all(
      [
        ['delivery.view', 'Visualizar delivery', 'delivery'],
        ['delivery.dispatch', 'Despachar entregas', 'delivery'],
      ].map(([key, name, module]) =>
        prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, name, module },
        }),
      ),
    );
    const role = await prisma.role.create({
      data: {
        tenantId: TENANT_ID,
        key: 'conclusao-fisica-central',
        name: 'Central de Rotas E2E',
      },
    });
    for (const permission of permissions) {
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: permission.id },
      });
    }
    await prisma.userRole.create({
      data: { tenantId: TENANT_ID, userId: USER_ID, roleId: role.id },
    });

    const stationId = randomUUID();
    const productId = randomUUID();
    const recipeId = randomUUID();
    await prisma.kitchenStation.create({
      data: {
        id: stationId,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Cozinha',
      },
    });
    await prisma.ingredient.create({
      data: {
        id: INGREDIENT_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Pao',
        unit: UnitOfMeasure.UNIT,
        currentStock: new Prisma.Decimal(10),
        minimumStock: new Prisma.Decimal(0),
        averageCostCents: 100,
      },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Lanche',
        priceCents: TOTAL_CENTS,
      },
    });
    await prisma.recipe.create({
      data: {
        id: recipeId,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        productId,
      },
    });
    await prisma.recipeItem.create({
      data: {
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        recipeId,
        ingredientId: INGREDIENT_ID,
        quantity: new Prisma.Decimal(1),
      },
    });
    await prisma.order.create({
      data: {
        id: ORDER_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        code: `DLV-${ORDER_ID.slice(0, 8)}`,
        channel: 'DELIVERY',
        origin: 'PUBLIC_LINK',
        status: 'READY',
        createdBy: 'e2e-fixture',
        subtotalCents: TOTAL_CENTS,
        totalCents: TOTAL_CENTS,
      },
    });
    await prisma.orderItem.create({
      data: {
        id: ITEM_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        orderId: ORDER_ID,
        productId,
        kitchenStationId: stationId,
        quantity: 1,
        unitPriceCents: TOTAL_CENTS,
        status: OrderItemStatus.READY,
        stockTimingSnapshot: 'ON_ITEM_DELIVERED',
        recipeSnapshot: [
          {
            ingredientId: INGREDIENT_ID,
            ingredientName: 'Pao',
            quantityPerUnit: '1',
            unitCostCents: 100,
          },
        ],
      },
    });
    await prisma.kitchenTicket.create({
      data: {
        id: TICKET_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        orderId: ORDER_ID,
        kitchenStationId: stationId,
        status: 'READY',
        readyAt: new Date(Date.now() - 20 * 60_000),
        items: { create: [{ orderItemId: ITEM_ID }] },
      },
    });
    await prisma.bill.create({
      data: {
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        orderId: ORDER_ID,
        channel: 'DELIVERY',
        status: 'OPEN',
        subtotalCents: TOTAL_CENTS,
        totalCents: TOTAL_CENTS,
        paidCents: 0,
      },
    });
    await prisma.publicOrderTicket.create({
      data: {
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        orderId: ORDER_ID,
        clientRequestId: randomUUID(),
        trackingTokenHash: hashTrackingToken(TRACKING_TOKEN),
        channel: 'DELIVERY',
        status: 'ACCEPTED',
        customerName: 'Cliente',
        customerPhone: '11999990000',
        itemsSnapshot: [],
        subtotalCents: TOTAL_CENTS,
        totalCents: TOTAL_CENTS,
        menuEtag: 'etag',
        expiresAt: new Date(Date.now() + 60 * 60_000),
        sourceIpHash: 'hash',
        paymentIntent: 'CASH_ON_DELIVERY',
      },
    });
    await prisma.courier.create({
      data: {
        id: COURIER_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Joao da moto',
        phone: '11988880000',
        status: 'ON_ROUTE',
        isActive: true,
      },
    });
    const dispatchedAt = new Date(Date.now() - 15 * 60_000);
    await prisma.deliveryRun.create({
      data: {
        id: RUN_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        courierId: COURIER_ID,
        dispatchedAt,
        dispatchedBy: 'e2e-fixture',
        changeFundCents: null,
      },
    });
    await prisma.deliveryOrder.create({
      data: {
        id: DELIVERY_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        orderId: ORDER_ID,
        code: `#D-${DELIVERY_ID.slice(0, 4)}`,
        customerName: 'Cliente',
        addressLine: 'Rua Um, 100',
        latitude: -23.52,
        longitude: -46.63,
        items: [{ name: 'Lanche', qty: 1 }],
        totalCents: TOTAL_CENTS,
        courierId: COURIER_ID,
        runId: RUN_ID,
        routeSeq: 1,
        distanceMeters: 2_000,
        returnDistanceMeters: 2_000,
        dispatchedAt,
        status: 'DISPATCHED',
        paymentStatus: 'PENDING',
        version: 1,
      },
    });
  }
});

/** Falha com o corpo da resposta, para o motivo da recusa aparecer no log. */
function expectStatus(response: request.Response, status: number) {
  if (response.status !== status) {
    throw new Error(
      `Esperava ${status}, veio ${response.status}: ${response.text.slice(0, 500)}`,
    );
  }
}
