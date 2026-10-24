import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { FiscalCodesService } from './fiscal-codes.service';
import { productViews } from './fiscal-catalog';
import {
  beginFiscalConfigurationChange,
  fiscalConfigurationHash,
  recordFiscalConfigurationChange,
  resolveFiscalConfiguration,
} from './fiscal-configuration';
import { fiscalTaxRuleDay } from './fiscal-tax-period';

jest.setTimeout(120_000);

describe('fiscal temporal configuration against PostgreSQL', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let categoryId: string;
  let productId: string;
  let user: JwtPayload;
  const fixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => fixture);

  beforeAll(async () => {
    const url = process.env.DATABASE_URL;
    if (
      !url ||
      !/^mawall_test_[a-z0-9_]+$/iu.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    prisma = harness.createPrisma({
      get: (key: string, fallback?: unknown) =>
        key === 'DATABASE_URL'
          ? url
          : key === 'NODE_ENV'
            ? 'test'
            : key === 'DATABASE_POOL_SIZE'
              ? 4
              : fallback,
      getOrThrow: () => url,
    } as ConfigService);
    await prisma.onModuleInit();
  });
  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: { id: tenantId, name: 'Temporal fiscal', slug: tenantId },
    });
    await harness.runInTenant(tenantId, async () => {
      const branch = await prisma.branch.create({
        data: { tenantId, name: 'Filial', slug: randomUUID() },
      });
      branchId = branch.id;
      const category = await prisma.category.create({
        data: { tenantId, branchId, name: 'Bebidas' },
      });
      categoryId = category.id;
      const product = await prisma.product.create({
        data: {
          tenantId,
          branchId,
          categoryId,
          name: 'Agua',
          sku: 'AG-1',
          priceCents: 1000,
        },
      });
      productId = product.id;
      await prisma.branchFiscalProfile.create({
        data: {
          tenantId,
          branchId,
          state: 'SP',
          taxRegime: 3,
          certificateFingerprint: 'f'.repeat(64),
          certificateValidUntil: new Date('2027-12-31T00:00:00Z'),
          issuerCompanyRef: '424242',
        },
      });
      await prisma.categoryFiscalCode.create({
        data: {
          tenantId,
          branchId,
          categoryId,
          ncm: '22021000',
          cfop: '5102',
          cstIcms: '00',
          origin: 0,
          unit: 'UN',
          icmsRate: '18.0000',
          source: 'MANUAL',
        },
      });
    });
    user = {
      sub: 'operator',
      tenantId,
      branchId,
      email: 'test@mawall.invalid',
    };
  });
  // Append-only evidence intentionally survives tenant-delete operations. This
  // database is disposable; the runner drops it after the entire suite.
  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  const scope = () => ({ tenantId, branchId });
  const context = (date = new Date()) => ({
    asOfDay: fiscalTaxRuleDay({ state: 'SP', date })!,
    state: 'SP',
    taxRegime: 3,
    operation: 'NFC_E_RETAIL' as const,
  });
  const resolve = (date = new Date()) =>
    prisma.$transaction((tx) =>
      resolveFiscalConfiguration(
        tx,
        scope(),
        context(date),
        { productIds: [productId] },
        date,
      ),
    );
  const codes = () =>
    new FiscalCodesService(prisma, new AuditLogService(prisma), {
      emitToBranch: jest.fn(),
    } as never);

  ti(
    'observes legacy data only now and excludes operational credentials',
    async () => {
      const before = new Date();
      const first = await resolve();
      const profile = await prisma.fiscalConfigurationRevision.findFirstOrThrow(
        {
          where: {
            tenantId,
            branchId,
            id: first.profileRevisionId,
          },
        },
      );
      expect(JSON.stringify(profile.content)).not.toContain('424242');
      expect(JSON.stringify(profile.content)).not.toContain('fingerprint');
      const activations = await prisma.fiscalConfigurationActivation.findMany({
        where: { tenantId, branchId },
      });
      expect(activations).toHaveLength(3);
      expect(
        activations.every(
          (row) =>
            row.reason === 'LEGACY_OBSERVED' && row.activatedAt >= before,
        ),
      ).toBe(true);
      const yesterday = new Date(before.getTime() - 86_400_000);
      await expect(resolve(yesterday)).rejects.toMatchObject({
        response: { code: 'FISCAL_CONFIGURATION_UNAVAILABLE' },
      });
    },
  );

  ti(
    'preserves zero override, clear-to-inherit and immutable prior revision',
    async () => {
      const first = await resolve();
      await codes().putProductCodes(user, productId, { icmsRate: '0.0000' });
      const own = await resolve();
      expect(productViews(own.catalog)[0].effective.icmsRate).toBe('0.0000');
      expect(own.productRevisionIds[productId]).not.toBe(
        first.productRevisionIds[productId],
      );
      await codes().clearProductCodes(user, productId);
      const inherited = await resolve();
      expect(productViews(inherited.catalog)[0].effective.icmsRate).toBe(
        '18.0000',
      );
      const prior = await prisma.fiscalConfigurationRevision.findFirstOrThrow({
        where: {
          tenantId,
          branchId,
          id: own.productRevisionIds[productId],
        },
      });
      expect(prior.content).toMatchObject({
        product: { codes: { icmsRate: '0.0000' } },
      });
      await expect(
        prisma.fiscalConfigurationRevision.updateMany({
          where: { tenantId, branchId, id: prior.id },
          data: { contentHash: '0'.repeat(64) },
        }),
      ).rejects.toThrow();
    },
  );

  ti(
    'writes only changed product evidence and deduplicates identical content',
    async () => {
      await resolve();
      const before = await prisma.fiscalConfigurationRevision.count({
        where: { tenantId, branchId },
      });
      await codes().putProductCodes(user, productId, { ncm: '20091200' });
      expect(
        await prisma.fiscalConfigurationRevision.count({
          where: { tenantId, branchId },
        }),
      ).toBe(before + 1);
      const count = await prisma.fiscalConfigurationActivation.count({
        where: { tenantId, branchId },
      });
      await codes().putProductCodes(user, productId, { ncm: '20091200' });
      expect(
        await prisma.fiscalConfigurationActivation.count({
          where: { tenantId, branchId },
        }),
      ).toBe(count);
    },
  );

  ti(
    'rolls back the mutable codes and new revision when publication is rejected',
    async () => {
      const first = await resolve();
      const revisionCount = await prisma.fiscalConfigurationRevision.count({
        where: { tenantId, branchId },
      });
      const activationCount = await prisma.fiscalConfigurationActivation.count({
        where: { tenantId, branchId },
      });
      await expect(
        prisma.$transaction(async (tx) => {
          const publication = {
            actorId: user.sub,
            // Force a real database constraint failure after the projection
            // and content revision have already been written in this tx.
            reason: ' ',
          };
          await beginFiscalConfigurationChange(tx, scope(), publication);
          await tx.productFiscalCode.create({
            data: {
              tenantId,
              branchId,
              productId,
              ncm: '20091200',
              source: 'MANUAL',
            },
          });
          await recordFiscalConfigurationChange(tx, scope(), publication, {
            productIds: [productId],
          });
        }),
      ).rejects.toThrow('FiscalConfigurationActivation_reason_check');
      expect(
        await prisma.productFiscalCode.findUnique({
          where: { tenantId_branchId_productId: { ...scope(), productId } },
        }),
      ).toBeNull();
      expect(
        await prisma.fiscalConfigurationRevision.count({
          where: { tenantId, branchId },
        }),
      ).toBe(revisionCount);
      expect(
        await prisma.fiscalConfigurationActivation.count({
          where: { tenantId, branchId },
        }),
      ).toBe(activationCount);
      expect((await resolve()).configurationHash).toBe(first.configurationHash);
    },
  );

  ti(
    'serializes concurrent CSV and manual edits without a mixed inherited view',
    async () => {
      await resolve();
      await Promise.all([
        codes().importCodes(user, {
          csv: 'TIPO;CATEGORIA;NCM\nCATEGORIA;Bebidas;20091200',
        }),
        codes().putProductCodes(user, productId, { icmsRate: '0.0000' }),
      ]);
      const current = await resolve();
      expect(productViews(current.catalog)[0].effective).toMatchObject({
        ncm: '20091200',
        icmsRate: '0.0000',
      });
      const activations = await prisma.fiscalConfigurationActivation.findMany({
        where: { tenantId, branchId },
      });
      expect(
        activations.filter((row) => row.previousActivationId !== null),
      ).toHaveLength(2);
    },
  );

  ti(
    'preserves deleted category/product history with explicit tombstones',
    async () => {
      const first = await resolve();
      await prisma.$transaction(async (tx) => {
        const publication = { actorId: user.sub, reason: 'PRODUCT_REMOVED' };
        await beginFiscalConfigurationChange(tx, scope(), publication);
        await tx.product.deleteMany({
          where: { tenantId, branchId, id: productId },
        });
        await recordFiscalConfigurationChange(tx, scope(), publication, {
          productIds: [productId],
          categoryIds: [],
        });
      });
      const next = await resolve();
      expect(next.catalog.products).toEqual([]);
      expect(
        await prisma.fiscalConfigurationRevision.findFirst({
          where: {
            tenantId,
            branchId,
            id: first.productRevisionIds[productId],
          },
        }),
      ).not.toBeNull();
    },
  );

  ti(
    'does not apply a future boundary to today or leak another branch',
    async () => {
      const first = await resolve();
      const previous =
        await prisma.fiscalConfigurationActivation.findFirstOrThrow({
          where: {
            tenantId,
            branchId,
            kind: 'PRODUCT',
            entityId: productId,
          },
        });
      const future = new Date(Date.now() + 86_400_000);
      const content = { deleted: true };
      await prisma.$transaction(async (tx) => {
        await beginFiscalConfigurationChange(tx, scope(), {
          actorId: user.sub,
          reason: 'TEST_FUTURE',
        });
        const revision = await tx.fiscalConfigurationRevision.create({
          data: {
            tenantId,
            branchId,
            kind: 'PRODUCT',
            entityId: productId,
            content,
            contentHash: fiscalConfigurationHash(content),
          },
        });
        await tx.fiscalConfigurationActivation.create({
          data: {
            tenantId,
            branchId,
            kind: 'PRODUCT',
            entityId: productId,
            revisionId: revision.id,
            state: 'SP',
            taxRegime: 3,
            operation: 'NFC_E_RETAIL',
            effectiveFromDay: context(future).asOfDay,
            actorId: user.sub,
            reason: 'TEST_FUTURE',
            previousActivationId: previous.id,
          },
        });
      });
      expect((await resolve()).productRevisionIds).toEqual(
        first.productRevisionIds,
      );
      // A prepared future boundary does not consume today's successor slot.
      await codes().putProductCodes(user, productId, { ncm: '20091200' });
      expect(productViews((await resolve()).catalog)[0].effective.ncm).toBe(
        '20091200',
      );
      await expect(
        prisma.$transaction((tx) =>
          resolveFiscalConfiguration(
            tx,
            {
              tenantId,
              branchId: randomUUID(),
            },
            context(),
          ),
        ),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_CONFIGURATION_UNAVAILABLE' },
      });
    },
  );

  ti(
    'rejects divergent successors and cross-entity revision references',
    async () => {
      await resolve();
      const previous =
        await prisma.fiscalConfigurationActivation.findFirstOrThrow({
          where: {
            tenantId,
            branchId,
            kind: 'PRODUCT',
            entityId: productId,
          },
        });
      await codes().putProductCodes(user, productId, { ncm: '20091200' });
      const duplicate = {
        tenantId,
        branchId,
        kind: 'PRODUCT',
        entityId: productId,
        revisionId: previous.revisionId,
        state: 'SP',
        taxRegime: 3,
        operation: 'NFC_E_RETAIL',
        effectiveFromDay: context().asOfDay,
        reason: 'CONFLICTING_SUCCESSOR',
        previousActivationId: previous.id,
      };
      await expect(
        prisma.fiscalConfigurationActivation.create({ data: duplicate }),
      ).rejects.toThrow();
      await expect(
        prisma.fiscalConfigurationActivation.create({
          data: {
            ...duplicate,
            previousActivationId: null,
            entityId: randomUUID(),
          },
        }),
      ).rejects.toThrow();
    },
  );
});
