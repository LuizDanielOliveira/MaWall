import { randomBytes, randomUUID } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../src/auth/auth.service';
import { ChatActionService } from '../src/core-ai/chat-actions/chat-action.service';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';

jest.setTimeout(120_000);

/**
 * A ACAO QUE A SINAPSE PREPARA, CONFIRMADA PELA PORTA HTTP DE VERDADE.
 *
 * `AppModule` inteiro com `AI_MODE=confirm`: guards de autenticacao,
 * permissao e capacidade, o kernel HTTP de idempotencia e os servicos reais
 * de Categoria, Produto e Ficha tecnica sobre um banco descartavel. O
 * provedor de IA nao e chamado: o rascunho entra pelo `ChatActionService`,
 * exatamente como a ferramenta `prepare_create_dish` faz no chat.
 */

const ORIGIN = 'http://localhost:5173';
const TEST_ENVIRONMENT = {
  AI_MODE: 'confirm',
  AI_PROVIDER: 'anthropic',
  ANTHROPIC_API_KEY: 'sk-ant-e2e-nao-usada',
  AI_DAILY_COST_CAP_CENTS: '100',
} as const;

type Session = { authorization: string; userId: string };

describe('Acoes da Sinapse confirmadas por uma pessoa (e2e HTTP)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let actions: ChatActionService;
  const originalEnvironment: Record<string, string | undefined> = {};
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const stationId = randomUUID();
  const riceId = randomUUID();
  const mushroomId = randomUUID();
  let owner: Session;
  let menuOnly: Session;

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
      actions = app.get(ChatActionService);
      await seedTenant();
      owner = await seedRoleUser([
        'report.view',
        'product.view',
        'product.manage',
        'inventory.view',
        'inventory.manage',
      ]);
      menuOnly = await seedRoleUser([
        'report.view',
        'product.view',
        'product.manage',
      ]);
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

  it('confirmar cria insumo novo, categoria, prato e ficha juntos; replay e segundo clique nao duplicam', async () => {
    const actionId = await prepareRisotto(
      owner,
      'Risoto de cogumelos',
      'Manteiga de garrafa',
    );

    const key = `chat-action.${randomUUID()}`;
    const confirmed = await confirm(owner, actionId, key);
    expect(confirmed.status).toBe(201);
    expect(confirmed.body).toMatchObject({
      id: actionId,
      status: 'EXECUTED',
      resultado:
        'Prato "Risoto de cogumelos" criado no cardápio, com a ficha técnica e 1 insumo novo no estoque.',
    });

    // O insumo novo entrou no estoque com custo e a entrada inicial com valor.
    const butter = await inTenant(() =>
      prisma.ingredient.findFirstOrThrow({
        where: { tenantId, branchId, name: 'Manteiga de garrafa' },
        include: { stockMovements: true },
      }),
    );
    expect(butter).toMatchObject({ unit: 'KG', averageCostCents: 4_000 });
    expect(Number(butter.currentStock)).toBe(2);
    expect(Number(butter.minimumStock)).toBe(0.5);
    expect(
      butter.stockMovements.map((movement) => ({
        type: movement.type,
        quantity: Number(movement.quantity),
        totalCostCents: movement.totalCostCents,
      })),
    ).toEqual([{ type: 'MANUAL_IN', quantity: 2, totalCostCents: 8_000 }]);

    const product = await inTenant(() =>
      prisma.product.findFirstOrThrow({
        where: { tenantId, branchId, name: 'Risoto de cogumelos' },
        include: {
          category: true,
          recipe: { include: { items: true } },
        },
      }),
    );
    expect(product).toMatchObject({
      priceCents: 4_990,
      kitchenStationId: stationId,
      category: { name: 'Risotos E2E' },
    });
    expect(
      product.recipe?.items
        .map((item) => [item.ingredientId, Number(item.quantity)])
        .sort(),
    ).toEqual(
      [
        [butter.id, 0.02],
        [mushroomId, 0.1],
        [riceId, 0.15],
      ].sort(),
    );

    // Mesmo recibo: a mesma resposta. Outro clique: o mesmo cartao.
    const replay = await confirm(owner, actionId, key);
    expect(replay.body).toEqual(confirmed.body);
    const again = await confirm(owner, actionId);
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ status: 'EXECUTED' });
    expect(await productCount('Risoto de cogumelos')).toBe(1);

    const audit = await inTenant(() =>
      prisma.auditLog.findFirstOrThrow({
        where: {
          tenantId,
          branchId,
          action: 'ai.chat_action.executed',
          entityId: actionId,
        },
      }),
    );
    expect(audit.userId).toBe(owner.userId);
    expect(audit.metadata).toMatchObject({ viaSinapse: true });
  });

  it('quem nao tem a permissao da acao nao confirma, e nada e criado', async () => {
    const actionId = await prepareRisotto(menuOnly, 'Risoto sem permissao');
    const refused = await confirm(menuOnly, actionId);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain('inventory.manage');
    expect(await productCount('Risoto sem permissao')).toBe(0);
    expect(await statusOf(actionId)).toBe('PROPOSED');
  });

  it('falha no meio desfaz tudo: sem prato pela metade, a acao continua confirmavel', async () => {
    const actionId = await prepareRisotto(
      owner,
      'Risoto pela metade',
      'Manteiga pela metade',
    );
    // O insumo sai do estoque DEPOIS do rascunho: a ficha tecnica e recusada
    // pelo servico da tela, depois que categoria e produto ja foram criados.
    await inTenant(() =>
      prisma.ingredient.updateMany({
        where: { tenantId, branchId, id: mushroomId },
        data: { isActive: false },
      }),
    );
    try {
      const failed = await confirm(owner, actionId);
      expect(failed.status).toBe(400);
      expect(await productCount('Risoto pela metade')).toBe(0);
      // O insumo novo, criado antes da ficha, tambem nao ficou.
      expect(
        await inTenant(() =>
          prisma.ingredient.count({
            where: { tenantId, branchId, name: 'Manteiga pela metade' },
          }),
        ),
      ).toBe(0);
      expect(await statusOf(actionId)).toBe('PROPOSED');
    } finally {
      await inTenant(() =>
        prisma.ingredient.updateMany({
          where: { tenantId, branchId, id: mushroomId },
          data: { isActive: true },
        }),
      );
    }
  });

  it('cancelar fecha o cartao e so quem pediu enxerga a acao', async () => {
    const actionId = await prepareRisotto(owner, 'Risoto cancelado');
    const otherUser = await confirm(menuOnly, actionId);
    expect(otherUser.status).toBe(404);

    const cancelled = await request(app.getHttpServer())
      .post(`/api/assistant/chat/actions/${actionId}/cancel`)
      .set('Authorization', owner.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', `chat-action.${randomUUID()}`)
      .send({});
    expect(cancelled.status).toBe(201);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED' });
    expect((await confirm(owner, actionId)).status).toBe(409);
    expect(await productCount('Risoto cancelado')).toBe(0);
  });

  async function prepareRisotto(
    session: Session,
    name: string,
    newIngredientName?: string,
  ) {
    const conversationId = randomUUID();
    await inTenant(() =>
      prisma.aiChatConversation.create({
        data: {
          id: conversationId,
          tenantId,
          branchId,
          createdByUserId: session.userId,
          initialRequestId: randomUUID(),
          title: name,
        },
      }),
    );
    const prepared = await inTenant(() =>
      actions.prepare(
        {
          tenantId,
          branchId,
          subjectId: session.userId,
          conversationId,
          permissions: ['report.view', 'product.manage', 'inventory.manage'],
          regionalization: {
            locale: 'pt-BR',
            currency: 'BRL',
            timeZone: 'America/Sao_Paulo',
          },
        },
        'prepare_create_dish',
        {
          name,
          priceReais: 49.9,
          category: 'Risotos E2E',
          createCategoryIfMissing: true,
          station: null,
          description: null,
          preparationTimeMinutes: 20,
          ingredients: [
            {
              name: 'arroz arboreo',
              quantity: 150,
              unit: 'g',
              newIngredient: null,
            },
            { name: 'Cogumelo', quantity: 100, unit: 'g', newIngredient: null },
            ...(newIngredientName
              ? [
                  {
                    name: newIngredientName,
                    quantity: 20,
                    unit: 'g',
                    newIngredient: {
                      unit: 'kg',
                      costPerUnitReais: 40,
                      packageQuantity: null,
                      packageUnit: null,
                      packagePriceReais: null,
                      currentStock: 2,
                      minimumStock: 0.5,
                    },
                  },
                ]
              : []),
          ],
        },
      ),
    );
    expect(prepared).toMatchObject({ status: 'pronto_para_confirmar' });
    return prepared.ref.slice('action:'.length);
  }

  function confirm(session: Session, actionId: string, key?: string) {
    return request(app.getHttpServer())
      .post(`/api/assistant/chat/actions/${actionId}/confirm`)
      .set('Authorization', session.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', key ?? `chat-action.${randomUUID()}`)
      .send({});
  }

  function productCount(name: string) {
    return inTenant(() =>
      prisma.product.count({ where: { tenantId, branchId, name } }),
    );
  }

  async function statusOf(actionId: string) {
    const action = await inTenant(() =>
      prisma.aiChatAction.findFirstOrThrow({
        where: { tenantId, branchId, id: actionId },
      }),
    );
    return action.status;
  }

  function inTenant<T>(callback: () => Promise<T>): Promise<T> {
    return tenantContext.runWithTenant(tenantId, callback);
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
        reason:
          'Semear tenant, filial, praca e insumos do e2e das acoes da Sinapse',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Sinapse acoes E2E',
            slug: `sinapse-acoes-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Cozinha das acoes E2E',
            slug: `sinapse-acoes-e2e-${randomUUID()}`,
          },
        });
        await prisma.kitchenStation.create({
          data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
        });
        await prisma.ingredient.create({
          data: {
            id: riceId,
            tenantId,
            branchId,
            name: 'Arroz arbóreo',
            unit: 'KG',
            averageCostCents: 2_000,
          },
        });
        await prisma.ingredient.create({
          data: {
            id: mushroomId,
            tenantId,
            branchId,
            name: 'Cogumelo paris',
            unit: 'KG',
            averageCostCents: 6_000,
          },
        });
      },
    );
  }

  /** Um usuario de verdade com UM papel e so as permissoes pedidas. */
  async function seedRoleUser(keys: readonly string[]): Promise<Session> {
    const id = randomUUID();
    const email = `sinapse.acoes.${id}@mawall.invalid`;
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await argon2.hash(password);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear papel minimo do e2e das acoes da Sinapse',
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
            key: `sinapse-acoes-${randomUUID().slice(0, 8)}`,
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
    return { authorization: `Bearer ${result.accessToken}`, userId: id };
  }
});
