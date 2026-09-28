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
