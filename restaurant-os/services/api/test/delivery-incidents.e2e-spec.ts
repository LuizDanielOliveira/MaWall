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
 * AS OCORRENCIAS PELO HTTP DE VERDADE (Entregas V3 4.5 — INC01, INC06).
 *
 * `AppModule` inteiro: o `ValidationPipe` global, o `CourierLinkGuard` com o
 * link EMITIDO pela Central, o kernel de idempotencia do controller publico e,
 * do outro lado, a Central com `JwtAuthGuard`, `PermissionGuard` e o recibo
 * HTTP transacional (`@RequireTransactionalMutations('delivery')`).
 *
 * A SESSAO NAO E FORJADA: a operadora tem senha argon2 no banco descartavel e
 * a credencial sai de `AuthService.login`, como no e2e do pagamento da porta.
 *
 *   - INC01: "cliente ausente" pelo portal cria a linha com corrida, tentativa
 *     e entregador; `notifiedAt` depois do commit, `seenAt` nulo; a Central
 *     lista; o reenvio da MESMA chave e o recibo, sem segunda linha;
 *   - INC06: "pedir estorno" + ENCAMINHAR ao caixa nao cria RefundIntent,
 *     PaymentReversal, StockMovement, ExternalPaymentRecord nem CashMovement;
 *     o token do motoboy nas rotas da Central e 401; a prova inventada e 409.
 */

const PORTAL_ORIGIN = 'https://pedir.mawall.test';
const CENTRAL_ORIGIN = 'http://localhost:5173';
const TOTAL = 7_000;

const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
  COURIER_LINK: 'true',
  PUBLIC_STOREFRONT: 'true',
  PUBLIC_STORE_ENABLED: 'true',
  TRUST_PROXY: '127.0.0.1/32',
  PUBLIC_STORE_TOKEN_SECRET: '7b'.repeat(32),
  PUBLIC_STORE_ORIGIN: PORTAL_ORIGIN,
  BACKGROUND_JOBS_MODE: 'off',
} as const;

type Session = { authorization: string };

type PortalStop = {
  deliveryId: string;
  attempt: { runId: string | null; no: number } | null;
  incidents: Array<{ id: string; stage: string; intentId: string | null }>;
};

type CommandView = {
  run: { stops: PortalStop[] };
  command: { outcome: string; incidentId?: string };
};

type StaffIncident = {
  id: string;
  status: string;
  seenAt: string | null;
  notifiedAt: string | null;
  deliveryCode: string | null;
  version: number;
};

describe('Ocorrencias da entrega pelo HTTP (e2e, Entregas V3 4.5)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const originalEnvironment: Record<string, string | undefined> = {};

  const tenantId = randomUUID();
  const branchId = randomUUID();
  const operatorId = randomUUID();
  const operatorEmail = `ocorrencia.${randomUUID()}@mawall.invalid`;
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

  it('V3-INC01: "cliente ausente" pelo portal cria a linha com corrida, tentativa e entregador; notificada depois do commit e nao vista; a Central lista; o reenvio da mesma chave e o recibo', async () => {
    const f = await seedStop();
    const runToken = await issueLink(f.courierId);
    const intentId = randomUUID().replaceAll('-', '');
    const nota = 'Interfone mudo';

    const relato = await report(runToken, f, {
      intentId,
      kind: 'CUSTOMER_ABSENT',
      note: nota,
    });
    expect(outcome(relato)).toMatchObject({
      status: 200,
      body: { command: { outcome: 'applied' } },
    });
    const incidentId = (relato.body as CommandView).command.incidentId!;
    expect(incidentId).toEqual(expect.any(String));
    // A faixa no cartao: "Loja avisada" — estado da vista, nao toast.
    expect(stopOf(relato.body as CommandView, f.deliveryId).incidents).toEqual([
      expect.objectContaining({ id: incidentId, intentId, stage: 'NOTIFIED' }),
    ]);
    expect(JSON.stringify(relato.body)).not.toContain(nota);

    await tenantContext.runWithTenant(tenantId, async () => {
      const linha = await prisma.deliveryIncident.findFirstOrThrow({
        where: { tenantId, id: incidentId },
      });
      expect(linha).toMatchObject({
        kind: 'CUSTOMER_ABSENT',
        runId: f.runId,
        attemptNo: 1,
        courierId: f.courierId,
        deliveryId: f.deliveryId,
        seenAt: null,
      });
      expect(linha.notifiedAt).not.toBeNull();
    });

    // A Central lista (JWT real, `delivery.view`).
    const lista = await request(app.getHttpServer())
      .get('/api/delivery/incidents')
      .set('Authorization', session.authorization);
    expect(lista.status).toBe(200);
    const items = (lista.body as { items: StaffIncident[] }).items;
    expect(items).toEqual([
      expect.objectContaining({
        id: incidentId,
        status: 'OPEN',
        seenAt: null,
        notifiedAt: expect.any(String) as unknown,
        deliveryCode: f.code,
      }),
    ]);

    // O reenvio da MESMA intencao (timeout do celular) e o recibo.
    const reenvio = await report(runToken, f, {
      intentId,
      kind: 'CUSTOMER_ABSENT',
      note: nota,
    });
    expect(outcome(reenvio)).toMatchObject({
      status: 200,
      body: { command: { outcome: 'replayed', incidentId } },
    });
    await tenantContext.runWithTenant(tenantId, async () => {
      expect(
        await prisma.deliveryIncident.count({
          where: { tenantId, deliveryId: f.deliveryId },
        }),
      ).toBe(1);
    });

    // "Vi" (D5): a Central abriu; a vista do portal passa a "Em analise".
    const visto = await request(app.getHttpServer())
      .post(`/api/delivery/incidents/${incidentId}/seen`)
      .set('Authorization', session.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `delivery.incident.seen.${randomUUID()}`)
      .send({});
    expect(outcome(visto)).toMatchObject({
      status: 201,
      body: { ok: true, incidentId, status: 'IN_REVIEW' },
    });
    const portal = await request(app.getHttpServer()).get(
      `/api/public/v1/run/${runToken}`,
    );
    expect(
      stopOf(portal.body as CommandView, f.deliveryId).incidents[0].stage,
    ).toBe('SEEN');
  });

  it('V3-INC06: "pedir estorno" + ENCAMINHAR ao caixa nao move dinheiro nem estoque; o token do motoboy na Central e 401; a prova inventada e 409 e a valida fecha', async () => {
    const f = await seedStop();
    const runToken = await issueLink(f.courierId);
    const relato = await report(runToken, f, {
      intentId: randomUUID().replaceAll('-', ''),
      kind: 'ORDER_PROBLEM',
      reasonCode: 'DAMAGED',
      requestedAction: 'REFUND',
    });
    expect(relato.status).toBe(200);
    const incidentId = (relato.body as CommandView).command.incidentId!;

    // O token do link do motoboy NAO abre a Central: 401 em toda rota dela.
    // Um pedido por vez: o supertest abre e fecha o servidor a cada um.
    for (const call of [
      () =>
        request(app.getHttpServer())
          .get('/api/delivery/incidents')
          .set('Authorization', `Bearer ${runToken}`),
      () =>
        request(app.getHttpServer())
          .get(`/api/delivery/incidents/${incidentId}`)
          .set('Authorization', `Bearer ${runToken}`),
      () =>
        request(app.getHttpServer())
          .post(`/api/delivery/incidents/${incidentId}/resolve`)
          .set('Authorization', `Bearer ${runToken}`)
          .set('Origin', CENTRAL_ORIGIN)
          .set('Idempotency-Key', `delivery.incident.resolve.${randomUUID()}`)
          .send({ action: 'NO_ACTION', expectedVersion: 1 }),
    ]) {
      expect((await call()).status).toBe(401);
    }

    const detalhe = await request(app.getHttpServer())
      .get(`/api/delivery/incidents/${incidentId}`)
      .set('Authorization', session.authorization);
    expect(detalhe.status).toBe(200);
    const versao = (detalhe.body as { incident: StaffIncident }).incident
      .version;
    const encaminhada = await resolve(incidentId, {
      action: 'ROUTE',
      routeTo: 'BILLS',
      expectedVersion: versao,
    });
    expect(outcome(encaminhada)).toMatchObject({
      status: 201,
      body: { ok: true, incidentId, status: 'ROUTED' },
    });
    // A resposta diz so id, estado e versao — nada de texto.
    expect(Object.keys(encaminhada.body as object).sort()).toEqual([
      'incidentId',
      'ok',
      'status',
      'version',
    ]);

    await tenantContext.runWithTenant(tenantId, async () => {
      const where = { where: { tenantId } };
      expect({
        refundIntent: await prisma.refundIntent.count(where),
        paymentReversal: await prisma.paymentReversal.count(where),
        stockMovement: await prisma.stockMovement.count(where),
        externalPaymentRecord: await prisma.externalPaymentRecord.count(where),
        cashMovement: await prisma.cashMovement.count(where),
      }).toEqual({
        refundIntent: 0,
        paymentReversal: 0,
        stockMovement: 0,
        externalPaymentRecord: 0,
        cashMovement: 0,
      });
    });

    // A PROVA inventada e recusada; a do dono (o estorno desta entrega,
    // depois da ocorrencia) fecha.
    const inventada = await resolve(incidentId, {
      action: 'CLOSE_WITH_EVIDENCE',
      evidence: { type: 'refundIntent', id: randomUUID() },
      expectedVersion: (encaminhada.body as { version: number }).version,
    });
    expect(outcome(inventada)).toMatchObject({
      status: 409,
      body: { code: 'DELIVERY_INCIDENT_EVIDENCE_REFUSED' },
    });
    const estorno = await tenantContext.runWithTenant(tenantId, async () => {
      const charge = await prisma.paymentCharge.create({
        data: {
          tenantId,
          branchId,
          billId: f.billId,
          amountCents: TOTAL,
          createdBy: operatorId,
        },
        select: { id: true },
      });
      return prisma.refundIntent.create({
        data: {
          tenantId,
          branchId,
          paymentChargeId: charge.id,
          deliveryOrderId: f.deliveryId,
          commandId: randomUUID(),
          reason: 'Estorno do caixa',
          amountCents: TOTAL,
          provider: 'pagseguro',
          createdBy: operatorId,
        },
        select: { id: true },
      });
    });
    const fechada = await resolve(incidentId, {
      action: 'CLOSE_WITH_EVIDENCE',
      evidence: { type: 'refundIntent', id: estorno.id },
      expectedVersion: (encaminhada.body as { version: number }).version,
    });
    expect(outcome(fechada)).toMatchObject({
      status: 201,
      body: { ok: true, incidentId, status: 'RESOLVED' },
    });
  });

  // ---------------------------------------------------------------------
  // Apoio
  // ---------------------------------------------------------------------

  /** "Tive um problema" pelo portal: chave da intencao, origem do portal. */
  function report(
    runToken: string,
    f: { runId: string; deliveryId: string },
    body: Record<string, unknown> & { intentId: string },
  ): Promise<Response> {
    const key = courierIncidentIdempotencyKey({
      runId: f.runId,
      deliveryId: f.deliveryId,
      attempt: 1,
      intentId: body.intentId,
    });
    return request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${f.deliveryId}/incidents`)
      .set('Origin', PORTAL_ORIGIN)
      .set('Idempotency-Key', key)
      .send({ runId: f.runId, attempt: 1, ...body });
  }

  function resolve(incidentId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/api/delivery/incidents/${incidentId}/resolve`)
      .set('Authorization', session.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `delivery.incident.resolve.${randomUUID()}`)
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

  function stopOf(view: CommandView, deliveryId: string): PortalStop {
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

  /** Tenant, filial, operadora com senha real e o papel minimo da Central. */
  async function seedBranch() {
    const passwordHash = await argon2.hash(operatorPassword);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear tenant e operadora do e2e das ocorrencias',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Ocorrencias E2E',
            slug: `ocorrencias-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Cantina das Ocorrencias E2E',
            slug: `ocorrencias-e2e-${randomUUID()}`,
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
            key: `ocorrencias-e2e-${randomUUID().slice(0, 8)}`,
            name: 'Central de entregas E2E',
          },
        });
        for (const [key, name] of [
          ['delivery.view', 'Ver entregas'],
          ['delivery.dispatch', 'Despachar entregas'],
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
      },
    );
  }

  /** Uma parada NA RUA (tentativa 1) com pedido, conta e corrida. */
  function seedStop() {
    return tenantContext.runWithTenant(tenantId, async () => {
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
          createdBy: operatorId,
          subtotalCents: TOTAL,
          totalCents: TOTAL,
        },
      });
      const billId = randomUUID();
      await prisma.bill.create({
        data: {
          id: billId,
          tenantId,
          branchId,
          orderId,
          channel: 'DELIVERY',
          status: 'PAYMENT_REQUESTED',
          subtotalCents: TOTAL,
          totalCents: TOTAL,
          paidCents: 0,
        },
      });
      const deliveryId = randomUUID();
      const code = `#D-${randomUUID().slice(0, 4)}`;
      await prisma.deliveryOrder.create({
        data: {
          id: deliveryId,
          tenantId,
          branchId,
          orderId,
          code,
          customerName: 'Cliente',
          addressLine: 'Rua Um, 100',
          latitude: -23.52,
          longitude: -46.63,
          items: [{ name: 'Prato', qty: 1 }],
          totalCents: TOTAL,
          courierId,
          runId,
          attemptNo: 1,
          routeSeq: 1,
          distanceMeters: 2_100,
          returnDistanceMeters: 2_100,
          dispatchedAt,
          status: 'DISPATCHED',
          paymentStatus: 'PENDING',
          version: 1,
        },
      });
      return { courierId, runId, deliveryId, billId, code };
    });
  }
});
