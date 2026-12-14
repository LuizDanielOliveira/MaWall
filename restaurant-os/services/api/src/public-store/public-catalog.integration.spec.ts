import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { CouponType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { PublicBranchesService } from './public-branches.service';
import { PublicCatalogController } from './public-catalog.controller';
import { PublicStoreController } from './public-store.controller';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreVitrineService } from './public-store-vitrine.service';
import { OPEN_STORE_ACCOUNT_GATE } from './store-account-gate';

jest.setTimeout(45_000);

/**
 * A VITRINE v5 CONTRA O BANCO REAL (Loja App v5, onda 1b/B1).
 *
 * O que so o Postgres prova: as filiais irmas atravessam filiais SEM
 * atravessar tenants; a coordenada sai so onde a filial ligou a distancia
 * (S-15); o cupom publico de OUTRA filial nao aparece; o cabecalho da loja
 * publica as chaves v5 e NUNCA o id do tenant nem o motivo da pausa (S-07,
 * S-22); a mesa responde 404 uniforme sem QR (S-06). Mock nao prova
 * isolamento.
 */
describe('catalogo publico da vitrine (Loja App v5)', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let config: ConfigService;
  let branches: PublicBranchesService;
  let vitrine: PublicStoreVitrineService;
  let catalog: PublicCatalogController;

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
    tenantContext = new TenantContextService();
    config = configService(databaseUrl);
    prisma = new PrismaService(config, tenantContext);
    await prisma.onModuleInit();
    branches = new PublicBranchesService(prisma);
    vitrine = new PublicStoreVitrineService(prisma, config, branches);
    catalog = new PublicCatalogController(branches, config);
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  function ti(name: string, callback: () => Promise<void>) {
    it(name, () => tenantContext.runWithTenant(randomUUID(), callback));
  }

  ti(
    'lista as filiais irmas da MESMA rede, com coordenada so onde a distancia esta ligada',
    async () => {
      const rede = await seedNetwork(prisma, tenantContext, 'rede-a');
      const outra = await seedNetwork(prisma, tenantContext, 'rede-b');

      const headers: Record<string, string> = {};
      const response = {
        setHeader: (k: string, v: string) => (headers[k] = v),
      };
      const payload = await tenantContext.runWithTenant(rede.tenantId, () =>
        catalog.branchesOf(rede.centro, response as never),
      );

      expect(payload.branches.map((b) => b.slug).sort()).toEqual(
        [rede.centro.slug, rede.barra.slug].sort(),
      );
      // A filial B da outra rede nunca entra, mesmo publicando.
      expect(payload.branches.map((b) => b.slug)).not.toContain(
        outra.centro.slug,
      );
      // A filial "despublicada" tem slug ativo e fica de fora.
      expect(payload.branches.map((b) => b.slug)).not.toContain(
        rede.escondidaSlug,
      );

      const centro = payload.branches.find((b) => b.slug === rede.centro.slug)!;
      const barra = payload.branches.find((b) => b.slug === rede.barra.slug)!;
      // Centro nao ligou a distancia: sem coordenada. Barra ligou: com.
      expect(centro).not.toHaveProperty('latitude');
      expect(barra).toMatchObject({
        latitude: -22.9,
        longitude: -43.2,
        label: 'Barra',
      });
      expect(headers.ETag).toMatch(/^"[A-Za-z0-9_-]{27}"$/);
    },
  );

  ti(
    'publica so os cupons PUBLICOS desta filial, com a projecao fechada',
    async () => {
      const rede = await seedNetwork(prisma, tenantContext, 'rede-cupom');
      await tenantContext.runWithTenant(rede.tenantId, async () => {
        const fim = new Date(Date.now() + 86_400_000);
        await prisma.coupon.createMany({
          data: [
            {
              tenantId: rede.tenantId,
              branchId: rede.centro.branchId,
              code: 'PUBLICO10',
              type: CouponType.PERCENT,
              percentOff: 10,
              isPublic: true,
              headline: '10% hoje',
              maxRedemptions: 50,
              endsAt: fim,
            },
            {
              tenantId: rede.tenantId,
              branchId: rede.centro.branchId,
              code: 'SECRETO',
              type: CouponType.PERCENT,
              percentOff: 50,
              isPublic: false,
            },
            {
              tenantId: rede.tenantId,
              branchId: rede.barra.branchId,
              code: 'DABARRA',
              type: CouponType.PERCENT,
              percentOff: 5,
              isPublic: true,
              headline: 'So na Barra',
              maxRedemptions: 5,
              endsAt: fim,
            },
          ],
        });
      });

      const payload = await tenantContext.runWithTenant(rede.tenantId, () =>
        catalog.couponsOf(rede.centro),
      );
      expect(payload.coupons.map((c) => c.code)).toEqual(['PUBLICO10']);
      const chaves = Object.keys(payload.coupons[0]);
      for (const proibida of [
        'id',
        'maxRedemptions',
        'redeemedCount',
        'maxRedemptionsPerPhone',
      ]) {
        expect(chaves).not.toContain(proibida);
      }
    },
  );

  ti(
    'o cabecalho v5 publica as chaves novas, nunca o id do tenant nem o motivo da pausa',
    async () => {
      const rede = await seedNetwork(prisma, tenantContext, 'rede-cab');
      await tenantContext.runWithTenant(rede.tenantId, async () => {
        await prisma.branchSettings.updateMany({
          where: { tenantId: rede.tenantId, branchId: rede.centro.branchId },
          data: {
            publicStorePausedUntil: new Date(Date.now() + 3_600_000),
            publicStorePauseReason: 'texto livre do gerente',
            publicHomeVariant: 'PROMO',
          },
        });
        await prisma.storefrontBanner.create({
          data: {
            tenantId: rede.tenantId,
            branchId: rede.centro.branchId,
            title: 'Combo',
            gradientKey: 'ember',
            emoji: '🍕',
            targetKind: 'SCREEN',
            targetRef: 'coupons',
          },
        });
      });

      const controller = new PublicStoreController(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        prisma,
        {} as never,
        {} as never,
        {} as never,
        config,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        OPEN_STORE_ACCOUNT_GATE,
        vitrine,
      );
      const payload = (await tenantContext.runWithTenant(rede.tenantId, () =>
        controller.store(rede.centro),
      )) as Record<string, unknown>;

      expect(payload).toMatchObject({
        network: { name: 'Rede Teste' },
        branchLabel: 'Centro',
        variants: { home: 'PROMO', product: 'PAGE', checkout: 'SINGLE' },
        capabilities: expect.objectContaining({
          branches: true,
          table: false,
        }) as unknown,
        fulfillment: expect.objectContaining({ table: false }) as unknown,
        location: null,
        rating: null,
        loyalty: null,
        welcomeCoupon: null,
      });
      expect(payload.banners).toEqual([
        expect.objectContaining({
          title: 'Combo',
          targetKind: 'SCREEN',
          targetRef: 'coupons',
        }),
      ]);
      expect(typeof payload.tenantRef).toBe('string');
      expect(JSON.stringify(payload)).not.toContain(rede.tenantId);
      expect(JSON.stringify(payload)).not.toContain('texto livre do gerente');
      expect(payload).not.toHaveProperty('iconUrl');
      expect(payload).not.toHaveProperty('publicStorePauseReason');
    },
  );

  ti(
    'a mesa responde 404 uniforme sem QR ativo, mesmo com a capacidade ligada',
    async () => {
      const rede = await seedNetwork(prisma, tenantContext, 'rede-mesa');
      await tenantContext.runWithTenant(rede.tenantId, () =>
        prisma.branchSettings.updateMany({
          where: { tenantId: rede.tenantId, branchId: rede.centro.branchId },
          data: { publicOrderAcceptsTable: true },
        }),
      );
      await expect(
        tenantContext.runWithTenant(rede.tenantId, () =>
          catalog.tableOf(rede.centro, 'x'.repeat(32)),
        ),
      ).rejects.toMatchObject({ status: 404 });
    },
  );
});

/**
 * Uma rede com DUAS filiais publicando (Centro sem distancia, Barra com) e uma
 * terceira com slug ativo mas despublicada. Cada chamada cria um tenant novo.
 */
async function seedNetwork(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  prefix: string,
) {
  const tenantId = randomUUID();
  await tenantContext.runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Criar tenant global da fixture no banco descartavel',
    },
    () =>
      prisma.tenant.create({
        data: {
          id: tenantId,
          name: 'Restaurante',
          slug: `t-${randomUUID()}`,
          publicNetworkName: 'Rede Teste',
        },
      }),
  );

  return tenantContext.runWithTenant(tenantId, async () => {
    const seedBranch = async (input: {
      name: string;
      label: string | null;
      slug: string;
      published: boolean;
      showDistance: boolean;
      coordinates: boolean;
    }): Promise<ResolvedStore & { branchId: string }> => {
      const branchId = randomUUID();
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: input.name,
          slug: `${input.name.toLowerCase()}-${randomUUID().slice(0, 6)}`,
          publicOrderingEnabled: input.published,
          publicStoreLabel: input.label,
          latitude: input.coordinates ? -22.9 : null,
          longitude: input.coordinates ? -43.2 : null,
        },
      });
      await prisma.branchSettings.create({
        data: {
          tenantId,
          branchId,
          publicOrderAcceptsPickup: true,
          publicShowDistance: input.showDistance,
        },
      });
      await prisma.branchStorefrontSlug.create({
        data: { slug: input.slug, tenantId, branchId, createdBy: 'seed' },
      });
      return {
        tenantId,
        branchId,
        slug: input.slug,
        name: input.name,
        logoUrl: null,
        addressLabel: null,
        contactPhone: null,
        coverUrl: null,
        description: null,
        timezone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      };
    };

    const suffix = randomUUID().slice(0, 8);
    const centro = await seedBranch({
      name: 'Centro',
      label: null,
      slug: `${prefix}-centro-${suffix}`,
      published: true,
      showDistance: false,
      coordinates: true,
    });
    const barra = await seedBranch({
      name: 'Barra',
      label: 'Barra',
      slug: `${prefix}-barra-${suffix}`,
      published: true,
      showDistance: true,
      coordinates: true,
    });
    const escondida = await seedBranch({
      name: 'Escondida',
      label: null,
      slug: `${prefix}-escondida-${suffix}`,
      published: false,
      showDistance: true,
      coordinates: true,
    });
    return { tenantId, centro, barra, escondidaSlug: escondida.slug };
  });
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      const values: Record<string, unknown> = {
        DATABASE_URL: databaseUrl,
        DATABASE_POOL_SIZE: 3,
        NODE_ENV: 'test',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_COUPON: 'true',
        PUBLIC_TABLE: 'true',
        PUBLIC_STORE_TOKEN_SECRET: 'ab'.repeat(32),
      };
      return key in values ? values[key] : fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
