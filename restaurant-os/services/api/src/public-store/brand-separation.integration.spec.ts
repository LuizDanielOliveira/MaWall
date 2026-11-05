import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BrandSeparationService } from './brand-separation.service';
import { PublicMenuService } from './public-menu.service';

jest.setTimeout(30_000);

/**
 * SEPARAR UMA MARCA CONTRA O BANCO (05/11/2026).
 *
 * O dono exige "nao pode perder nada", e o que poderia perder esta na distancia
 * entre a chamada e a linha: coluna que a copia esquece (ja foi assim com
 * `pricingMode` e o meio a meio), vinculo do iFood que continua no produto antigo,
 * ficha que baixa do estoque errado. Nada disso aparece com dublê de Prisma.
 */
describe('separar uma marca contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let service: BrandSeparationService;
  let tenantId: string;
  let branchId: string;
  let domId: string;
  let saborId: string;
  let pizzas: string;
  let exclusiva: string;
  let calabresa: string;
  let meioAMeio: string;
  let sabores: string;
  let calabresaOpcao: string;
  let mussarela: string;
  let conexaoDom: string;
  let conexaoSabor: string;
  const auditoria: Array<Record<string, unknown>> = [];
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    const audit = {
      create: (input: Record<string, unknown>) => {
        auditoria.push(input);
        return Promise.resolve({});
      },
    } as unknown as AuditLogService;
    const realtime = {
      emitToBranch: () => undefined,
    } as unknown as RealtimeService;
    service = new BrandSeparationService(prisma, audit, realtime);
  });

  beforeEach(async () => {
    auditoria.length = 0;
    tenantId = randomUUID();
    branchId = randomUUID();
    domId = randomUUID();
    saborId = randomUUID();
    pizzas = randomUUID();
    exclusiva = randomUUID();
    calabresa = randomUUID();
    meioAMeio = randomUUID();
    sabores = randomUUID();
    calabresaOpcao = randomUUID();
    mussarela = randomUUID();
    conexaoDom = randomUUID();
    conexaoSabor = randomUUID();
    await harness.createTenant(prismaControl, {
      data: { id: tenantId, name: 'Rede', slug: `rede-${randomUUID()}` },
    });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Caserita',
          slug: `caserita-${randomUUID()}`,
        },
      });
      await prismaControl.brand.createMany({
        data: [
          { ...scope, id: domId, name: 'Dom Vitorio' },
          { ...scope, id: saborId, name: 'Sabor que Vicia' },
        ],
      });
      const estacao = await prismaControl.kitchenStation.create({
        data: { ...scope, name: 'Cozinha' },
      });
      await prismaControl.category.createMany({
        data: [
          // Vende nas tres lojas.
          {
            ...scope,
            id: pizzas,
            name: 'Pizzas',
            sortOrder: 3,
            isFeatured: true,
          },
          // Ja e so da Dom: nao precisa de copia.
          {
            ...scope,
            id: exclusiva,
            name: 'So da Dom',
            mainStoreHidden: true,
          },
        ],
      });
      await prismaControl.categoryBrand.createMany({
        data: [
          { ...scope, categoryId: pizzas, brandId: domId },
          { ...scope, categoryId: pizzas, brandId: saborId },
          { ...scope, categoryId: exclusiva, brandId: domId },
        ],
      });
      await prismaControl.product.createMany({
        data: [
          {
            ...scope,
            id: calabresa,
            categoryId: pizzas,
            kitchenStationId: estacao.id,
            name: 'Calabresa',
            description: 'Da casa',
            imageUrl: 'https://cdn.tld/calabresa.png',
            galleryImageUrls: ['https://cdn.tld/g.png'],
            priceCents: 4_500,
            costCents: 1_200,
            preparationTimeMinutes: 25,
            sortOrder: 7,
            tags: ['picante'],
          },
          {
            ...scope,
            id: meioAMeio,
            categoryId: pizzas,
            kitchenStationId: estacao.id,
            name: 'Pizza meio a meio',
            priceCents: 0,
            builderKind: 'HALF_AND_HALF',
          },
        ],
      });
      await prismaControl.modifierGroup.create({
        data: {
          ...scope,
          id: sabores,
          name: 'Sabores',
          description: 'Escolha ate dois',
          minSelected: 1,
          maxSelected: 2,
          isRequired: true,
          pricingMode: 'MAX_OF_SELECTED',
          builderRole: 'HALVES',
        },
      });
      await prismaControl.modifier.create({
        data: {
          ...scope,
          id: calabresaOpcao,
          modifierGroupId: sabores,
          name: 'Calabresa',
          description: 'Com cebola',
          priceCents: 4_500,
          priceMultiplierBps: 12_000,
          imageUrl: 'https://cdn.tld/sabor.png',
          sortOrder: 2,
        },
      });
      await prismaControl.productModifierGroup.create({
        data: {
          ...scope,
          productId: meioAMeio,
          modifierGroupId: sabores,
          sortOrder: 4,
        },
      });
      await prismaControl.ingredient.create({
        data: {
          ...scope,
          id: mussarela,
          name: 'Mussarela',
          unit: 'KG',
          currentStock: 10,
          minimumStock: 2,
          averageCostCents: 3_000,
        },
      });
      const receita = await prismaControl.recipe.create({
        data: { ...scope, productId: calabresa, instructions: 'Forno alto' },
      });
      await prismaControl.recipeItem.create({
        data: {
          ...scope,
          recipeId: receita.id,
          ingredientId: mussarela,
          quantity: 0.3,
        },
      });
      await prismaControl.productFiscalCode.create({
        data: { ...scope, productId: calabresa, ncm: '19059090', cfop: '5102' },
      });
      await prismaControl.categoryFiscalCode.create({
        data: { ...scope, categoryId: pizzas, ncm: '19059090' },
      });
      for (const [id, brandId, nome] of [
        [conexaoDom, domId, 'iFood Dom'],
        [conexaoSabor, saborId, 'iFood Sabor'],
      ] as const) {
        await prismaControl.integrationConnection.create({
          data: {
            ...scope,
            id,
            brandId,
            provider: 'ifood',
            displayName: nome,
            status: 'ACTIVE',
          } as never,
        });
        await prismaControl.integrationMapping.create({
          data: {
            ...scope,
            connectionId: id,
            executionRevision: 1,
            externalEntityType: 'PRODUCT',
            externalId: `item-${nome}`,
            localEntityType: 'Product',
            localEntityId: calabresa,
          } as never,
        });
        await prismaControl.productChannelPrice.create({
          data: {
            ...scope,
            connectionId: id,
            productId: calabresa,
            priceCents: 5_000,
          },
        });
      }
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // Conexao e movimento de estoque seguram a exclusao em cascata do tenant.
      const dono = { tenantId };
      await prismaControl.integrationMapping.deleteMany({ where: dono });
      await prismaControl.productChannelPrice.deleteMany({ where: dono });
      await prismaControl.integrationConnection.deleteMany({ where: dono });
      await prismaControl.stockMovement.deleteMany({ where: dono });
      await prismaControl.recipeItem.deleteMany({ where: dono });
      await prismaControl.recipe.deleteMany({ where: dono });
      await prismaControl.ingredient.deleteMany({ where: dono });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti(
    'cardapio proprio: copia tudo, com todas as colunas, e nao toca nas outras lojas',
    async () => {
      const antes = await retratoDaOperacao();

      const resposta = await service.separate(operador(), domId, {
        menu: true,
      });

      expect(resposta).toMatchObject({
        categories: 1,
        products: 2,
        groups: 1,
        options: 1,
        recipes: 1,
      });
      // NADA SUMIU: os originais continuam identicos.
      expect(await retratoDaOperacao()).toEqual(antes);
      expect(auditoria[0]).toMatchObject({
        action: 'storefront.brand_separated',
        entityId: domId,
      });

      await tenantFixture.runInTenant(async () => {
        const scope = { tenantId, branchId };
        // A copia traz cada coluna, e a Dom saiu da categoria da operacao.
        const copia = await prisma.category.findFirstOrThrow({
          where: {
            ...scope,
            name: 'Pizzas',
            NOT: { id: pizzas },
          },
        });
        expect(copia).toMatchObject({
          sortOrder: 3,
          isFeatured: true,
          mainStoreHidden: true,
          sourceCategoryId: pizzas,
        });
        const vinculos = await prisma.categoryBrand.findMany({
          where: { ...scope, brandId: domId },
          select: { categoryId: true },
        });
        expect(vinculos.map((row) => row.categoryId).sort()).toEqual(
          [copia.id, exclusiva].sort(),
        );
        // A Sabor continua na categoria da operacao.
        await expect(
          prisma.categoryBrand.count({
            where: { ...scope, brandId: saborId, categoryId: pizzas },
          }),
        ).resolves.toBe(1);

        const produto = await prisma.product.findFirstOrThrow({
          where: { ...scope, categoryId: copia.id, name: 'Calabresa' },
        });
        expect(produto).toMatchObject({
          sourceProductId: calabresa,
          description: 'Da casa',
          imageUrl: 'https://cdn.tld/calabresa.png',
          galleryImageUrls: ['https://cdn.tld/g.png'],
          priceCents: 4_500,
          costCents: 1_200,
          preparationTimeMinutes: 25,
          sortOrder: 7,
          tags: ['picante'],
        });
        expect(produto.id).not.toBe(calabresa);
        expect(produto.kitchenStationId).not.toBeNull();

        // O meio a meio segue sendo meio a meio: o defeito que esta copia nao repete.
        const pizzaCopia = await prisma.product.findFirstOrThrow({
          where: { ...scope, categoryId: copia.id, name: 'Pizza meio a meio' },
        });
        expect(pizzaCopia.builderKind).toBe('HALF_AND_HALF');
        const vinculo = await prisma.productModifierGroup.findFirstOrThrow({
          where: { ...scope, productId: pizzaCopia.id },
        });
        expect(vinculo.sortOrder).toBe(4);
        expect(vinculo.modifierGroupId).not.toBe(sabores);
        const grupo = await prisma.modifierGroup.findFirstOrThrow({
          where: { ...scope, id: vinculo.modifierGroupId },
        });
        expect(grupo).toMatchObject({
          name: 'Sabores',
          description: 'Escolha ate dois',
          minSelected: 1,
          maxSelected: 2,
          isRequired: true,
          pricingMode: 'MAX_OF_SELECTED',
          builderRole: 'HALVES',
        });
        const opcao = await prisma.modifier.findFirstOrThrow({
          where: { ...scope, modifierGroupId: grupo.id },
        });
        expect(opcao).toMatchObject({
          name: 'Calabresa',
          description: 'Com cebola',
          priceCents: 4_500,
          priceMultiplierBps: 12_000,
          imageUrl: 'https://cdn.tld/sabor.png',
          sortOrder: 2,
        });

        // Ficha e fiscal acompanham; sem estoque proprio, a ficha usa o da operacao.
        const ficha = await prisma.recipe.findFirstOrThrow({
          where: { ...scope, productId: produto.id },
        });
        expect(ficha.instructions).toBe('Forno alto');
        const item = await prisma.recipeItem.findFirstOrThrow({
          where: { ...scope, recipeId: ficha.id },
        });
        expect(item.ingredientId).toBe(mussarela);
        await expect(
          prisma.productFiscalCode.findFirst({
            where: { ...scope, productId: produto.id },
            select: { ncm: true, cfop: true },
          }),
        ).resolves.toEqual({ ncm: '19059090', cfop: '5102' });
        await expect(
          prisma.categoryFiscalCode.findFirst({
            where: { ...scope, categoryId: copia.id },
            select: { ncm: true },
          }),
        ).resolves.toEqual({ ncm: '19059090' });

        // O iFood da Dom cai na copia, com o mesmo item externo; o da Sabor, nao.
        const mapa = async (connectionId: string) =>
          prisma.integrationMapping.findFirstOrThrow({
            where: { ...scope, connectionId },
            select: { localEntityId: true, externalId: true },
          });
        await expect(mapa(conexaoDom)).resolves.toEqual({
          localEntityId: produto.id,
          externalId: 'item-iFood Dom',
        });
        await expect(mapa(conexaoSabor)).resolves.toEqual({
          localEntityId: calabresa,
          externalId: 'item-iFood Sabor',
        });
        const preco = async (connectionId: string) =>
          prisma.productChannelPrice.findFirstOrThrow({
            where: { ...scope, connectionId },
            select: { productId: true, priceCents: true },
          });
        await expect(preco(conexaoDom)).resolves.toEqual({
          productId: produto.id,
          priceCents: 5_000,
        });
        await expect(preco(conexaoSabor)).resolves.toEqual({
          productId: calabresa,
          priceCents: 5_000,
        });

        // A marca fica marcada, e a vitrine de cada loja mostra o dela.
        const marca = await prisma.brand.findFirstOrThrow({
          where: { ...scope, id: domId },
        });
        expect(marca.ownMenuAt).toBeInstanceOf(Date);
        expect(marca.ownStockAt).toBeNull();
        const menu = new PublicMenuService(prisma);
        const daDom = await menu.build({ ...scope, brandId: domId });
        const daSabor = await menu.build({ ...scope, brandId: saborId });
        const itens = (m: typeof daDom) =>
          m.categories.flatMap((c) => c.items.map((i) => i.id));
        expect(itens(daDom)).toContain(produto.id);
        expect(itens(daDom)).not.toContain(calabresa);
        expect(itens(daSabor)).toContain(calabresa);
        expect(itens(daSabor)).not.toContain(produto.id);
      });
    },
  );

  ti(
    'estoque proprio: a marca baixa do dela, e a operacao fica com o resto',
    async () => {
      await service.separate(operador(), domId, {
        menu: true,
        stock: true,
        stockStart: 'HALF',
      });

      await tenantFixture.runInTenant(async () => {
        const scope = { tenantId, branchId };
        const original = await prisma.ingredient.findFirstOrThrow({
          where: { ...scope, id: mussarela },
        });
        const copia = await prisma.ingredient.findFirstOrThrow({
          where: { ...scope, brandId: domId },
        });
        expect(Number(original.currentStock)).toBe(5);
        expect(original.brandId).toBeNull();
        expect(Number(copia.currentStock)).toBe(5);
        expect(copia).toMatchObject({
          name: 'Mussarela',
          unit: 'KG',
          averageCostCents: 3_000,
        });
        expect(Number(copia.minimumStock)).toBe(2);

        // A ficha da copia aponta para o insumo da marca; a original, nao.
        const fichaCopia = await prisma.recipeItem.findFirstOrThrow({
          where: { ...scope, ingredientId: copia.id },
        });
        expect(Number(fichaCopia.quantity)).toBeCloseTo(0.3);
        const fichaOriginal = await prisma.recipe.findFirstOrThrow({
          where: { ...scope, productId: calabresa },
        });
        const itemOriginal = await prisma.recipeItem.findFirstOrThrow({
          where: { ...scope, recipeId: fichaOriginal.id },
        });
        expect(itemOriginal.ingredientId).toBe(mussarela);

        // O saldo fecha: o que saiu de um lado entrou no outro, com historico.
        const movimentos = await prisma.stockMovement.findMany({
          where: { ...scope, referenceType: 'BRAND_SEPARATION' },
          orderBy: { type: 'asc' },
          select: { ingredientId: true, type: true, quantity: true },
        });
        expect(
          movimentos.map((m) => [m.ingredientId, m.type, Number(m.quantity)]),
        ).toEqual(
          expect.arrayContaining([
            [mussarela, 'TRANSFER_OUT', 5],
            [copia.id, 'TRANSFER_IN', 5],
          ]),
        );
        const marca = await prisma.brand.findFirstOrThrow({
          where: { ...scope, id: domId },
        });
        expect(marca.ownStockAt).toBeInstanceOf(Date);
      });
    },
  );

  ti('comecar zerado nao move nada do estoque da operacao', async () => {
    await service.separate(operador(), domId, { menu: true, stock: true });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      const original = await prisma.ingredient.findFirstOrThrow({
        where: { ...scope, id: mussarela },
      });
      const copia = await prisma.ingredient.findFirstOrThrow({
        where: { ...scope, brandId: domId },
      });
      expect(Number(original.currentStock)).toBe(10);
      expect(Number(copia.currentStock)).toBe(0);
      await expect(
        prisma.stockMovement.count({
          where: { ...scope, referenceType: 'BRAND_SEPARATION' },
        }),
      ).resolves.toBe(0);
    });
  });

  ti('em duas etapas: primeiro o cardapio, depois o estoque', async () => {
    await service.separate(operador(), domId, { menu: true });
    await service.separate(operador(), domId, {
      stock: true,
      stockStart: 'ALL',
    });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      const copia = await prisma.ingredient.findFirstOrThrow({
        where: { ...scope, brandId: domId },
      });
      expect(Number(copia.currentStock)).toBe(10);
      const ficha = await prisma.recipeItem.findMany({
        where: { ...scope, ingredientId: copia.id },
      });
      expect(ficha).toHaveLength(1);
    });
  });

  ti('recusas: nao separa duas vezes, nem estoque sem cardapio', async () => {
    await expect(
      service.separate(operador(), domId, { stock: true }),
    ).rejects.toThrow('Estoque próprio precisa de cardápio próprio.');
    await expect(service.separate(operador(), domId, {})).rejects.toThrow(
      'Escolha o que separar.',
    );
    await service.separate(operador(), domId, { menu: true });
    await expect(
      service.separate(operador(), domId, { menu: true }),
    ).rejects.toThrow('O cardápio desta marca já é próprio.');
    await expect(
      service.separate(operador(), randomUUID(), { menu: true }),
    ).rejects.toThrow('Marca não encontrada');
    // Marca sem categoria nenhuma: nao ha o que separar.
    const vazia = randomUUID();
    await tenantFixture.runInTenant(() =>
      prismaControl.brand.create({
        data: { tenantId, branchId, id: vazia, name: 'Vazia' },
      }),
    );
    await expect(
      service.separate(operador(), vazia, { menu: true }),
    ).rejects.toThrow('Esta marca ainda não tem categoria para separar.');
  });

  ti(
    'produto ja so da marca que divide o grupo com a operacao passa a usar a copia do grupo',
    async () => {
      // Brotinho ja e so da Dom (categoria exclusiva) e usa o MESMO "Sabores" da
      // operacao. Depois de separar, a Dom tem um "Sabores" so: a copia.
      const brotinho = randomUUID();
      await tenantFixture.runInTenant(async () => {
        const scope = { tenantId, branchId };
        await prismaControl.product.create({
          data: {
            ...scope,
            id: brotinho,
            categoryId: exclusiva,
            name: 'Brotinho',
            priceCents: 2_000,
          },
        });
        await prismaControl.productModifierGroup.create({
          data: { ...scope, productId: brotinho, modifierGroupId: sabores },
        });
      });

      await service.separate(operador(), domId, { menu: true });

      await tenantFixture.runInTenant(async () => {
        const scope = { tenantId, branchId };
        const copiaDoGrupo = await prisma.modifierGroup.findFirstOrThrow({
          where: { ...scope, name: 'Sabores', NOT: { id: sabores } },
        });
        const vinculo = await prisma.productModifierGroup.findFirstOrThrow({
          where: { ...scope, productId: brotinho },
        });
        expect(vinculo.modifierGroupId).toBe(copiaDoGrupo.id);
        // O original continua com o meio a meio da operacao, e so com ele.
        const doOriginal = await prisma.productModifierGroup.findMany({
          where: { ...scope, modifierGroupId: sabores },
          select: { productId: true },
        });
        expect(doOriginal.map((row) => row.productId)).toEqual([meioAMeio]);
      });
    },
  );

  ti('a previa conta o que a separacao faz, sem gravar nada', async () => {
    const antes = await retratoDaOperacao();
    const previa = await service.preview(operador(), domId);
    expect(previa.menu).toMatchObject({
      categories: 1,
      products: 2,
      groups: 1,
      options: 1,
      withRecipe: 1,
      alreadyOwnCategories: 1,
      partnerLinks: 1,
      channelPrices: 1,
    });
    expect(previa.stock.ingredients).toEqual([
      {
        id: mussarela,
        name: 'Mussarela',
        unit: 'KG',
        currentStock: 10,
      },
    ]);
    expect(await retratoDaOperacao()).toEqual(antes);
  });

  /** Tudo o que existia antes de separar, para provar que nada mudou. */
  async function retratoDaOperacao() {
    return tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      const [produtos, categoria, grupo, opcao, insumo] = await Promise.all([
        prisma.product.findMany({
          where: { ...scope, id: { in: [calabresa, meioAMeio] } },
          orderBy: { id: 'asc' },
          omit: { updatedAt: true, searchFolded: true },
        }),
        prisma.category.findFirst({
          where: { ...scope, id: pizzas },
          omit: { updatedAt: true, searchFolded: true },
        }),
        prisma.modifierGroup.findFirst({
          where: { ...scope, id: sabores },
          omit: { updatedAt: true },
        }),
        prisma.modifier.findFirst({
          where: { ...scope, id: calabresaOpcao },
          omit: { updatedAt: true },
        }),
        prisma.ingredient.findFirst({
          where: { ...scope, id: mussarela },
          omit: { updatedAt: true },
        }),
      ]);
      return {
        produtos,
        categoria,
        grupo,
        opcao,
        insumo: insumo && {
          ...insumo,
          currentStock: Number(insumo.currentStock),
        },
      };
    });
  }

  function operador(): JwtPayload {
    return {
      sub: 'dono-1',
      tenantId,
      branchId,
    } as unknown as JwtPayload;
  }
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
