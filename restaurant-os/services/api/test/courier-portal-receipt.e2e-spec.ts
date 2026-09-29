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
 * O RECIBO DA CORRIDA NO PORTAL PELO HTTP DE VERDADE (Entregas V3 6.6, FIN06).
 *
 * `AppModule` inteiro: o `ValidationPipe` global, o `CourierLinkGuard` com o
 * link EMITIDO pela Central (sessao real, argon2) e o filtro do 404 uniforme.
 *
 *   - o entregador le o recibo da PROPRIA corrida — a reducao do entregador
 *     (`scope: COURIER`), antes do recolhimento o resumo ao vivo;
 *   - a corrida de OUTRO entregador e 404, e fica fora da lista dele;
 *   - a lista nao aceita filtro vindo do celular (so o cursor);
 *   - o link revogado e o 404 do guard, nas duas rotas.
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
  PUBLIC_STORE_TOKEN_SECRET: '7c'.repeat(32),
  PUBLIC_STORE_ORIGIN: PORTAL_ORIGIN,
  BACKGROUND_JOBS_MODE: 'off',
} as const;

type Session = { authorization: string };

describe('O recibo da corrida no portal pelo HTTP (e2e, Entregas V3 6.6)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const originalEnvironment: Record<string, string | undefined> = {};

  const tenantId = randomUUID();
  const branchId = randomUUID();
  const operatorId = randomUUID();
  const operatorEmail = `recibo.portal.${randomUUID()}@mawall.invalid`;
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

  it('V3-FIN06: o recibo da propria corrida e a reducao do entregador; a de outro entregador e 404 e fica fora da lista; o link revogado e 404', async () => {
    const minha = await seedRun();
    const alheia = await seedRun();
    const token = await issueLink(minha.courierId);

    const recibo = await get(token, `/runs/${minha.runId}/receipt`);
    expect(outcome(recibo)).toMatchObject({
      status: 200,
      body: {
        schema: 2,
        scope: 'COURIER',
        run: { id: minha.runId },
        state: { financial: 'NOT_COLLECTED' },
        current: { source: 'LIVE' },
        remuneration: { paid: 'NOT_TRACKED' },
      },
    });
    // Nada do que a reducao tira: operador, texto do motivo, razao.
    const corpo = JSON.stringify(recibo.body);
    expect(corpo).not.toContain(operatorId);
    expect(corpo).not.toContain('ledgerRefs');
    expect(corpo).not.toContain('paymentIds');

    // A corrida de outro entregador nao existe para este token.
    const outra = await get(token, `/runs/${alheia.runId}/receipt`);
    expect(outra.status).toBe(404);
    expect(corpoDe(outra)).not.toContain(alheia.runId);

    // A lista: so as recolhidas ou fechadas DELE (nenhuma ainda) — e nenhum
    // filtro vem do celular.
    const lista = await get(token, '/runs');
    expect(outcome(lista)).toMatchObject({
      status: 200,
      body: { items: [], hasMore: false, pendingCount: 0 },
    });
    const comFiltro = await get(token, `/runs?courierId=${alheia.courierId}`);
    expect(comFiltro.status).toBe(400);

    // Revogado o link, as duas rotas sao o 404 do guard — o mesmo da vista.
    const revogado = await request(app.getHttpServer())
      .post(`/api/delivery/couriers/${minha.courierId}/link/revoke`)
      .set('Authorization', session.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `revoke-${randomUUID()}`)
      .send({});
    expect(outcome(revogado).status).toBeLessThan(300);
    const vista = await get(token, '');
    expect(vista.status).toBe(404);
    for (const caminho of [`/runs/${minha.runId}/receipt`, '/runs']) {
      const depois = await get(token, caminho);
      expect(depois.status).toBe(404);
      expect(depois.body).toEqual(vista.body);
    }
  });

  // ---------------------------------------------------------------------
  // Apoio
  // ---------------------------------------------------------------------

  function get(runToken: string, suffix: string): Promise<Response> {
    return request(app.getHttpServer())
      .get(`/api/public/v1/run/${runToken}${suffix}`)
      .set('Origin', PORTAL_ORIGIN);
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

  function corpoDe(response: Response): string {
    return JSON.stringify(response.body ?? null);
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
        reason: 'Semear tenant e operadora do e2e do recibo no portal',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Recibo no portal E2E',
            slug: `recibo-portal-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Cantina do Recibo E2E',
            slug: `recibo-portal-e2e-${randomUUID()}`,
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
            key: `recibo-portal-e2e-${randomUUID().slice(0, 8)}`,
            name: 'Central de entregas E2E',
          },
        });
        for (const [key, name] of [
          ['delivery.view', 'Ver entregas'],
          ['delivery.dispatch', 'Despachar entregas'],
          // Revogar o link do entregador (o fim do caso).
          ['delivery.courier.manage', 'Gerenciar entregadores'],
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

  /** Um entregador com uma corrida NA RUA: uma parada em dinheiro. */
  function seedRun() {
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
          changeFundCents: 3_000,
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
      await prisma.deliveryOrder.create({
        data: {
          id: randomUUID(),
          tenantId,
          branchId,
          orderId,
          code: `#D-${randomUUID().slice(0, 4)}`,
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
          paymentMethod: 'CASH',
          version: 1,
        },
      });
      return { courierId, runId };
    });
  }
});
