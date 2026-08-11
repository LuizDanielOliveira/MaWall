import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';

jest.setTimeout(30_000);

/**
 * `ProductModifierGroup` liga um produto a um grupo de modificadores — ou seja,
 * a preços. Até esta migração as duas chaves estrangeiras eram SIMPLES
 * (`productId -> Product.id`, `modifierGroupId -> ModifierGroup.id`), e nenhuma
 * das duas carrega tenant. Nada no banco impedia ligar o produto de um
 * restaurante ao grupo de preços de outro.
 *
 * A única proteção era o código de aplicação (`products.service.ts` confere
 * `tenantId`/`branchId` dos grupos antes de gravar). O guard de isolamento do
 * Prisma NÃO cobria o buraco: o modelo estava na classe `inherited`, fora do
 * `Set` de `loadTenantScopedModels()`, e o guard só inspeciona linhas de TOPO
 * do resultado — um grupo trazido por `include` viaja como filho e passa
 * direto. O comentário do próprio guard afirma que "filhos de include herdam a
 * validade do pai pelas FKs compostas", o que era falso exatamente aqui.
 *
 * Este spec prova as duas direções: que o vínculo legítimo continua funcionando
 * e que o cruzado agora é impossível NO BANCO, não por promessa de código.
 */
describe('isolamento de ProductModifierGroup', () => {
  let prisma: PrismaService;
  const tenantIds = new Set<string>();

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
    prisma = new PrismaService(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  afterEach(async () => {
    if (tenantIds.size > 0) {
      await prisma.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } });
      tenantIds.clear();
    }
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('aceita o vínculo dentro da mesma filial', async () => {
    const a = await seedRestaurant(prisma);
    tenantIds.add(a.tenantId);

    const link = await prisma.productModifierGroup.create({
      data: {
        tenantId: a.tenantId,
        branchId: a.branchId,
        productId: a.productId,
        modifierGroupId: a.modifierGroupId,
        sortOrder: 1,
      },
    });

    expect(link.tenantId).toBe(a.tenantId);
  });

  it('recusa ligar produto de um restaurante a grupo de preços de outro', async () => {
    const a = await seedRestaurant(prisma);
    const b = await seedRestaurant(prisma);
    tenantIds.add(a.tenantId);
    tenantIds.add(b.tenantId);

    // O ataque só precisa de um `modifierGroupId` de outro tenant. Antes da FK
    // composta isto INSERIA, e um `include` renderizaria os preços de B sob a
    // marca de A sem log, sem métrica e sem exceção.
    await expect(
      prisma.productModifierGroup.create({
        data: {
          tenantId: a.tenantId,
          branchId: a.branchId,
          productId: a.productId,
          modifierGroupId: b.modifierGroupId,
          sortOrder: 1,
        },
      }),
    ).rejects.toThrow();
  });

  it('recusa forjar o escopo para casar com o grupo alheio', async () => {
    const a = await seedRestaurant(prisma);
    const b = await seedRestaurant(prisma);
    tenantIds.add(a.tenantId);
    tenantIds.add(b.tenantId);

    // Contraprova da contraprova: alinhar o escopo da linha com o tenant do
    // GRUPO não ajuda o atacante, porque a mesma dupla de colunas também
    // precisa casar com o produto. As duas FKs compartilham (tenantId,
    // branchId) de propósito — é isso que torna a junção indivisível.
    await expect(
      prisma.productModifierGroup.create({
        data: {
          tenantId: b.tenantId,
          branchId: b.branchId,
          productId: a.productId,
          modifierGroupId: b.modifierGroupId,
          sortOrder: 1,
        },
      }),
    ).rejects.toThrow();
  });

  it('não deixa um produto trocar de dono levando os vínculos junto', async () => {
    const a = await seedRestaurant(prisma);
    const b = await seedRestaurant(prisma);
    tenantIds.add(a.tenantId);
    tenantIds.add(b.tenantId);

    await prisma.productModifierGroup.create({
      data: {
        tenantId: a.tenantId,
        branchId: a.branchId,
        productId: a.productId,
        modifierGroupId: a.modifierGroupId,
        sortOrder: 1,
      },
    });

    // Reescrever só o escopo da linha de junção deixaria a FK apontando para um
    // produto que não existe naquele tenant.
    await expect(
      prisma.productModifierGroup.updateMany({
        where: { productId: a.productId },
        data: { tenantId: b.tenantId, branchId: b.branchId },
      }),
    ).rejects.toThrow();
  });
});

async function seedRestaurant(prisma: PrismaService) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const productId = randomUUID();
  const modifierGroupId = randomUUID();

  await prisma.tenant.create({
    data: { id: tenantId, name: 'Restaurante', slug: `pmg-${randomUUID()}` },
  });
  await prisma.branch.create({
    // `Branch.slug` é único POR TENANT, não globalmente: dois restaurantes
    // podem legitimamente ter a mesma filial "centro".
    data: { id: branchId, tenantId, name: 'Centro', slug: 'centro' },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Hamburguer',
      priceCents: 2_290,
    },
  });
  await prisma.modifierGroup.create({
    data: {
      id: modifierGroupId,
      tenantId,
      branchId,
      name: 'Ponto da carne',
    },
  });

  return { tenantId, branchId, productId, modifierGroupId };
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
