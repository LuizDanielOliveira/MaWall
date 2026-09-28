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
import { courierIncidentIdempotencyKey } from '../src/delivery/delivery-incident';

jest.setTimeout(120_000);

/**
 * A OCORRENCIA NA CENTRAL PELO HTTP DE VERDADE (Entregas V3 4.8).
 *
 * `AppModule` inteiro: o portal com o link EMITIDO pela Central, o
 * `ValidationPipe` global, `JwtAuthGuard`, `PermissionGuard`, o recibo HTTP
 * transacional e o kernel de idempotencia do Recolher. A sessao sai de
 * `AuthService.login` (senha argon2 no banco descartavel), nunca de um token
 * assinado aqui.
 *
 *   - V3-INC01 na Central: o "cliente ausente" do portal chega ao
 *     instantaneo da doca (a pilula, os chips) SEM a nota do motoboy, e a
 *     corrida diz no Recolher que a parada esta presa pela ocorrencia — com o
 *     dinheiro que ela soma no esperado;
 *   - "Mercadoria voltou" (o esperado PROJETADO do 4.5): o numero que a tela
 *     mostrava ANTES da resolucao e recusado (409 `DELIVERY_RUN_SUMMARY_
 *     CHANGED`); o numero projetado pela regra do painel
 *     (`projectedExpectedCashCents`, `run-collect-view.ts`: vendas + fundo +
 *     custodia menos o `incidentOpen[].cashCents` de cada parada que voltou)
 *     recolhe, devolve a parada a fila e fecha a ocorrencia com a custodia
 *     `RETURNED_TO_STORE`.
 */

const PORTAL_ORIGIN = 'https://pedir.mawall.test';
const CENTRAL_ORIGIN = 'http://localhost:5173';
/** A: entregue, R$ 70 em dinheiro. */
const A_TOTAL = 7_000;
/** B: na rua, R$ 50 em dinheiro — o cliente nao atende. */
const B_TOTAL = 5_000;
/** O fundo de troco que saiu com o motoboy. */
const FUNDO = 3_000;

const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
  COURIER_LINK: 'true',
  PUBLIC_STOREFRONT: 'true',
  PUBLIC_STORE_ENABLED: 'true',
  TRUST_PROXY: '127.0.0.1/32',
  PUBLIC_STORE_TOKEN_SECRET: '7c'.repeat(32),
  PUBLIC_STORE_ORIGIN: PORTAL_ORIGIN,
  BACKGROUND_JOBS_MODE: 'off',
} as const;

type Session = { authorization: string };

type CollectBlock = {
  blockers: Array<{ code: string; deliveryId?: string }>;
  expectedCashCents: number | null;
  cashSalesCents: number;
  changeFundCents: number;
  custodyCents: number;
  unknown: Array<{ deliveryId: string }>;
  incidentOpen: Array<{
    deliveryId: string;
    incidentIds: string[];
    cashCents: number;
  }>;
  summaryVersion: string;
};

type RunDto = { id: string; version: number; collect: CollectBlock };

type Overview = {
  stats: { openIncidents: number };
  incidents: Array<Record<string, unknown>>;
  deliveries: Array<{
    id: string;
    attemptEndedAt: string | null;
    routeDurationSec: number | null;
  }>;
  runs: RunDto[];
};

describe('A ocorrencia na Central pelo HTTP (e2e, Entregas V3 4.8)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const originalEnvironment: Record<string, string | undefined> = {};

  const tenantId = randomUUID();
  const branchId = randomUUID();
  const operatorId = randomUUID();
  const operatorEmail = `central.${randomUUID()}@mawall.invalid`;
  // Gerada a cada execucao: nenhuma credencial fica no fonte.
  const operatorPassword = randomBytes(18).toString('base64url');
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

  it('V3-INC01/INC04 na Central: o "cliente ausente" chega ao instantaneo da doca sem a nota, e o Recolher mostra a parada presa com o dinheiro dela; "Mercadoria voltou" com o esperado PROJETADO recolhe e devolve a parada a fila', async () => {
    const f = await seedRun();
    const runToken = await issueLink(f.courierId);
    const nota = 'Portao azul, interfone mudo';
    const relato = await report(runToken, f, {
      intentId: randomUUID().replaceAll('-', ''),
      kind: 'CUSTOMER_ABSENT',
      note: nota,
    });
    expect(outcome(relato)).toMatchObject({
      status: 200,
      body: { command: { outcome: 'applied' } },
    });
    const incidentId = (relato.body as { command: { incidentId: string } })
      .command.incidentId;

    // O INSTANTANEO DA DOCA: a pilula e os chips, sem texto livre (D10).
    const antes = await overview();
    expect(antes.stats.openIncidents).toBe(1);
    expect(antes.incidents).toEqual([
      {
        id: incidentId,
        kind: 'CUSTOMER_ABSENT',
        severity: 'WARNING',
        status: 'OPEN',
        deliveryId: f.deliveryB,
        runId: f.runId,
        createdAt: expect.any(String) as unknown,
        seenAt: null,
        version: expect.any(Number) as unknown,
      },
    ]);
    expect(JSON.stringify(antes)).not.toContain(nota);
    // A tentativa segue: a perna ate o cliente continua no cartao.
    expect(antes.deliveries.find((d) => d.id === f.deliveryB)).toMatchObject({
      attemptEndedAt: null,
    });

    // O RECOLHER: B presa pela ocorrencia, somando os R$ 50 dela no esperado.
    const run = antes.runs.find((item) => item.id === f.runId);
    expect(run).toBeDefined();
    const shown = run as RunDto;
    expect(shown.collect.blockers).toEqual([
      expect.objectContaining({
        code: 'INCIDENT_OPEN',
        deliveryId: f.deliveryB,
      }),
    ]);
    expect(shown.collect.cashSalesCents).toBe(A_TOTAL + B_TOTAL);
    expect(shown.collect.expectedCashCents).toBe(A_TOTAL + B_TOTAL + FUNDO);
    expect(shown.collect.incidentOpen).toEqual([
      {
        deliveryId: f.deliveryB,
        incidentIds: [incidentId],
        cashCents: B_TOTAL,
      },
    ]);

    // "Vi" (D5) pela Central: o instantaneo seguinte diz que alguem abriu.
    const visto = await request(app.getHttpServer())
      .post(`/api/delivery/incidents/${incidentId}/seen`)
      .set('Authorization', session.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `delivery.incident.seen.${randomUUID()}`)
      .send({});
    expect(outcome(visto)).toMatchObject({
      status: 201,
      body: { status: 'IN_REVIEW' },
    });
    const depoisDoVisto = await overview();
    expect(depoisDoVisto.incidents).toEqual([
      expect.objectContaining({
        id: incidentId,
        status: 'IN_REVIEW',
        seenAt: expect.any(String) as unknown,
      }),
    ]);
    const atual = depoisDoVisto.runs.find(
      (item) => item.id === f.runId,
    ) as RunDto;

    const resolutions = [
      { deliveryId: f.deliveryB, outcome: 'GOODS_RETURNED' },
    ];
    // O numero que a tela mostrava ANTES de "Mercadoria voltou": recusado.
    const velho = await collect(f.runId, atual.version, {
      summaryVersion: atual.collect.summaryVersion,
      expectedCashCents: atual.collect.expectedCashCents,
      resolutions,
    });
    expect(outcome(velho)).toMatchObject({
      status: 409,
      body: { code: 'DELIVERY_RUN_SUMMARY_CHANGED' },
    });

    // O PROJETADO pela regra do painel (`projectedExpectedCashCents`).
    const voltou = new Set([f.deliveryB]);
    const projetado =
      atual.collect.cashSalesCents +
      atual.collect.changeFundCents +
      atual.collect.custodyCents -
      atual.collect.incidentOpen
        .filter((line) => voltou.has(line.deliveryId))
        .reduce((total, line) => total + line.cashCents, 0);
    expect(projetado).toBe(A_TOTAL + FUNDO);
    const recolhido = await collect(f.runId, atual.version, {
      summaryVersion: atual.collect.summaryVersion,
      expectedCashCents: projetado,
      resolutions,
    });
    expect(outcome(recolhido)).toMatchObject({
      status: 201,
      body: {
        ok: true,
        runId: f.runId,
        cashCollectedCents: A_TOTAL + FUNDO,
        differenceCents: 0,
      },
    });

    await tenantContext.runWithTenant(tenantId, async () => {
      // A comida voltou: a parada esta de novo na fila, sem corrida.
      expect(
        await prisma.deliveryOrder.findFirstOrThrow({
          where: { tenantId, branchId, id: f.deliveryB },
          select: { status: true, runId: true, attemptEndedAt: true },
        }),
      ).toEqual({ status: 'PENDING', runId: null, attemptEndedAt: null });
      expect(
        await prisma.deliveryIncident.findFirstOrThrow({
          where: { tenantId, branchId, id: incidentId },
          select: {
            status: true,
            resolution: true,
            goodsCustody: true,
            runId: true,
          },
        }),
      ).toEqual({
        status: 'RESOLVED',
        resolution: 'RETURN_TO_STORE',
        goodsCustody: 'RETURNED_TO_STORE',
        runId: f.runId,
      });
    });
    const depois = await overview();
    expect(depois.stats.openIncidents).toBe(0);
    expect(depois.incidents).toEqual([]);
  });

  it('a tentativa encerrada pela loja: o cartao perde a perna ate o cliente e o Recolher recebe a mercadoria sem ocorrencia aberta', async () => {
    const f = await seedRun();
    const runToken = await issueLink(f.courierId);
    const relato = await report(runToken, f, {
      intentId: randomUUID().replaceAll('-', ''),
      kind: 'WRONG_ADDRESS',
    });
    expect(relato.status).toBe(200);
    const incidentId = (relato.body as { command: { incidentId: string } })
      .command.incidentId;
    const detalhe = await request(app.getHttpServer())
      .get(`/api/delivery/incidents/${incidentId}`)
      .set('Authorization', session.authorization)
      .expect(200);
    const volta = await request(app.getHttpServer())
      .post(`/api/delivery/incidents/${incidentId}/resolve`)
      .set('Authorization', session.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `delivery.incident.resolve.${randomUUID()}`)
      .send({
        action: 'RETURN_TO_STORE',
        expectedVersion: (detalhe.body as { incident: { version: number } })
          .incident.version,
      });
    expect(outcome(volta)).toMatchObject({
      status: 201,
      body: { status: 'RESOLVED' },
    });

    const snapshot = await overview();
    // Nenhuma ativa: a volta autorizada fecha a ocorrencia (a custodia segue).
    expect(snapshot.stats.openIncidents).toBe(0);
    const parada = snapshot.deliveries.find((d) => d.id === f.deliveryB);
    expect(parada?.attemptEndedAt).toEqual(expect.any(String));
    // Ninguem vai mais ao cliente: sem duracao da perna ate ele.
    expect(parada?.routeDurationSec).toBeNull();
    const run = snapshot.runs.find((item) => item.id === f.runId) as RunDto;
    expect(run.collect.blockers).toEqual([]);
    expect(run.collect.incidentOpen).toEqual([]);
    expect(run.collect.expectedCashCents).toBe(A_TOTAL + FUNDO);
  });

  // ---------------------------------------------------------------------
  // Apoio
  // ---------------------------------------------------------------------

  async function overview(): Promise<Overview> {
    const response = await request(app.getHttpServer())
      .get('/api/delivery/overview')
      .set('Authorization', session.authorization);
    expect(outcome(response)).toMatchObject({ status: 200 });
    return response.body as Overview;
  }

  /** "Tive um problema" pelo portal: chave da intencao, origem do portal. */
  function report(
    runToken: string,
    f: { runId: string; deliveryB: string },
    body: Record<string, unknown> & { intentId: string },
  ): Promise<Response> {
    const key = courierIncidentIdempotencyKey({
      runId: f.runId,
      deliveryId: f.deliveryB,
      attempt: 1,
      intentId: body.intentId,
    });
    return request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${f.deliveryB}/incidents`)
      .set('Origin', PORTAL_ORIGIN)
      .set('Idempotency-Key', key)
      .send({ runId: f.runId, attempt: 1, ...body });
  }

  /**
   * O POST como `api.deliveryRunCollect` o faz: `Origin` do painel,
   * `If-Match` com a versao entre aspas e a chave do gesto.
   */
  function collect(
    runId: string,
    version: number,
    body: Record<string, unknown>,
  ): Promise<Response> {
    return request(app.getHttpServer())
      .post(`/api/delivery/runs/${runId}/collect`)
      .set('Authorization', session.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `delivery.run.collect.${runId}.${randomUUID()}`)
      .set('If-Match', `"${version}"`)
      .send(body);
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

  /** Tenant, filial, operadora com senha real, o papel da Central e o caixa. */
  async function seedBranch() {
    const passwordHash = await argon2.hash(operatorPassword);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear tenant, operadora e caixa do e2e da Central (4.8)',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Central das Ocorrencias E2E',
            slug: `central-ocorrencias-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Cantina da Central E2E',
            slug: `central-ocorrencias-e2e-${randomUUID()}`,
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
            key: `central-ocorrencias-e2e-${randomUUID().slice(0, 8)}`,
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
      },
    );
  }

  /**
   * A corrida (fundo de R$ 30): A ja ENTREGUE pelo relato do motoboy, R$ 70
   * em dinheiro; B ainda NA RUA (tentativa 1), R$ 50 em dinheiro.
   */
  function seedRun() {
    return tenantContext.runWithTenant(tenantId, async () => {
      const courierId = randomUUID();
      const runId = randomUUID();
      const dispatchedAt = new Date(Date.now() - 30 * 60_000);
      const deliveredAt = new Date(Date.now() - 10 * 60_000);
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
          changeFundCents: FUNDO,
        },
      });
      const ids: Record<'A' | 'B', string> = {
        A: randomUUID(),
        B: randomUUID(),
      };
      for (const [name, seq, total] of [
        ['A', 1, A_TOTAL],
        ['B', 2, B_TOTAL],
      ] as const) {
        const orderId = randomUUID();
        await prisma.order.create({
          data: {
            id: orderId,
            tenantId,
            branchId,
            code: `DLV-${randomUUID().slice(0, 8)}`,
            channel: 'DELIVERY',
            origin: 'INTERNAL',
            status: name === 'A' ? 'DELIVERED' : 'READY',
            createdBy: operatorId,
            subtotalCents: total,
            totalCents: total,
          },
        });
        await prisma.bill.create({
          data: {
            id: randomUUID(),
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
        await prisma.deliveryOrder.create({
          data: {
            id: ids[name],
            tenantId,
            branchId,
            orderId,
            code: `#D-${randomUUID().slice(0, 4)}`,
            customerName: `Cliente ${name}`,
            addressLine: `Rua ${name}, ${seq}00`,
            latitude: -23.52,
            longitude: -46.63,
            items: [{ name: 'Prato', qty: 1 }],
            totalCents: total,
            courierId,
            runId,
            attemptNo: 1,
            routeSeq: seq,
            distanceMeters: 2_100,
            returnDistanceMeters: 2_100,
            routeDurationSec: 600,
            routeSource: 'osrm',
            dispatchedAt,
            paymentStatus: 'PENDING',
            paymentMethod: 'CASH',
            version: 1,
            ...(name === 'A'
              ? {
                  status: 'DELIVERED' as const,
                  deliveredAt,
                  courierReportedDeliveredAt: deliveredAt,
                }
              : { status: 'DISPATCHED' as const }),
          },
        });
      }
      return {
        courierId,
        runId,
        deliveryA: ids.A,
        deliveryB: ids.B,
      };
    });
  }
});
