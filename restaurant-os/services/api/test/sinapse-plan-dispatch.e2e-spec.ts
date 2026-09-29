import { randomBytes, randomUUID } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../src/auth/auth.service';
import { OutcomeEvaluationRunner } from '../src/core-ai/outcomes/outcome-evaluation.runner';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';

jest.setTimeout(120_000);

/**
 * "DESPACHAR ESTA CORRIDA" PELA PORTA HTTP DE VERDADE (Entregas V3 8.7,
 * V3-AI07/AI08).
 *
 * `AppModule` inteiro: `CsrfOriginGuard`, `JwtAuthGuard`, `PermissionGuard`
 * (TODAS as chaves listadas), `ReleaseCapabilityGuard`, o kernel de
 * idempotencia e o `ValidationPipe`. A sessao sai de `AuthService.login` com
 * senha argon2 no banco descartavel; nada e assinado aqui.
 *
 * O teto do ambiente e ASSIST, o tenant liberou a chave e a filial pede
 * ASSIST: a decisao nasce na doca (`GET /delivery/sinapse/departures`) e o
 * gesto a aplica. Sem roteirizador configurado, as pernas saem em linha reta,
 * rotuladas (`legSource: 'straight'`) — e a aplicacao passa assim mesmo.
 *
 * O RESULTADO (8.8): o ciclo do job `SinapseOutcomeEvaluate` roda com o
 * `OutcomeEvaluationRunner` do proprio `AppModule` (o quarto subciclo
 * injetado de verdade), no escopo de sistema do processador de jobs; o resumo
 * sai de `GET /delivery/sinapse/outcomes/summary`, so agregado.
 */

const ORIGIN = 'http://localhost:5173';
const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
  SINAPSE_ARRIVAL_MODE: 'ASSIST',
} as const;

type Session = { authorization: string };

describe('Despachar a corrida da Sinapse (e2e HTTP)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const originalEnvironment: Record<string, string | undefined> = {};
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const courierId = randomUUID();
  let dispatcher: Session;
  let dispatchOnly: Session;
  let viewer: Session;
  let kitchenOnly: Session;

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
      await seedTenant();
      dispatcher = await seedRoleUser([
        'delivery.view',
        'delivery.assign',
        'delivery.dispatch',
      ]);
      dispatchOnly = await seedRoleUser(['delivery.view', 'delivery.dispatch']);
      viewer = await seedRoleUser(['delivery.view']);
      kitchenOnly = await seedRoleUser(['kitchen.queue.view']);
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

  it('sem Idempotency-Key e recusado; sem delivery.assign e 403; decisao que ninguem viu (OBSERVE) e 409 — nada despachado', async () => {
    const decision = await departures();
    const body = approvedBody(decision);

    const noKey = await request(app.getHttpServer())
      .post(`/api/delivery/sinapse/decisions/${decision.decisionId}/dispatch`)
      .set('Authorization', dispatcher.authorization)
      .set('Origin', ORIGIN)
      .send(body);
    expect(noKey.status).toBe(400);
    expect(JSON.stringify(noKey.body)).toContain('Idempotency-Key');

    expect(
      (await dispatch(dispatchOnly, decision.decisionId, body)).status,
    ).toBe(403);
    expect((await dispatch(viewer, decision.decisionId, body)).status).toBe(
      403,
    );

    const observed = await observeDecision(decision.decisionId);
    const refused = await dispatch(dispatcher, observed, body);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'SINAPSE_DECISION_NOT_SHOWN' });

    // Corpo fora do contrato: parada repetida e 400 do ValidationPipe.
    expect(
      (
        await dispatch(dispatcher, decision.decisionId, {
          ...body,
          stopIds: [body.stopIds[0], body.stopIds[0]],
        })
      ).status,
    ).toBe(400);
    expect(await runs()).toBe(0);
  });

  it('aplica a corrida aprovada; o replay da mesma chave devolve a MESMA resposta e UMA corrida; outra chave e 409', async () => {
    const decision = await departures();
    const body = approvedBody(decision);
    const key = `sinapse.aplicar.${randomUUID()}`;

    const first = await dispatch(dispatcher, decision.decisionId, body, key);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      decisionId: decision.decisionId,
      courierId,
      stops: body.stopIds.map((id, index) => ({
        id,
        sequence: index + 1,
        // Sem roteirizador configurado: a linha reta, rotulada.
        legSource: 'straight',
      })),
    });
    const applied = first.body as { runId: string; planDigest: string };
    expect(applied.planDigest).toMatch(/^[0-9a-f]{64}$/);

    const replay = await dispatch(dispatcher, decision.decisionId, body, key);
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    expect(await runs()).toBe(1);

    const other = await dispatch(dispatcher, decision.decisionId, body);
    expect(other.status).toBe(409);
    expect(await runs()).toBe(1);

    const run = await tenantContext.runWithTenant(tenantId, () =>
      prisma.deliveryRun.findFirstOrThrow({
        where: { tenantId, branchId, id: applied.runId },
      }),
    );
    expect(run).toMatchObject({
      planSource: 'SINAPSE',
      planDecisionId: decision.decisionId,
      planStopIds: body.stopIds,
      planDigest: applied.planDigest,
    });
  });

  it('8.8: o job avalia a corrida aplicada e o resumo da filial e so agregado; sem delivery.view e 403; janela invalida e 400', async () => {
    const decision = await departures();
    const applied = await dispatch(
      dispatcher,
      decision.decisionId,
      approvedBody(decision),
    );
    expect(applied.status).toBe(201);

    // O MESMO handler do job, com o avaliador que o modulo injetou, no escopo
    // de sistema do processador (a decisao precisa ter 2 min).
    const runner = app.get(OutcomeEvaluationRunner);
    const cycle = await tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        reason: 'Ciclo de resultados da Sinapse no e2e (mesmo escopo do job)',
        subject: 'sinapse.outcome.evaluate',
      },
      () => runner.run(new Date(Date.now() + 3 * 60_000)),
    );
    expect(cycle.arrivalOutcomes).toMatchObject({ failedStage: false });
    expect(cycle.arrivalOutcomes?.written).toBeGreaterThanOrEqual(1);

    const summary = await request(app.getHttpServer())
      .get('/api/delivery/sinapse/outcomes/summary')
      .set('Authorization', viewer.authorization)
      .expect(200);
    const body = summary.body as {
      decisions: number;
      followed: Record<string, number>;
      stops: { total: number };
      truncated: boolean;
    };
    expect(body.decisions).toBeGreaterThanOrEqual(1);
    expect(body.followed.APPLIED).toBeGreaterThanOrEqual(1);
    expect(body.truncated).toBe(false);
    // So agregados: nenhum id de decisao nem de parada no corpo.
    const text = JSON.stringify(summary.body);
    expect(text).not.toContain(decision.decisionId);
    for (const id of decision.stopIds) expect(text).not.toContain(id);

    await request(app.getHttpServer())
      .get('/api/delivery/sinapse/outcomes/summary')
      .set('Authorization', kitchenOnly.authorization)
      .expect(403);
    const invalid = await request(app.getHttpServer())
      .get('/api/delivery/sinapse/outcomes/summary?from=ontem')
      .set('Authorization', viewer.authorization)
      .expect(400);
    expect(invalid.body).toMatchObject({
      code: 'SINAPSE_OUTCOME_RANGE_INVALID',
    });
  });

  // -----------------------------------------------------------------------
  // Apoio
  // -----------------------------------------------------------------------

  async function departures(): Promise<{
    decisionId: string;
    planId: string;
    stopIds: string[];
  }> {
    await seedReadyStops(2);
    const response = await request(app.getHttpServer())
      .get('/api/delivery/sinapse/departures')
      .set('Authorization', viewer.authorization)
      .expect(200);
    const body = response.body as {
      suggestion: object;
      decisionId: string;
      plan: { id: string; runs: Array<{ stops: Array<{ id: string }> }> };
    };
    expect(body.suggestion).toMatchObject({
      kind: 'DEPART_NOW',
      courierId,
      applicable: true,
    });
    return {
      decisionId: body.decisionId,
      planId: body.plan.id,
      stopIds: body.plan.runs[0].stops.map((stop) => stop.id),
    };
  }

  function approvedBody(decision: { planId: string; stopIds: string[] }) {
    return { planId: decision.planId, courierId, stopIds: decision.stopIds };
  }

  function dispatch(
    session: Session,
    decisionId: string,
    body: Record<string, unknown>,
    key = `sinapse.aplicar.${randomUUID()}`,
  ): Promise<Response> {
    return request(app.getHttpServer())
      .post(`/api/delivery/sinapse/decisions/${decisionId}/dispatch`)
      .set('Authorization', session.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', key)
      .send(body);
  }

  function runs(): Promise<number> {
    return tenantContext.runWithTenant(tenantId, () =>
      prisma.deliveryRun.count({ where: { tenantId, branchId } }),
    );
  }

  /** Uma copia da decisao, marcada como registrada em OBSERVE. */
  async function observeDecision(decisionId: string): Promise<string> {
    return tenantContext.runWithTenant(tenantId, async () => {
      const row = await prisma.aiDecisionLog.findFirstOrThrow({
        where: { id: decisionId, tenantId, branchId },
      });
      const created = await prisma.aiDecisionLog.create({
        data: {
          tenantId,
          branchId,
          decisionType: row.decisionType,
          decidedBy: row.decidedBy,
          decisionData: {
            ...(row.decisionData as Record<string, unknown>),
            mode: 'OBSERVE',
          },
        },
        select: { id: true },
      });
      return created.id;
    });
  }

  /** Pedidos PRONTOS de verdade (comanda READY com hora): prontidao observada. */
  async function seedReadyStops(count: number) {
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear paradas prontas do e2e da aplicacao da Sinapse',
      },
      async () => {
        // A filial comeca limpa a cada cenario: o que ja saiu fica na rua,
        // entao o entregador volta (Recolher) antes da proxima saida.
        await prisma.deliveryRun.updateMany({
          where: { tenantId, branchId, returnedAt: null },
          data: { returnedAt: new Date(), returnSource: 'COLLECT' },
        });
        await prisma.deliveryOrder.updateMany({
          where: { tenantId, branchId, status: 'DISPATCHED' },
          data: { status: 'DELIVERED', deliveredAt: new Date() },
        });
        await prisma.courier.updateMany({
          where: { id: courierId, tenantId, branchId },
          data: { status: 'AVAILABLE' },
        });
        const station = await prisma.kitchenStation.create({
          data: {
            tenantId,
            branchId,
            name: `Forno ${randomUUID().slice(0, 4)}`,
          },
          select: { id: true },
        });
        const now = Date.now();
        for (let index = 0; index < count; index += 1) {
          const product = await prisma.product.create({
            data: {
              tenantId,
              branchId,
              kitchenStationId: station.id,
              name: 'Pizza',
              priceCents: 5_000,
              preparationTimeMinutes: 10,
            },
            select: { id: true },
          });
          const order = await prisma.order.create({
            data: {
              tenantId,
              branchId,
              channel: 'DELIVERY',
              status: 'READY',
              createdBy: 'e2e-fixture',
              subtotalCents: 5_000,
              totalCents: 5_000,
            },
            select: { id: true },
          });
          await prisma.orderItem.create({
            data: {
              tenantId,
              branchId,
              orderId: order.id,
              productId: product.id,
              kitchenStationId: station.id,
              quantity: 1,
              unitPriceCents: 5_000,
              status: 'READY',
            },
          });
          await prisma.kitchenTicket.create({
            data: {
              tenantId,
              branchId,
              orderId: order.id,
              kitchenStationId: station.id,
              createdAt: new Date(now - 20 * 60_000),
              status: 'READY',
              startedAt: new Date(now - 15 * 60_000),
              readyAt: new Date(now - 3 * 60_000),
            },
          });
          await prisma.deliveryOrder.create({
            data: {
              tenantId,
              branchId,
              orderId: order.id,
              code: `#E2E-${randomUUID().slice(0, 5)}`,
              customerName: 'Cliente sintetico',
              addressLine: 'Rua sintetica, 1',
              latitude: -23.552 + index * 0.004,
              longitude: -46.632,
              items: [{ name: 'Pizza', qty: 1 }],
              totalCents: 5_000,
              status: 'PENDING',
              promisedDeadlineAt: new Date(now + 40 * 60_000),
            },
          });
        }
      },
    );
  }

  async function seedTenant() {
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear tenant e filial do e2e da aplicacao da Sinapse',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Sinapse aplicada E2E',
            slug: `sinapse-aplicada-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Doca da Sinapse aplicada',
            slug: `sinapse-aplicada-e2e-${randomUUID()}`,
            latitude: -23.55,
            longitude: -46.63,
          },
        });
        await prisma.tenantFeatureFlagEvent.create({
          data: {
            tenantId,
            key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED',
            beforeEnabled: false,
            afterEnabled: true,
            revision: 1,
            actorId: 'dono-e2e',
            reason: 'piloto da Sinapse no e2e',
          },
        });
        await prisma.sinapseArrivalBranchConfig.create({
          data: { tenantId, branchId, mode: 'ASSIST' },
        });
        await prisma.courier.create({
          data: {
            id: courierId,
            tenantId,
            branchId,
            name: 'Entregador E2E',
            status: 'AVAILABLE',
            isActive: true,
          },
        });
      },
    );
  }

  async function seedRoleUser(keys: readonly string[]): Promise<Session> {
    const id = randomUUID();
    const email = `sinapse.aplicar.${id}@mawall.invalid`;
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await argon2.hash(password);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear papel minimo do e2e da aplicacao da Sinapse',
      },
      async () => {
        await prisma.user.create({
          data: {
            id,
            tenantId,
            branchId,
            name: `Papel ${keys.join(' + ')}`,
            email,
            passwordHash,
            passwordConfiguredAt: new Date(),
            authVersion: 1,
            status: UserStatus.ACTIVE,
          },
        });
        const role = await prisma.role.create({
          data: {
            tenantId,
            key: `sinapse-aplicar-${randomUUID().slice(0, 8)}`,
            name: `Papel ${keys.join(' + ')}`,
          },
        });
        for (const key of keys) {
          const permission = await prisma.permission.upsert({
            where: { key },
            update: {},
            create: { key, name: key, module: key.split('.')[0] },
          });
          await prisma.rolePermission.create({
            data: { roleId: role.id, permissionId: permission.id },
          });
        }
        await prisma.userRole.create({
          data: { tenantId, userId: id, roleId: role.id },
        });
      },
    );
    const auth = app.get(AuthService);
    const result = await tenantContext.runWithTenant(tenantId, () =>
      auth.login(email, password),
    );
    if (result.mfaRequired) {
      throw new Error('o papel do e2e nao tem segundo fator cadastrado');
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
});
