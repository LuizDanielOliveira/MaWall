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
 * A CONFIGURACAO DA SINAPSE CHEGADA PELA PORTA HTTP DE VERDADE (Entregas V3,
 * subpasso 8.3, V3-AI09).
 *
 * `AppModule` inteiro: `CsrfOriginGuard`, `JwtAuthGuard`, `PermissionGuard`,
 * `ReleaseCapabilityGuard`, o kernel HTTP de idempotencia e o
 * `ValidationPipe`. A SESSAO NAO E FORJADA: cada usuario tem senha argon2 no
 * banco descartavel e a credencial sai de `AuthService.login` (ver o
 * cabecalho de `delivery-run-receipt.e2e-spec.ts` para por que nao a rota de
 * login). Nada e assinado aqui.
 *
 * O teto do ambiente e ASSIST; o tenant desta suite NAO liberou a chave
 * `SINAPSE_ARRIVAL_ASSIST_ENABLED` — entao pedir ASSIST e 400 nomeando o
 * tenant (PD6).
 */

const ORIGIN = 'http://localhost:5173';
const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
  SINAPSE_ARRIVAL_MODE: 'ASSIST',
} as const;

type Session = { authorization: string };

describe('Configuracao da Sinapse Chegada (e2e HTTP)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const originalEnvironment: Record<string, string | undefined> = {};
  const tenantId = randomUUID();
  const branchId = randomUUID();
  let manager: Session;
  let viewer: Session;
  let fleet: Session;
  const courierId = randomUUID();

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
      manager = await seedRoleUser(['delivery.view', 'delivery.config.manage']);
      viewer = await seedRoleUser(['delivery.view']);
      fleet = await seedRoleUser(['delivery.view', 'delivery.courier.manage']);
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

  it('GET: padroes sem linha, revisao 0, o ASSIST limitado pelo tenant', async () => {
    const response = await read(viewer).expect(200);
    expect(response.body).toMatchObject({
      revision: 0,
      source: 'DEFAULT',
      mode: {
        effective: 'OBSERVE',
        env: 'ASSIST',
        tenantAssist: false,
        branch: 'OBSERVE',
        ceiling: 'OBSERVE',
        ceilingLimitedBy: 'TENANT',
      },
      rules: { serviceSec: 180, waitAtStoreForReadyMaxSec: 900 },
    });
  });

  it('PUT sem delivery.config.manage e 403; sem If-Match e 428; sem Idempotency-Key e recusado; fora da faixa e 400 — nada gravado', async () => {
    expect((await put(viewer, '"0"', { serviceSec: 240 })).status).toBe(403);
    expect((await put(manager, undefined, { serviceSec: 240 })).status).toBe(
      428,
    );
    const noKey = await request(app.getHttpServer())
      .put('/api/delivery/sinapse/config')
      .set('Authorization', manager.authorization)
      .set('Origin', ORIGIN)
      .set('If-Match', '"0"')
      .send({ serviceSec: 240 });
    expect(noKey.status).toBe(400);
    expect(JSON.stringify(noKey.body)).toContain('Idempotency-Key');
    expect((await put(manager, '"0"', { serviceSec: 5 })).status).toBe(400);
    expect(
      (await put(manager, '"0"', { mode: 'AUTO', reason: 'nunca' })).status,
    ).toBe(400);
    expect(await rows()).toBe(0);
  });

  it('PUT com If-Match "0" cria (revisao 1); o replay da mesma chave devolve a mesma resposta; revisao velha e 412; ASSIST acima do teto do tenant e 400', async () => {
    const key = `sinapse.config.${randomUUID()}`;
    const first = await put(
      manager,
      '"0"',
      { serviceSec: 240, pickupSlackSec: 60 },
      key,
    );
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      changed: true,
      revision: 1,
      source: 'BRANCH',
      rules: { serviceSec: 240, pickupSlackSec: 60 },
    });
    const replay = await put(
      manager,
      '"0"',
      { serviceSec: 240, pickupSlackSec: 60 },
      key,
    );
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(first.body);
    expect(await rows()).toBe(1);

    const stale = await put(manager, '"0"', { serviceSec: 300 });
    expect(stale.status).toBe(412);
    expect(stale.body).toMatchObject({
      code: 'SINAPSE_CONFIG_STALE',
      currentRevision: 1,
    });

    const above = await put(manager, '"1"', {
      mode: 'ASSIST',
      reason: 'piloto da doca',
    });
    expect(above.status).toBe(400);
    expect(above.body).toMatchObject({
      code: 'SINAPSE_MODE_ABOVE_CEILING',
      limitedBy: 'TENANT',
    });
    const after = await read(viewer).expect(200);
    expect(after.body).toMatchObject({
      revision: 1,
      mode: { branch: 'OBSERVE', effective: 'OBSERVE' },
      rules: { serviceSec: 240 },
    });
  });

  it('8.4 capacidade: PATCH do entregador exige delivery.courier.manage; grava so capacidade (a remuneracao fica igual), a trilha lista so ela, e o plano le o limite novo com a fonte', async () => {
    const before = await courier();
    const refused = await patchCourier(manager, {
      capacityUnits: 8,
      maxStops: 3,
    });
    expect(refused.status).toBe(403);
    expect((await patchCourier(fleet, { capacityUnits: 51 })).status).toBe(400);

    const saved = await patchCourier(fleet, { capacityUnits: 8, maxStops: 3 });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ capacityUnits: 8, maxStops: 3 });
    const after = await courier();
    for (const key of [
      'payModel',
      'payFixedCents',
      'payPerKmCents',
      'payPercentBps',
      'payZoneCents',
    ] as const)
      expect(after[key]).toEqual(before[key]);
    const audit = await tenantContext.runWithTenant(tenantId, () =>
      prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          branchId,
          action: 'courier.updated',
          entityId: courierId,
        },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(audit.metadata).toEqual({ changed: ['capacityUnits', 'maxStops'] });

    const departures = await request(app.getHttpServer())
      .get('/api/delivery/sinapse/departures')
      .set('Authorization', viewer.authorization)
      .expect(200);
    expect(firstRun(departures)).toMatchObject({
      courierId,
      capacity: {
        unit: 'ITEMS_APPROX',
        load: 2,
        limit: 8,
        limitSource: 'COURIER',
        maxStops: 3,
      },
    });

    // `null` volta a herdar: o padrao da filial (revisao 1, 6 itens).
    const cleared = await patchCourier(fleet, { capacityUnits: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ capacityUnits: null, maxStops: 3 });
    const again = await request(app.getHttpServer())
      .get('/api/delivery/sinapse/departures')
      .set('Authorization', viewer.authorization)
      .expect(200);
    expect(firstRun(again).capacity).toMatchObject({
      limit: 6,
      limitSource: 'BRANCH',
    });
  });

  it('8.5 qualidade: ler e delivery.view; criar e mudar exigem delivery.config.manage, Idempotency-Key e If-Match; replay igual; 412 velho; marca normalizada; alvo de outra filial recusado', async () => {
    const pizzas = await seedCategory(branchId, 'Pizzas E2E');
    const otherBranch = randomUUID();
    const alheia = await seedCategory(otherBranch, 'Da outra filial', true);

    const empty = await request(app.getHttpServer())
      .get('/api/delivery/sinapse/quality')
      .set('Authorization', viewer.authorization)
      .expect(200);
    const emptyBody = empty.body as {
      packaging: unknown[];
      rules: unknown[];
      targets: { categories: Array<{ id: string; name: string }> };
    };
    expect(emptyBody.packaging).toEqual([]);
    expect(emptyBody.rules).toEqual([]);
    expect(emptyBody.targets.categories).toContainEqual({
      id: pizzas,
      name: 'Pizzas E2E',
    });
    // So as categorias desta filial.
    expect(emptyBody.targets.categories.some((c) => c.id === alheia)).toBe(
      false,
    );

    const packaging = {
      name: 'Caixa termica',
      maxMinutesAfterReady: 20,
      tags: ['quente'],
      incompatibleTags: ['congelado'],
    };
    expect((await quality('post', 'packaging', viewer, packaging)).status).toBe(
      403,
    );
    const noKey = await request(app.getHttpServer())
      .post('/api/delivery/sinapse/quality/packaging')
      .set('Authorization', manager.authorization)
      .set('Origin', ORIGIN)
      .send(packaging);
    expect(noKey.status).toBe(400);
    expect(JSON.stringify(noKey.body)).toContain('Idempotency-Key');
    const badTag = await quality('post', 'packaging', manager, {
      ...packaging,
      tags: ['60°C'],
    });
    expect(badTag.status).toBe(400);
    expect(badTag.body).toMatchObject({ code: 'SINAPSE_QUALITY_TAG_INVALID' });
    expect(
      (
        await quality('post', 'packaging', manager, {
          ...packaging,
          temperatura: 60,
        })
      ).status,
    ).toBe(400);
    expect(await qualityRows()).toEqual({ packaging: 0, rules: 0 });

    const key = `sinapse.quality.${randomUUID()}`;
    const created = await quality('post', 'packaging', manager, packaging, {
      key,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      changed: true,
      item: {
        name: 'Caixa termica',
        maxMinutesAfterReady: 20,
        tags: ['QUENTE'],
        incompatibleTags: ['CONGELADO'],
        isActive: true,
        revision: 1,
      },
    });
    const replay = await quality('post', 'packaging', manager, packaging, {
      key,
    });
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(created.body);
    expect(await qualityRows()).toEqual({ packaging: 1, rules: 0 });
    const packagingId = (created.body as { item: { id: string } }).item.id;

    const path = `packaging/${packagingId}`;
    expect(
      (await quality('put', path, manager, { maxMinutesAfterReady: 15 }))
        .status,
    ).toBe(428);
    const stale = await quality(
      'put',
      path,
      manager,
      { maxMinutesAfterReady: 15 },
      { ifMatch: '"0"' },
    );
    expect(stale.status).toBe(412);
    expect(stale.body).toMatchObject({
      code: 'SINAPSE_QUALITY_STALE',
      currentRevision: 1,
    });
    const updated = await quality(
      'put',
      path,
      manager,
      { maxMinutesAfterReady: 15 },
      { ifMatch: '"1"' },
    );
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      changed: true,
      item: { maxMinutesAfterReady: 15, revision: 2 },
    });

    expect(
      (
        await quality('post', 'rules', manager, {
          targetType: 'CATEGORY',
          targetId: alheia,
          maxMinutesAfterReady: 10,
        })
      ).body,
    ).toMatchObject({ code: 'SINAPSE_QUALITY_TARGET_NOT_FOUND' });
    expect(
      (
        await quality('post', 'rules', manager, {
          targetType: 'CATEGORY',
          targetId: pizzas,
        })
      ).body,
    ).toMatchObject({ code: 'SINAPSE_QUALITY_RULE_EMPTY' });
    const rule = await quality('post', 'rules', manager, {
      targetType: 'CATEGORY',
      targetId: pizzas,
      packagingProfileId: packagingId,
    });
    expect(rule.status).toBe(201);
    const duplicate = await quality('post', 'rules', manager, {
      targetType: 'CATEGORY',
      targetId: pizzas,
      maxMinutesAfterReady: 30,
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({
      code: 'SINAPSE_QUALITY_RULE_EXISTS',
    });

    const listed = await request(app.getHttpServer())
      .get('/api/delivery/sinapse/quality')
      .set('Authorization', viewer.authorization)
      .expect(200);
    expect(listed.body).toMatchObject({
      packaging: [{ id: packagingId, revision: 2 }],
      rules: [
        {
          targetType: 'CATEGORY',
          targetId: pizzas,
          targetName: 'Pizzas E2E',
          targetMissing: false,
          packagingProfileId: packagingId,
        },
      ],
    });
    expect(await qualityRows()).toEqual({ packaging: 1, rules: 1 });
  });

  it('8.6 roteirizador: MAPBOX sem orcamento e 400; com orcamento grava, e a leitura diz que o AMBIENTE ainda segura (teto por minuto 0, sem token)', async () => {
    const current = await read(viewer).expect(200);
    const revision = (current.body as { revision: number }).revision;
    const noBudget = await put(manager, `"${revision}"`, {
      matrixProvider: 'MAPBOX',
    });
    expect(noBudget.status).toBe(400);
    expect(noBudget.body).toMatchObject({
      code: 'SINAPSE_MATRIX_BUDGET_REQUIRED',
    });
    expect(
      (
        await put(manager, `"${revision}"`, {
          matrixProvider: 'MAPBOX',
          matrixDailyElementBudget: 100_001,
        })
      ).status,
    ).toBe(400);
    const saved = await put(manager, `"${revision}"`, {
      matrixProvider: 'MAPBOX',
      matrixDailyElementBudget: 500,
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      revision: revision + 1,
      rules: { matrixProvider: 'MAPBOX', matrixDailyElementBudget: 500 },
      matrix: {
        status: 'DISABLED',
        disabledBy: 'ENV',
        envElementsPerMinute: 0,
        usedToday: 0,
        profile: 'driving',
      },
    });
    // A doca continua respondendo, com a matriz de sempre e o motivo.
    const departures = await request(app.getHttpServer())
      .get('/api/delivery/sinapse/departures')
      .set('Authorization', viewer.authorization)
      .expect(200);
    const plan = (
      departures.body as {
        plan: { dataQuality: { matrixProvider?: unknown } } | null;
      }
    ).plan;
    expect(plan?.dataQuality.matrixProvider).toMatchObject({
      status: 'DISABLED',
      disabledBy: 'ENV',
    });
  });

  function quality(
    method: 'post' | 'put',
    path: string,
    session: Session,
    body: Record<string, unknown>,
    options: { key?: string; ifMatch?: string } = {},
  ): Promise<Response> {
    const call = request(app.getHttpServer())
      [method](`/api/delivery/sinapse/quality/${path}`)
      .set('Authorization', session.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', options.key ?? `sinapse.quality.${randomUUID()}`);
    if (options.ifMatch !== undefined) call.set('If-Match', options.ifMatch);
    return call.send(body);
  }

  async function qualityRows() {
    return tenantContext.runWithTenant(tenantId, async () => ({
      packaging: await prisma.sinapsePackagingProfile.count({
        where: { tenantId, branchId },
      }),
      rules: await prisma.sinapseQualityRule.count({
        where: { tenantId, branchId },
      }),
    }));
  }

  /** Uma categoria (e, se pedido, a filial dela) no tenant do e2e. */
  async function seedCategory(
    inBranch: string,
    name: string,
    createBranch = false,
  ): Promise<string> {
    return tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear categoria do e2e da qualidade da Sinapse',
      },
      async () => {
        if (createBranch) {
          await prisma.branch.create({
            data: {
              id: inBranch,
              tenantId,
              name: 'Outra filial E2E',
              slug: `sinapse-quality-e2e-${randomUUID()}`,
            },
          });
        }
        const category = await prisma.category.create({
          data: { tenantId, branchId: inBranch, name },
          select: { id: true },
        });
        return category.id;
      },
    );
  }

  /** A primeira corrida do plano da resposta de `departures`, tipada. */
  function firstRun(response: Response): {
    courierId: string;
    capacity: Record<string, unknown> | null;
  } {
    const body = response.body as {
      plan: {
        runs: Array<{
          courierId: string;
          capacity: Record<string, unknown> | null;
        }>;
      } | null;
    };
    expect(body.plan?.runs.length).toBeGreaterThan(0);
    return body.plan!.runs[0];
  }

  function patchCourier(session: Session, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .patch(`/api/delivery/couriers/${courierId}`)
      .set('Authorization', session.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', `courier.update.${randomUUID()}`)
      .send(body);
  }

  function courier() {
    return tenantContext.runWithTenant(tenantId, () =>
      prisma.courier.findFirstOrThrow({
        where: { tenantId, branchId, id: courierId },
      }),
    );
  }

  function read(session: Session) {
    return request(app.getHttpServer())
      .get('/api/delivery/sinapse/config')
      .set('Authorization', session.authorization);
  }

  function put(
    session: Session,
    ifMatch: string | undefined,
    body: Record<string, unknown>,
    key = `sinapse.config.${randomUUID()}`,
  ): Promise<Response> {
    const call = request(app.getHttpServer())
      .put('/api/delivery/sinapse/config')
      .set('Authorization', session.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', key);
    if (ifMatch !== undefined) call.set('If-Match', ifMatch);
    return call.send(body);
  }

  function rows(): Promise<number> {
    return tenantContext.runWithTenant(tenantId, () =>
      prisma.sinapseArrivalBranchConfig.count({
        where: { tenantId, branchId },
      }),
    );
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

  async function seedTenant() {
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear tenant e filial do e2e da configuracao da Sinapse',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Sinapse config E2E',
            slug: `sinapse-config-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Doca da Sinapse E2E',
            slug: `sinapse-config-e2e-${randomUUID()}`,
            latitude: -23.55,
            longitude: -46.63,
          },
        });
        // 8.4: um entregador com remuneracao por km e uma entrega de 2 itens.
        await prisma.courier.create({
          data: {
            id: courierId,
            tenantId,
            branchId,
            name: 'Entregador E2E',
            status: 'AVAILABLE',
            isActive: true,
            payModel: 'PER_KM',
            payPerKmCents: 150,
          },
        });
        await prisma.deliveryOrder.create({
          data: {
            tenantId,
            branchId,
            code: '#E2E-1',
            customerName: 'Cliente sintetico',
            addressLine: 'Rua sintetica, 1',
            latitude: -23.552,
            longitude: -46.632,
            items: [{ name: 'Pizza', qty: 2 }],
            totalCents: 5_000,
            status: 'PENDING',
          },
        });
      },
    );
  }

  /** Um usuario de verdade com UM papel e so as permissoes pedidas. */
  async function seedRoleUser(keys: readonly string[]): Promise<Session> {
    const id = randomUUID();
    const email = `sinapse.${id}@mawall.invalid`;
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await argon2.hash(password);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear papel minimo do e2e da configuracao da Sinapse',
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
            key: `sinapse-papel-${randomUUID().slice(0, 8)}`,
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
});
