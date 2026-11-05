import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { PublicMenuService } from '../public-store/public-menu.service';
import {
  connectionCategoryScope,
  connectionProductScope,
} from './connection-brand';

jest.setTimeout(30_000);

/**
 * "EM QUAIS LOJAS" CONTRA O BANCO (05/11/2026).
 *
 * O recorte da loja principal passou a excluir a categoria que o dono tirou
 * dela (`Category.mainStoreHidden`), e a prova precisa ser no Postgres: o
 * filtro atravessa a relacao produto -> categoria, e um dublê nao prova que o
 * produto SEM categoria continua na principal nem que a marca nao ve a
 * categoria escondida da principal quando ela nao e dela.
 */
describe('recorte de produtos e categorias por loja contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let tenantId: string;
  let branchId: string;
  let marcaId: string;
  let outraMarcaId: string;
  let aberta: string;
  let escondida: string;
  let soDaOutra: string;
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
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    marcaId = randomUUID();
    outraMarcaId = randomUUID();
    aberta = randomUUID();
    escondida = randomUUID();
    soDaOutra = randomUUID();
    await harness.createTenant(prismaControl, {
      data: { id: tenantId, name: 'Rede', slug: `rede-${randomUUID()}` },
    });
    await tenantFixture.runInTenant(async () => {
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Unidade Centro',
          slug: `centro-${randomUUID()}`,
        },
      });
      await prismaControl.brand.createMany({
        data: [
          { id: marcaId, tenantId, branchId, name: 'Dom Vitorio' },
          { id: outraMarcaId, tenantId, branchId, name: 'Sabor que Vicia' },
        ],
      });
      await prismaControl.category.createMany({
        data: [
          // Na principal e na Dom Vitorio.
          { id: aberta, tenantId, branchId, name: 'Pizzas' },
          // So na Dom Vitorio: o dono tirou da principal.
          {
            id: escondida,
            tenantId,
            branchId,
            name: 'Doces da Dom',
            mainStoreHidden: true,
          },
          // Na principal e na outra marca.
          { id: soDaOutra, tenantId, branchId, name: 'Massas' },
        ],
      });
      await prismaControl.categoryBrand.createMany({
        data: [
          { tenantId, branchId, categoryId: aberta, brandId: marcaId },
          { tenantId, branchId, categoryId: escondida, brandId: marcaId },
          { tenantId, branchId, categoryId: soDaOutra, brandId: outraMarcaId },
        ],
      });
      await prismaControl.product.createMany({
        data: [
          produto('Margherita', aberta),
          produto('Brigadeiro', escondida),
          produto('Lasanha', soDaOutra),
          produto('Agua', null),
        ],
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(() =>
      prismaControl.tenant.deleteMany({ where: { id: tenantId } }),
    );
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti('a loja principal vende tudo, menos o que foi tirado dela', async () => {
    expect(await nomes(connectionProductScope(null))).toEqual([
      'Agua',
      'Lasanha',
      'Margherita',
    ]);
    expect(await categorias(connectionCategoryScope(null))).toEqual([
      'Massas',
      'Pizzas',
    ]);
  });

  ti(
    'a marca ve so as categorias dela, escondidas da principal ou nao',
    async () => {
      expect(await nomes(connectionProductScope(marcaId))).toEqual([
        'Brigadeiro',
        'Margherita',
      ]);
      expect(await categorias(connectionCategoryScope(marcaId))).toEqual([
        'Doces da Dom',
        'Pizzas',
      ]);
      expect(await nomes(connectionProductScope(outraMarcaId))).toEqual([
        'Lasanha',
      ]);
    },
  );

  ti(
    'o cardapio publico da principal e o da marca seguem o mesmo recorte',
    async () => {
      const menu = new PublicMenuService(prisma);
      const principal = await tenantFixture.runInTenant(() =>
        menu.build({ tenantId, branchId, brandId: null }),
      );
      expect(secoes(principal)).toEqual([
        ['Massas', ['Lasanha']],
        ['Pizzas', ['Margherita']],
        ['Outros', ['Agua']],
      ]);
      const daMarca = await tenantFixture.runInTenant(() =>
        menu.build({ tenantId, branchId, brandId: marcaId }),
      );
      expect(secoes(daMarca)).toEqual([
        ['Doces da Dom', ['Brigadeiro']],
        ['Pizzas', ['Margherita']],
      ]);
    },
  );

  ti('no dia da migracao nada some: a coluna nasce falsa', async () => {
    const linhas = await tenantFixture.runInTenant(() =>
      prismaControl.category.findMany({
        where: { tenantId, branchId, mainStoreHidden: false },
        select: { name: true },
      }),
    );
    expect(linhas.map((linha) => linha.name).sort()).toEqual([
      'Massas',
      'Pizzas',
    ]);
  });

  function secoes(menu: Awaited<ReturnType<PublicMenuService['build']>>) {
    return menu.categories.map((category) => [
      category.name,
      category.items.map((item) => item.name),
    ]);
  }

  function produto(name: string, categoryId: string | null) {
    return {
      id: randomUUID(),
      tenantId,
      branchId,
      name,
      categoryId,
      priceCents: 1_000,
      isActive: true,
      isAvailable: true,
    };
  }

  async function nomes(scope: ReturnType<typeof connectionProductScope>) {
    const rows = await tenantFixture.runInTenant(() =>
      prisma.product.findMany({
        where: { tenantId, branchId, ...scope },
        select: { name: true },
        orderBy: { name: 'asc' },
      }),
    );
    return rows.map((row) => row.name);
  }

  async function categorias(scope: ReturnType<typeof connectionCategoryScope>) {
    const rows = await tenantFixture.runInTenant(() =>
      prisma.category.findMany({
        where: { tenantId, branchId, ...scope },
        select: { name: true },
        orderBy: { name: 'asc' },
      }),
    );
    return rows.map((row) => row.name);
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
