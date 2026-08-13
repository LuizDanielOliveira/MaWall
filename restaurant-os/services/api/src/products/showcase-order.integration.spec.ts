import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { PublicMenuService } from '../public-store/public-menu.service';
import type { ResolvedStore } from '../public-store/public-store-resolver.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { ProductsService } from './products.service';

jest.setTimeout(30_000);

/**
 * ORDEM DA VITRINE — provada contra o PostgreSQL de verdade (PZ4).
 *
 * A ordenação é feita por `ORDER BY`, não por código nosso: um teste com Prisma
 * dublê só consegue afirmar que o `orderBy` certo foi PEDIDO, e é justamente a
 * tradução do pedido em ordem real que precisa estar certa aqui. Duas coisas
 * dependem disso e nenhuma delas é reversível de forma barata:
 *
 * 1. A PROMESSA DA MIGRAÇÃO. `Product.sortOrder` nasce `0` para todas as linhas
 *    das bases que já existem. Se o desempate não for exatamente o `name` de
 *    antes, toda loja em produção vê a vitrine embaralhar na primeira
 *    requisição depois do deploy — sem ninguém ter mexido em nada.
 * 2. A CURADORIA. Um número menor precisa aparecer primeiro DENTRO da
 *    categoria, que é onde o restaurante põe o carro-chefe.
 *
 * NOMES SEM ACENTO DE PROPÓSITO. O desempate é `ORDER BY name`, e o que
 * "alfabético" significa depende do COLLATION do banco: num cluster em `C`
 * (o padrão da imagem alpine que o docker-compose local sobe) a comparação é
 * por bytes UTF-8, e "Água" vem depois de "Zurique". Fixar aqui um item
 * acentuado faria este arquivo medir o collation da máquina em vez de medir a
 * ordem da vitrine — verde no CI e vermelho no laptop, ou o contrário. Todos os
 * nomes abaixo ordenam igual em qualquer collation.
 */
describe('ordem da vitrine', () => {
  let prisma: PrismaService;
  let menu: PublicMenuService;
  let products: ProductsService;
  let loja: Loja;
  const tenantIds = new Set<string>();
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(loja.tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  const realtime = {
    emitToBranch: jest.fn(),
  } as unknown as RealtimeService;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    menu = new PublicMenuService(prisma);
    // O serviço de produtos entra REAL porque a costura que interessa é
    // admin-arrasta → cliente-vê. Um dublê provaria só que o método existe.
    products = new ProductsService(
      prisma,
      realtime,
      new AuditLogService(prisma),
    );
  });

  beforeEach(async () => {
    loja = await seedLoja(prisma, harness, tenantIds);
  });

  afterEach(async () => {
    for (const tenantId of tenantIds) {
      await harness.runInTenant(tenantId, () =>
        prisma.tenant.deleteMany({ where: { id: tenantId } }),
      );
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  /**
   * O CASO DO DIA DA MIGRAÇÃO. Todos em `0`, exatamente como a coluna nasce.
   * Os produtos são criados em ordem embaralhada de propósito: se o desempate
   * caísse para `createdAt` ou `id`, este teste denunciaria.
   */
  ti(
    'com todos os produtos em zero, devolve a MESMA ordem alfabética de antes',
    async () => {
      // Criados embaralhados de propósito: se o desempate tivesse virado
      // `createdAt` ou `id`, a ordem sairia a de inserção e este teste denunciaria.
      await criarProduto(prisma, loja, { name: 'Refrigerante' });
      await criarProduto(prisma, loja, { name: 'Batata frita' });
      await criarProduto(prisma, loja, { name: 'Sundae' });
      await criarProduto(prisma, loja, { name: 'Combo do chefe' });

      const cardapio = await menu.build(store(loja));

      expect(nomes(cardapio)).toEqual([
        'Batata frita',
        'Combo do chefe',
        'Refrigerante',
        'Sundae',
      ]);
    },
  );

  ti('a curadoria vence o alfabeto quando o restaurante numera', async () => {
    // Invertido em relação ao nome: o carro-chefe começa com "S" e precisa
    // aparecer antes da "Batata".
    await criarProduto(prisma, loja, { name: 'Sundae', sortOrder: 0 });
    await criarProduto(prisma, loja, { name: 'Batata frita', sortOrder: 1 });

    const cardapio = await menu.build(store(loja));

    expect(nomes(cardapio)).toEqual(['Sundae', 'Batata frita']);
  });

  ti(
    'a ordem é POR CATEGORIA, e uma seção não interfere na outra',
    async () => {
      const bebidas = await criarCategoria(prisma, loja, 'Bebidas', 2);

      await criarProduto(prisma, loja, { name: 'Sundae', sortOrder: 0 });
      await criarProduto(prisma, loja, { name: 'Batata frita', sortOrder: 1 });
      await criarProduto(prisma, loja, {
        name: 'Refrigerante',
        sortOrder: 0,
        categoryId: bebidas,
      });
      await criarProduto(prisma, loja, {
        name: 'Cerveja',
        sortOrder: 1,
        categoryId: bebidas,
      });

      const cardapio = await menu.build(store(loja));

      // As duas seções têm o item de `sortOrder: 0` invertido em relação ao nome,
      // então nenhuma delas passaria por acidente com a ordenação alfabética.
      expect(
        cardapio.categories.map((categoria) => ({
          secao: categoria.name,
          itens: categoria.items.map((item) => item.name),
        })),
      ).toEqual([
        { secao: 'Bebidas', itens: ['Refrigerante', 'Cerveja'] },
        { secao: 'Outros', itens: ['Sundae', 'Batata frita'] },
      ]);
    },
  );

  /**
   * A COSTURA INTEIRA: o dono arrasta no admin e o cliente vê a ordem nova.
   * Sem este teste, cada metade poderia estar certa sozinha e a vitrine
   * continuar alfabética.
   */
  ti('o que o admin reordena é o que o cliente vê', async () => {
    const combos = await criarCategoria(prisma, loja, 'Combos', 0);
    const sundae = await criarProduto(prisma, loja, {
      name: 'Sundae',
      categoryId: combos,
    });
    const combo = await criarProduto(prisma, loja, {
      name: 'Combo do chefe',
      categoryId: combos,
    });
    const batata = await criarProduto(prisma, loja, {
      name: 'Batata frita',
      categoryId: combos,
    });

    await products.reorder(usuario(loja), {
      categoryId: combos,
      productIds: [combo, sundae, batata],
    });

    const cardapio = await menu.build(store(loja));

    expect(nomes(cardapio)).toEqual([
      'Combo do chefe',
      'Sundae',
      'Batata frita',
    ]);
  });

  it('a reordenação de uma loja não toca na vitrine da outra', async () => {
    const nossa = loja;
    const vizinha = await seedLoja(prisma, harness, tenantIds);
    const { nossoSundae, nossaBatata } = await inLoja(nossa, async () => ({
      nossoSundae: await criarProduto(prisma, nossa, { name: 'Sundae' }),
      nossaBatata: await criarProduto(prisma, nossa, {
        name: 'Batata frita',
      }),
    }));
    await inLoja(vizinha, async () => {
      await criarProduto(prisma, vizinha, { name: 'Sundae' });
      await criarProduto(prisma, vizinha, { name: 'Batata frita' });
    });

    await inLoja(nossa, () =>
      products.reorder(usuario(nossa), {
        categoryId: null,
        productIds: [nossoSundae, nossaBatata],
      }),
    );

    await expect(
      inLoja(nossa, () => menu.build(store(nossa))).then(nomes),
    ).resolves.toEqual(['Sundae', 'Batata frita']);
    // A vizinha continua onde estava: o `where` da escrita carrega tenant e
    // filial, e o id de um produto nosso não alcança a lista dela.
    await expect(
      inLoja(vizinha, () => menu.build(store(vizinha))).then(nomes),
    ).resolves.toEqual(['Batata frita', 'Sundae']);
  });

  it('recusa reordenar com a lista de produtos de outra loja', async () => {
    const nossa = loja;
    const vizinha = await seedLoja(prisma, harness, tenantIds);
    await inLoja(nossa, () => criarProduto(prisma, nossa, { name: 'Sundae' }));
    const alheio = await inLoja(vizinha, () =>
      criarProduto(prisma, vizinha, { name: 'Pizza' }),
    );

    await expect(
      inLoja(nossa, () =>
        products.reorder(usuario(nossa), {
          categoryId: null,
          productIds: [alheio],
        }),
      ),
    ).rejects.toThrow('não pertence a esta categoria');
  });

  function inLoja<T>(current: Loja, callback: () => T): T {
    return harness.runInTenant(current.tenantId, callback);
  }
});

type Loja = { tenantId: string; branchId: string };

function nomes(cardapio: {
  categories: Array<{ items: Array<{ name: string }> }>;
}) {
  return cardapio.categories.flatMap((categoria) =>
    categoria.items.map((item) => item.name),
  );
}

/**
 * Só `tenantId` e `branchId` decidem o cardápio; o resto do `ResolvedStore` é
 * identidade visual da loja e está sendo estendido em outra frente do mesmo
 * plano. Fixar aqui os campos que não participam da ordem só criaria conflito.
 */
function store(loja: Loja): ResolvedStore {
  return loja as ResolvedStore;
}

function usuario(loja: Loja) {
  return {
    sub: randomUUID(),
    tenantId: loja.tenantId,
    branchId: loja.branchId,
  } as never;
}

async function seedLoja(
  prisma: PrismaService,
  harness: TenantIntegrationHarness,
  tenantIds: Set<string>,
): Promise<Loja> {
  const tenantId = randomUUID();
  const branchId = randomUUID();

  await harness.createTenant(prisma, {
    data: { id: tenantId, name: 'Restaurante', slug: `ord-${randomUUID()}` },
  });
  tenantIds.add(tenantId);
  await harness.runInTenant(tenantId, () =>
    prisma.branch.create({
      data: { id: branchId, tenantId, name: 'Centro', slug: 'centro' },
    }),
  );
  return { tenantId, branchId };
}

async function criarCategoria(
  prisma: PrismaService,
  loja: Loja,
  name: string,
  sortOrder: number,
) {
  const id = randomUUID();
  await prisma.category.create({
    data: {
      id,
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      name,
      sortOrder,
    },
  });
  return id;
}

async function criarProduto(
  prisma: PrismaService,
  loja: Loja,
  produto: { name: string; sortOrder?: number; categoryId?: string },
) {
  const id = randomUUID();
  await prisma.product.create({
    data: {
      id,
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      categoryId: produto.categoryId ?? null,
      name: produto.name,
      priceCents: 1_990,
      // Ausente de propósito na maioria dos casos: é o default da coluna que
      // este arquivo precisa exercitar, não um valor escrito pelo teste.
      ...(produto.sortOrder === undefined
        ? {}
        : { sortOrder: produto.sortOrder }),
    },
  });
  return id;
}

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
