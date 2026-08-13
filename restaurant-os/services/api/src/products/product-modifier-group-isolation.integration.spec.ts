import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';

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
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let client: Client;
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
    prisma = fixture.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    client = new Client({ connectionString: pgUrl.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
  });

  afterEach(async () => {
    for (const tenantId of tenantIds) {
      await fixture.runInTenant(tenantId, () =>
        prisma.tenant.deleteMany({ where: { id: tenantId } }),
      );
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await Promise.all([prisma.onModuleDestroy(), client.end()]);
  });

  it('aceita o vínculo dentro da mesma filial', async () => {
    const a = await seedRestaurant(fixture, prisma);
    tenantIds.add(a.tenantId);

    const link = await fixture.runInTenant(a.tenantId, () =>
      prisma.productModifierGroup.create({
        data: {
          tenantId: a.tenantId,
          branchId: a.branchId,
          productId: a.productId,
          modifierGroupId: a.modifierGroupId,
          sortOrder: 1,
        },
      }),
    );

    expect(link.tenantId).toBe(a.tenantId);
  });

  it('recusa ligar produto de um restaurante a grupo de preços de outro', async () => {
    const a = await seedRestaurant(fixture, prisma);
    const b = await seedRestaurant(fixture, prisma);
    tenantIds.add(a.tenantId);
    tenantIds.add(b.tenantId);

    // O ataque só precisa de um `modifierGroupId` de outro tenant. Antes da FK
    // composta isto INSERIA, e um `include` renderizaria os preços de B sob a
    // marca de A sem log, sem métrica e sem exceção.
    await expect(
      client.query(
        `INSERT INTO "ProductModifierGroup"
          ("id", "tenantId", "branchId", "productId", "modifierGroupId", "sortOrder")
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          randomUUID(),
          a.tenantId,
          a.branchId,
          a.productId,
          b.modifierGroupId,
          1,
        ],
      ),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'ProductModifierGroup_tenantId_branchId_modifierGroupId_fkey',
    });
  });

  it('recusa forjar o escopo para casar com o grupo alheio', async () => {
    const a = await seedRestaurant(fixture, prisma);
    const b = await seedRestaurant(fixture, prisma);
    tenantIds.add(a.tenantId);
    tenantIds.add(b.tenantId);

    // Contraprova da contraprova: alinhar o escopo da linha com o tenant do
    // GRUPO não ajuda o atacante, porque a mesma dupla de colunas também
    // precisa casar com o produto. As duas FKs compartilham (tenantId,
    // branchId) de propósito — é isso que torna a junção indivisível.
    await expect(
      client.query(
        `INSERT INTO "ProductModifierGroup"
          ("id", "tenantId", "branchId", "productId", "modifierGroupId", "sortOrder")
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          randomUUID(),
          b.tenantId,
          b.branchId,
          a.productId,
          b.modifierGroupId,
          1,
        ],
      ),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'ProductModifierGroup_tenantId_branchId_productId_fkey',
    });
  });

  it('não deixa um produto trocar de dono levando os vínculos junto', async () => {
    const a = await seedRestaurant(fixture, prisma);
    const b = await seedRestaurant(fixture, prisma);
    tenantIds.add(a.tenantId);
    tenantIds.add(b.tenantId);

    await fixture.runInTenant(a.tenantId, () =>
      prisma.productModifierGroup.create({
        data: {
          tenantId: a.tenantId,
          branchId: a.branchId,
          productId: a.productId,
          modifierGroupId: a.modifierGroupId,
          sortOrder: 1,
        },
      }),
    );

    // Reescrever só o escopo da linha de junção deixaria a FK apontando para um
    // produto que não existe naquele tenant.
    await expect(
      client.query(
        `UPDATE "ProductModifierGroup"
         SET "tenantId" = $1, "branchId" = $2
         WHERE "productId" = $3`,
        [b.tenantId, b.branchId, a.productId],
      ),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: expect.stringMatching(
        /^ProductModifierGroup_tenantId_branchId_(?:productId|modifierGroupId)_fkey$/,
      ),
    });
  });
});

async function seedRestaurant(
  fixture: TenantIntegrationHarness,
  prisma: PrismaService,
) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const productId = randomUUID();
  const modifierGroupId = randomUUID();

  await fixture.createTenant(prisma, {
    data: { id: tenantId, name: 'Restaurante', slug: `pmg-${randomUUID()}` },
  });
  await fixture.runInTenant(tenantId, async () => {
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
