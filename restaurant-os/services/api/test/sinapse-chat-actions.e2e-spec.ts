import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import corpus from '../src/core-ai/evals/fixtures/chat-actions-v1.json';
import { COMPARISON_WRITE_PERMISSIONS } from '../src/core-ai/chat-actions/dish-comparison';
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
import { ProductsService } from '../src/products/products.service';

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
  const corpusProductId = randomUUID();
  const corpusResults: Array<Record<string, unknown>> = [];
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
        'settings.manage',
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
      const output = resolve(
        '../../artifacts/agency-evolution/ia/actions-corpus.json',
      );
      mkdirSync(dirname(output), { recursive: true });
      const latencies = corpusResults
        .map((row) => Number(row.durationMs))
        .sort((a, b) => a - b);
      writeFileSync(
        output,
        JSON.stringify(
          {
            version: corpus.version,
            provider: 'none',
            fixture: 'PostgreSQL descartável + AppModule e serviços reais',
            rubric: corpus.rubric,
            expectedCases: corpus.cases.length,
            executedCases: corpusResults.length,
            passed: corpusResults.filter((row) => row.status === 'passed')
              .length,
            failed: corpusResults.filter((row) => row.status === 'failed')
              .length,
            p50Ms: latencies[Math.ceil(latencies.length * 0.5) - 1] ?? null,
            p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null,
            cases: corpusResults,
          },
          null,
          2,
        ),
      );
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

  it.each(corpus.cases)('corpus versionado: $id', async (testCase) => {
    const start = performance.now();
    let passed = false;
    try {
      const before = await businessCounts();
      const conversationId = await conversation(owner);
      const result = await inTenant(() =>
        actions.prepare(
          context(owner, conversationId),
          testCase.tool,
          testCase.input,
        ),
      );
      expect(result.status).toBe(testCase.status);
      if (testCase.payload) {
        const draft = await inTenant(() =>
          prisma.aiChatAction.findFirstOrThrow({
            where: {
              tenantId,
              branchId,
              id: result.ref.slice('action:'.length),
            },
          }),
        );
        expect(draft.payload).toMatchObject(testCase.payload);
        if (testCase.detail)
          expect(
            (draft.preview as Record<string, unknown>).detalhe,
          ).toMatchObject(testCase.detail);
        if (testCase.warning)
          expect(JSON.stringify(draft.preview)).toContain(testCase.warning);
      }
      if (testCase.question)
        expect(JSON.stringify(result)).toContain(testCase.question);
      expect(await businessCounts()).toEqual(before);
      passed = true;
    } finally {
      corpusResults.push({
        id: testCase.id,
        action: testCase.tool,
        status: passed ? 'passed' : 'failed',
        durationMs: Math.round((performance.now() - start) * 1000) / 1000,
        rubric: Object.fromEntries(
          corpus.rubric.map((key) => [
            key,
            passed ? 'passed' : 'inspect-jest-failure',
          ]),
        ),
        providerCostCents: 0,
      });
    }
  });

  it('comparar não grava; PREVIEW não confirma; escolha/retry prepara uma vez e confirmação grava uma vez', async () => {
    const before = await businessCounts();
    const countActions = await inTenant(() =>
      prisma.aiChatAction.count({ where: { tenantId, branchId } }),
    );
    const comparison = await compareVariants('Comparação confirmada');
    expect(await businessCounts()).toEqual(before);
    expect(
      await inTenant(() =>
        prisma.aiChatAction.count({ where: { tenantId, branchId } }),
      ),
    ).toBe(countActions);
    expect((await confirm(owner, comparison.card.id)).status).toBe(400);
    const token = comparison.card.comparacao!.snapshotToken;
    const key = `comparison.${randomUUID()}`;
    const selected = await selectComparison(token, 0, key);
    expect(selected.status).toBe(201);
    expect(selected.body).toMatchObject({ status: 'PROPOSED' });
    expect(await businessCounts()).toEqual(before);
    const recovered = await selectComparison(token, 0, key); // Response was lost: same receipt, no second draft.
    expect(recovered.body).toEqual(selected.body);
    expect(
      await inTenant(() =>
        prisma.aiChatAction.count({ where: { tenantId, branchId } }),
      ),
    ).toBe(countActions + 1);
    const confirmations = await Promise.all([
      confirm(owner, (selected.body as { id: string }).id),
      confirm(owner, (selected.body as { id: string }).id),
    ]);
    expect(
      confirmations.map((result) => [
        result.status,
        (result.body as { status: string }).status,
      ]),
    ).toEqual([
      [201, 'EXECUTED'],
      [201, 'EXECUTED'],
    ]);
    expect(await productCount('Comparação confirmada A')).toBe(1);
  });

  it('custo mudado invalida escolha e draft já escolhido, sem criar prato', async () => {
    const comparison = await compareVariants('Comparação vencida por custo');
    const token = comparison.card.comparacao!.snapshotToken;
    const selected = await selectComparison(token, 1);
    expect(selected.status).toBe(201);
    await inTenant(() =>
      prisma.ingredient.updateMany({
        where: { tenantId, branchId, id: riceId },
        data: { averageCostCents: 2100 },
      }),
    );
    try {
      expect((await selectComparison(token, 0)).status).toBe(409);
      expect(
        (await confirm(owner, (selected.body as { id: string }).id)).status,
      ).toBe(409);
      expect(await productCount('Comparação vencida por custo B')).toBe(0);
    } finally {
      await inTenant(() =>
        prisma.ingredient.updateMany({
          where: { tenantId, branchId, id: riceId },
          data: { averageCostCents: 2000 },
        }),
      );
    }
  });

  it('confirmação segura custo até commit contra outra conexão PostgreSQL', async () => {
    const comparison = await compareVariants('Custo protegido');
    const selection = await selectComparison(
      comparison.card.comparacao!.snapshotToken,
      0,
    );
    expect(selection.status).toBe(201);
    const products = app.get(ProductsService);
    const create = products.create.bind(products);
    let release!: () => void;
    let entered!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reached = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const spy = jest
      .spyOn(products, 'create')
      .mockImplementationOnce(async (...args) => {
        entered();
        await barrier;
        return create(...args);
      });
    const confirmation = confirm(
      owner,
      (selection.body as { id: string }).id,
    ).then((response) => response);
    try {
      await Promise.race([
        reached,
        confirmation.then(() => {
          throw new Error(
            'Confirmação terminou sem atingir o ponto protegido.',
          );
        }),
      ]);
      // A separate transaction/connection must time out on the ingredient lock.
      await expect(
        tenantContext.runWithSystemScope(
          {
            name: 'test-fixture',
            owner: 'TenantIsolationTestHarness',
            reason:
              'Configurar lock_timeout na segunda conexão da prova sintética',
          },
          () =>
            prisma.$transaction(async (tx) => {
              await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
              return tx.ingredient.updateMany({
                where: { tenantId, branchId, id: riceId },
                data: { averageCostCents: 9999 },
              });
            }),
        ),
      ).rejects.toThrow(/lock timeout|55P03/);
    } finally {
      release();
      spy.mockRestore();
    }
    expect((await confirmation).status).toBe(201);
    expect(
      await inTenant(() =>
        prisma.ingredient.findFirst({
          where: { tenantId, branchId, id: riceId },
          select: { averageCostCents: true },
        }),
      ),
    ).toMatchObject({ averageCostCents: 2000 });
  });

  it('replay HTTP com a mesma chave não revela custos após revogação de leitura', async () => {
    const reader = await seedRoleUser([
      ...COMPARISON_WRITE_PERMISSIONS,
      'settings.manage',
    ]);
    const comparison = await compareVariants('Replay privado', reader);
    const selected = await selectComparison(
      comparison.card.comparacao!.snapshotToken,
      0,
      `selection.${randomUUID()}`,
      reader,
    );
    expect(selected.status).toBe(201);
    const key = `confirm.${randomUUID()}`;
    const id = (selected.body as { id: string }).id;
    expect((await confirm(reader, id, key)).status).toBe(201);
    const roles = await inTenant(() =>
      prisma.userRole.findMany({
        where: { tenantId, userId: reader.userId },
        select: { roleId: true },
      }),
    );
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Revogar leitura durante prova de replay HTTP',
      },
      () =>
        prisma.rolePermission.deleteMany({
          where: {
            roleId: { in: roles.map((role) => role.roleId) },
            permission: { key: 'inventory.view' },
          },
        }),
    );
    expect((await confirm(reader, id, key)).status).toBe(403);
    expect((await confirm(reader, id)).status).toBe(403);
    expect(await productCount('Replay privado A')).toBe(1);
  });

  it('duas confirmações concorrentes convergem ao mesmo efeito', async () => {
    const actionId = await prepareRisotto(owner, 'Concorrência confirmada');
    const results = await Promise.all([
      confirm(owner, actionId),
      confirm(owner, actionId),
    ]);
    expect(results.map((result) => result.status)).toEqual([201, 201]);
    expect(
      results.map((result) => (result.body as { status: string }).status),
    ).toEqual(['EXECUTED', 'EXECUTED']);
    expect(await productCount('Concorrência confirmada')).toBe(1);
  });

  it('rascunho expirado e permissão revogada não produzem efeito', async () => {
    const expired = await prepareRisotto(owner, 'Expirado sem efeito');
    await inTenant(() =>
      prisma.aiChatAction.updateMany({
        where: { tenantId, branchId, id: expired },
        data: { expiresAt: new Date(0) },
      }),
    );
    expect((await confirm(owner, expired)).status).toBe(409);
    const revokedUser = await seedRoleUser([
      'report.view',
      'product.manage',
      'inventory.manage',
    ]);
    const revoked = await prepareRisotto(revokedUser, 'Revogado sem efeito');
    await inTenant(() =>
      prisma.user.updateMany({
        where: { tenantId, id: revokedUser.userId },
        data: { authVersion: { increment: 1 } },
      }),
    );
    expect((await confirm(revokedUser, revoked)).status).toBe(401);
    expect(await productCount('Expirado sem efeito')).toBe(0);
    expect(await productCount('Revogado sem efeito')).toBe(0);
  });

  it('settings e alteração usam serviços oficiais; origem modificada exige nova proposta', async () => {
    const conversationId = await conversation(owner);
    const prepare = (tool: string, input: Record<string, unknown>) =>
      inTenant(() =>
        actions.prepare(context(owner, conversationId), tool, input),
      );
    const setting = await prepare('prepare_settings_change', {
      changes: [{ setting: 'serviceFeePercent', value: '11' }],
    });
    await inTenant(() =>
      prisma.branchSettings.updateMany({
        where: { tenantId, branchId },
        data: { serviceFeePercent: 9 },
      }),
    );
    expect(
      (await confirm(owner, setting.ref.slice('action:'.length))).status,
    ).toBe(409);
    const fresh = await prepare('prepare_settings_change', {
      changes: [{ setting: 'serviceFeePercent', value: '11' }],
    });
    expect(
      (await confirm(owner, fresh.ref.slice('action:'.length))).status,
    ).toBe(201);
    expect(
      await inTenant(() =>
        prisma.branchSettings.findFirst({
          where: { tenantId, branchId },
          select: { serviceFeePercent: true },
        }),
      ),
    ).toMatchObject({ serviceFeePercent: 11 });
    const input = {
      dish: 'Produto corpus',
      newName: null,
      priceReais: 19.99,
      description: null,
      available: null,
      category: null,
      station: null,
    };
    const update = await prepare('prepare_update_dish', input);
    await inTenant(() =>
      prisma.product.updateMany({
        where: { tenantId, branchId, id: corpusProductId },
        data: { priceCents: 1200 },
      }),
    );
    expect(
      (await confirm(owner, update.ref.slice('action:'.length))).status,
    ).toBe(409);
    const freshUpdate = await prepare('prepare_update_dish', input);
    expect(
      (await confirm(owner, freshUpdate.ref.slice('action:'.length))).status,
    ).toBe(201);
    expect(
      await inTenant(() =>
        prisma.product.findFirst({
          where: { tenantId, branchId, id: corpusProductId },
          select: { priceCents: true },
        }),
      ),
    ).toMatchObject({ priceCents: 1999 });
  });

  it('filial sem settings não é inicializada por leitura ou preparação da IA', async () => {
    const freshBranchId = randomUUID();
    await inTenant(() =>
      prisma.branch.create({
        data: {
          id: freshBranchId,
          tenantId,
          name: 'Filial vazia sintética',
          slug: `empty-${freshBranchId}`,
        },
      }),
    );
    const proposal = await inTenant(() =>
      actions.prepare(
        { ...context(owner, randomUUID()), branchId: freshBranchId },
        'prepare_settings_change',
        { changes: [{ setting: 'serviceFeePercent', value: '12' }] },
      ),
    );
    expect(proposal.status).toBe('faltam_dados');
    expect(
      await inTenant(() =>
        actions.readSettings(tenantId, freshBranchId, owner.userId),
      ),
    ).toMatchObject({ configuracoes: [] });
    expect(
      await inTenant(() =>
        prisma.branchSettings.count({
          where: { tenantId, branchId: freshBranchId },
        }),
      ),
    ).toBe(0);
    expect(
      await inTenant(() =>
        prisma.aiChatAction.count({
          where: { tenantId, branchId: freshBranchId },
        }),
      ),
    ).toBe(0);
  });

  function context(session: Session, conversationId: string) {
    return {
      tenantId,
      branchId,
      subjectId: session.userId,
      conversationId,
      permissions: [...COMPARISON_WRITE_PERMISSIONS, 'settings.manage'],
      regionalization: {
        locale: 'pt-BR',
        currency: 'BRL',
        timeZone: 'America/Sao_Paulo',
      },
    };
  }
  async function conversation(session: Session) {
    return (
      await inTenant(() =>
        prisma.aiChatConversation.create({
          data: {
            tenantId,
            branchId,
            createdByUserId: session.userId,
            initialRequestId: randomUUID(),
            title: 'Corpus sintético',
          },
        }),
      )
    ).id;
  }
  async function compareVariants(name: string, session = owner) {
    const id = await conversation(session);
    return inTenant(() =>
      actions.compareDishes(context(session, id), {
        variantes: ['A', 'B'].map((suffix, i) => ({
          name: `${name} ${suffix}`,
          priceReais: 20 + i * 5,
          category: 'Corpus',
          station: 'Cozinha',
          ingredients: [
            { name: 'Arroz arbóreo', quantity: 100 + i * 50, unit: 'g' },
          ],
        })),
      }),
    );
  }
  function selectComparison(
    snapshotToken: string,
    indice: number,
    key = `comparison.${randomUUID()}`,
    session = owner,
  ) {
    return request(app.getHttpServer())
      .post('/api/assistant/chat/dish-comparisons/select')
      .set('Authorization', session.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', key)
      .send({ snapshotToken, indice });
  }
  function businessCounts() {
    return inTenant(async () => ({
      products: await prisma.product.count({ where: { tenantId, branchId } }),
      ingredients: await prisma.ingredient.count({
        where: { tenantId, branchId },
      }),
      categories: await prisma.category.count({
        where: { tenantId, branchId },
      }),
      recipes: await prisma.recipe.count({ where: { tenantId, branchId } }),
      settings: await prisma.branchSettings.findFirst({
        where: { tenantId, branchId },
        select: { serviceFeePercent: true },
      }),
    }));
  }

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
        const category = await prisma.category.create({
          data: { tenantId, branchId, name: 'Corpus' },
        });
        await prisma.product.create({
          data: {
            id: corpusProductId,
            tenantId,
            branchId,
            name: 'Produto corpus',
            priceCents: 1000,
            categoryId: category.id,
            kitchenStationId: stationId,
          },
        });
        await prisma.branchSettings.create({
          data: { tenantId, branchId, serviceFeePercent: 10 },
        });
        for (const name of [
          'Tomate italiano',
          'Tomate cereja',
          'Queijo sem custo',
        ])
          await prisma.ingredient.create({
            data: {
              tenantId,
              branchId,
              name,
              unit: 'KG',
              averageCostCents: name.startsWith('Queijo') ? 0 : 1000,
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
