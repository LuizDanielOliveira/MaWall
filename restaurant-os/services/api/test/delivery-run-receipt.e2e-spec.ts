import { randomBytes, randomUUID } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';

jest.setTimeout(120_000);

/**
 * O RECIBO DA CORRIDA PELA PORTA HTTP DE VERDADE (Entregas V3, incremento 6).
 *
 * `AppModule` inteiro: `CsrfOriginGuard`, `JwtAuthGuard`, `PermissionGuard`,
 * `ReleaseCapabilityGuard`, o kernel HTTP de idempotencia e o journal do
 * comando.
 *
 * A SESSAO NAO E FORJADA. Nenhum token e assinado por este arquivo: o
 * operador tem senha argon2 no banco descartavel e a credencial sai de
 * `AuthService.login` — o MESMO servico que `POST /api/auth/login` chama,
 * com a verificacao da senha, o segundo fator e a emissao do access token.
 * A rota HTTP de login fica de fora por um motivo so: `AuthController` e
 * `@RateLimitFailClosed()` e esta suite roda, de proposito, sem Redis
 * (`run-db-suite.mjs` zera `REDIS_URL` fora das suites de Redis) — ali o
 * login responde 503 `RATE_LIMIT_DEPENDENCY_UNAVAILABLE`, como deve. O token
 * emitido viaja em `Authorization: Bearer`, o transporte nao-cookie que o
 * `CsrfOriginGuard` reconhece, e passa por todos os guards da rota.
 *
 * 6.0 / D-A. O painel resolve a parada de forma desconhecida e manda no
 * corpo o esperado PROJETADO (`projectedExpectedCashCents`, a unica conta da
 * tela). Ate este passo o servidor comparava esse numero com o resumo de
 * ANTES das resolucoes — que e nulo sempre que ha parada desconhecida — e
 * todo recolhimento pelo caminho da resolucao morria em 409
 * `DELIVERY_RUN_SUMMARY_CHANGED`. Os testes de servico mandavam sempre
 * `null`, entao o caminho que o painel usa nunca era exercitado.
 */

const ORIGIN = 'http://localhost:5173';

/** A: conta de R$ 70 em dinheiro, nota de R$ 100 combinada no pedido publico. */
const A_TOTAL = 7_000;
const A_NOTA = 10_000;
/** B: R$ 50 em Pix online que NAO se confirmou — a forma na porta e desconhecida. */
const B_TOTAL = 5_000;
/** O fundo de troco que saiu com o motoboy. */
const FUNDO = 3_000;

const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
} as const;

type Session = { authorization: string };

type RunFixture = {
  runId: string;
  courierId: string;
  deliveryA: string;
  deliveryB: string;
  billA: string;
  billB: string;
};

type CollectBlock = {
  expectedCashCents: number | null;
  cashSalesCents: number;
  changeFundCents: number;
  unknown: Array<{
    deliveryId: string;
    remainingCents: number;
    reason: string | null;
  }>;
  summaryVersion: string;
};

type RunDto = { id: string; version: number; collect: CollectBlock };

describe('Recibo da corrida (e2e HTTP)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const originalEnvironment: Record<string, string | undefined> = {};

  const tenantId = randomUUID();
  const branchId = randomUUID();
  const operatorId = randomUUID();
  const operatorEmail = `recolhe.${randomUUID()}@mawall.invalid`;
  // Gerada a cada execucao: nenhuma credencial fica no fonte.
  const operatorPassword = randomBytes(18).toString('base64url');
  let cashRegisterId: string;
  let session: Session;

  beforeAll(async () => {
    applyTestEnvironment();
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
      await seedOperator();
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

  it('V3-FIN01 / D-A: resolver a forma desconhecida com o esperado PROJETADO pelo painel recolhe e fecha a corrida', async () => {
    const f = await seedRun();

    // O que o painel le antes do toque: o resumo do servidor, sem numero.
    const shown = await readRun(f.runId);
    expect(shown.collect.expectedCashCents).toBeNull();
    expect(shown.collect.cashSalesCents).toBe(A_TOTAL);
    expect(shown.collect.changeFundCents).toBe(FUNDO);
    expect(shown.collect.unknown).toEqual([
      expect.objectContaining({
        deliveryId: f.deliveryB,
        remainingCents: B_TOTAL,
        reason: 'ONLINE_NOT_CONFIRMED',
      }),
    ]);

    /*
     * O CORPO QUE `buildCollectBody` (apps/web/src/components/delivery/
     * run-collect.ts) MONTA quando o operador escolhe "Dinheiro" para B e
     * digita a nota: `summaryVersion` do resumo mostrado, `expectedCashCents`
     * = `projectedExpectedCashCents` (vendas em dinheiro + fundo + o restante
     * de cada parada resolvida em dinheiro) e a resolucao com a nota. E a
     * mesma forma que `delivery-run-dock.behavior.test.mjs` (U08) prende no
     * POST do cartao montado.
     */
    const projected =
      shown.collect.cashSalesCents +
      shown.collect.changeFundCents +
      shown.collect.unknown[0].remainingCents;
    expect(projected).toBe(A_TOTAL + FUNDO + B_TOTAL);
    const body = {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents: projected,
      resolutions: [
        {
          deliveryId: f.deliveryB,
          paymentMethod: 'CASH',
          tenderedCents: B_TOTAL,
        },
      ],
    };

    // Um numero projetado ERRADO continua recusado: a trava nao afrouxa.
    const stale = await collect(f.runId, shown.version, {
      ...body,
      expectedCashCents: projected + 100,
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      code: 'DELIVERY_RUN_SUMMARY_CHANGED',
    });

    const response = await collect(f.runId, shown.version, body);
    expect(outcome(response)).toMatchObject({
      status: 201,
      body: {
        ok: true,
        runId: f.runId,
        settlement: 'SETTLED',
        settlementPendingReason: null,
        cashCollectedCents: A_TOTAL + FUNDO + B_TOTAL,
        changeFundReturnedCents: FUNDO,
        differenceCents: 0,
        closed: true,
      },
    });
    const receiptId = (response.body as { receiptId: string }).receiptId;

    await tenantContext.runWithTenant(tenantId, async () => {
      // Dois recebimentos em dinheiro, um por conta, no caixa aberto; a
      // chave do comando na primeira parcela.
      const payments = await prisma.externalPaymentRecord.findMany({
        where: { tenantId, branchId, billId: { in: [f.billA, f.billB] } },
        orderBy: { amountCents: 'desc' },
      });
      expect(
        payments.map((p) => ({
          billId: p.billId,
          method: p.method,
          amountCents: p.amountCents,
          tenderedCents: p.tenderedCents,
          cashRegisterId: p.cashRegisterId,
        })),
      ).toEqual([
        {
          billId: f.billA,
          method: 'CASH',
          amountCents: A_TOTAL,
          tenderedCents: A_NOTA,
          cashRegisterId,
        },
        {
          billId: f.billB,
          method: 'CASH',
          amountCents: B_TOTAL,
          tenderedCents: B_TOTAL,
          cashRegisterId,
        },
      ]);
      const bills = await prisma.bill.findMany({
        where: { tenantId, id: { in: [f.billA, f.billB] } },
        select: { status: true },
      });
      expect(bills.map((b) => b.status)).toEqual(['CLOSED', 'CLOSED']);
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { tenantId, id: f.runId },
      });
      expect(run).toMatchObject({
        collectionReceiptId: receiptId,
        collectedBy: operatorId,
        collectedCashCents: A_TOTAL + FUNDO + B_TOTAL,
        settlementPendingReason: null,
      });
      expect(run.closedAt).not.toBeNull();
    });

    // O recibo gravado diz o esperado DEPOIS da resolucao, o mesmo do botao.
    const receipt = await request(app.getHttpServer())
      .get(`/api/delivery/runs/${f.runId}/receipt`)
      .set('Authorization', session.authorization)
      .expect(200);
    expect(receipt.body).toMatchObject({
      receiptId,
      runId: f.runId,
      summary: {
        schema: 1,
        expectedCashCents: A_TOTAL + FUNDO + B_TOTAL,
        cashSalesCents: A_TOTAL + B_TOTAL,
        changeFundCents: FUNDO,
        receivedCashCents: A_TOTAL + FUNDO + B_TOTAL,
        differenceCents: 0,
      },
    });
  });

  it('P10: a tela antiga que ainda manda `expectedCashCents: null` com as resolucoes continua recolhendo por uma versao', async () => {
    const f = await seedRun();
    const shown = await readRun(f.runId);
    expect(shown.collect.expectedCashCents).toBeNull();

    const response = await collect(f.runId, shown.version, {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents: null,
      resolutions: [
        {
          deliveryId: f.deliveryB,
          paymentMethod: 'CASH',
          tenderedCents: B_TOTAL,
        },
      ],
    });
    expect(outcome(response)).toMatchObject({
      status: 201,
      body: {
        settlement: 'SETTLED',
        cashCollectedCents: A_TOTAL + FUNDO + B_TOTAL,
        closed: true,
      },
    });
  });

  // -----------------------------------------------------------------------

  async function readRun(runId: string): Promise<RunDto> {
    const response = await request(app.getHttpServer())
      .get(`/api/delivery/runs/${runId}`)
      .set('Authorization', session.authorization)
      .expect(200);
    return response.body as RunDto;
  }

  /**
   * O POST como `api.deliveryRunCollect` o faz: `Origin` do painel,
   * `If-Match` com a versao entre aspas e a chave do gesto no formato de
   * `createRunCollectAttempts`.
   */
  function collect(
    runId: string,
    version: number,
    body: Record<string, unknown>,
  ): Promise<Response> {
    return request(app.getHttpServer())
      .post(`/api/delivery/runs/${runId}/collect`)
      .set('Authorization', session.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', `delivery.run.collect.${runId}.${randomUUID()}`)
      .set('If-Match', `"${version}"`)
      .send(body);
  }

  /** Status e corpo juntos: a falha mostra o corpo da recusa, nao so o numero. */
  function outcome(response: Response) {
    return { status: response.status, body: response.body as unknown };
  }

  /** A credencial emitida pelo servico de login real, depois da senha conferida. */
  async function login(auth: AuthService): Promise<Session> {
    const result = await tenantContext.runWithTenant(tenantId, () =>
      auth.login(operatorEmail, operatorPassword),
    );
    if (result.mfaRequired) {
      throw new Error('o operador do e2e nao tem segundo fator cadastrado');
    }
    return { authorization: `Bearer ${result.accessToken}` };
  }

  function applyTestEnvironment() {
    for (const [key, value] of Object.entries(TEST_ENVIRONMENT)) {
      originalEnvironment[key] = process.env[key];
      process.env[key] = value;
    }
  }

  function restoreEnvironment() {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  /** O operador da central: `delivery.view` + `delivery.deliver` + `delivery.return`, senha real. */
  async function seedOperator() {
    const passwordHash = await argon2.hash(operatorPassword);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear tenant, operador e caixa do e2e do recibo da corrida',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Recibo da corrida E2E',
            slug: `recibo-corrida-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Cantina do Recolhimento E2E',
            slug: `recibo-corrida-e2e-${randomUUID()}`,
            latitude: -23.55,
            longitude: -46.63,
          },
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
            key: `recibo-corrida-e2e-${randomUUID().slice(0, 8)}`,
            name: 'Central de entregas E2E',
          },
        });
        for (const [key, name] of [
          ['delivery.view', 'Ver entregas'],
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
        cashRegisterId = randomUUID();
        await prisma.cashRegister.create({
          data: {
            id: cashRegisterId,
            tenantId,
            branchId,
            name: 'Caixa 1',
            status: 'OPEN',
            openedAt: new Date(),
            openedBy: operatorId,
          },
        });
      },
    );
  }

  /**
   * A corrida de duas paradas ENTREGUES (relato do motoboy, sem acerto): A em
   * dinheiro com nota de 100 combinada; B com Pix online que NAO se confirmou
   * — conta com saldo, forma na porta desconhecida. Fundo de 30.
   */
  function seedRun(): Promise<RunFixture> {
    return tenantContext.runWithTenant(tenantId, async () => {
      const courierId = randomUUID();
      const runId = randomUUID();
      const dispatchedAt = new Date(Date.now() - 45 * 60_000);
      const delivered = new Date(dispatchedAt.getTime() + 20 * 60_000);
      const deliveryA = randomUUID();
      const deliveryB = randomUUID();
      const orderA = randomUUID();
      const orderB = randomUUID();
      const billA = randomUUID();
      const billB = randomUUID();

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
      for (const [orderId, total] of [
        [orderA, A_TOTAL],
        [orderB, B_TOTAL],
      ] as const) {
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
            subtotalCents: total,
            totalCents: total,
          },
        });
      }
      for (const [billId, orderId, total] of [
        [billA, orderA, A_TOTAL],
        [billB, orderB, B_TOTAL],
      ] as const) {
        await prisma.bill.create({
          data: {
            id: billId,
            tenantId,
            branchId,
            orderId,
            channel: 'DELIVERY',
            status: 'PAYMENT_REQUESTED',
            subtotalCents: total,
            totalCents: total,
            paidCents: 0,
          },
        });
      }
      const ticket = (
        orderId: string,
        total: number,
        extra: Record<string, unknown>,
      ) => ({
        tenantId,
        branchId,
        orderId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
        channel: 'DELIVERY' as const,
        status: 'ACCEPTED' as const,
        customerName: 'Cliente',
        customerPhone: '11999990000',
        itemsSnapshot: [],
        subtotalCents: total,
        totalCents: total,
        menuEtag: 'etag',
        expiresAt: new Date(Date.now() + 60 * 60_000),
        sourceIpHash: 'hash',
        ...extra,
      });
      await prisma.publicOrderTicket.create({
        data: ticket(orderA, A_TOTAL, {
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: A_NOTA,
          cashChangeCents: A_NOTA - A_TOTAL,
        }),
      });
      await prisma.publicOrderTicket.create({
        data: ticket(orderB, B_TOTAL, { paymentIntent: 'PIX_ONLINE' }),
      });
      await prisma.deliveryRun.create({
        data: {
          id: runId,
          tenantId,
          branchId,
          courierId,
          dispatchedAt,
          dispatchedBy: operatorId,
          changeFundCents: FUNDO,
        },
      });
      for (const [id, orderId, seq, total] of [
        [deliveryA, orderA, 1, A_TOTAL],
        [deliveryB, orderB, 2, B_TOTAL],
      ] as const) {
        await prisma.deliveryOrder.create({
          data: {
            id,
            tenantId,
            branchId,
            orderId,
            code: `#D-${randomUUID().slice(0, 4)}`,
            customerName: `Cliente ${seq}`,
            phone: `1199999000${seq}`,
            addressLine: `Rua ${seq}, ${seq}00`,
            neighborhood: 'Centro',
            latitude: -23.52,
            longitude: -46.63,
            items: [{ name: 'Prato', qty: 1 }],
            totalCents: total,
            courierId,
            runId,
            routeSeq: seq,
            distanceMeters: 2_100,
            returnDistanceMeters: seq === 2 ? 2_100 : 0,
            totalTravelMeters: seq === 2 ? 4_200 : null,
            dispatchedAt,
            status: 'DELIVERED',
            arrivedAt: delivered,
            deliveredAt: delivered,
            courierReportedDeliveredAt: delivered,
            version: 1,
          },
        });
      }
      return { runId, courierId, deliveryA, deliveryB, billA, billB };
    });
  }
});
