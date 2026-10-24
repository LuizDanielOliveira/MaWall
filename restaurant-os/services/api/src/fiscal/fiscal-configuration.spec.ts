import { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { resolveTenantRawSqlIntent } from '../database/tenant-guard.extension';
import {
  assertFiscalConfigurationContext,
  fiscalConfigurationHash,
  FiscalConfigurationUnavailableError,
  recordFiscalConfigurationChange,
  resolveFiscalConfiguration,
  type FiscalConfigurationContext,
} from './fiscal-configuration';
import { fiscalTaxRuleDay } from './fiscal-tax-period';

const context: FiscalConfigurationContext = {
  asOfDay: '2026-10-23',
  state: 'SP',
  taxRegime: 3,
  operation: 'NFC_E_RETAIL',
};

describe('fiscal configuration identity and civil context', () => {
  it('hashes normalized objects independent of property insertion order', () => {
    expect(fiscalConfigurationHash({ b: { z: 0, a: null }, a: 1 })).toBe(
      fiscalConfigurationHash({ a: 1, b: { a: null, z: 0 } }),
    );
    expect(
      fiscalConfigurationHash({ observedAt: new Date('2026-10-23T12:00:00Z') }),
    ).toBe(fiscalConfigurationHash({ observedAt: '2026-10-23T12:00:00.000Z' }));
  });

  it('never equates absent, null and explicit zero in a fiscal revision', () => {
    const hashes = [
      fiscalConfigurationHash({}),
      fiscalConfigurationHash({ origin: null }),
      fiscalConfigurationHash({ origin: 0 }),
      fiscalConfigurationHash({ cbsRate: '0.0000' }),
    ];
    expect(new Set(hashes).size).toBe(4);
  });

  it.each([
    { asOfDay: '2026-02-30' },
    { asOfDay: '2026-1-01' },
    { state: '' },
    { state: 'ZZ' },
    { taxRegime: 0 },
    { taxRegime: 5 },
    { operation: 'UNKNOWN' },
  ])('rejects a malformed issuance context: %p', (patch) => {
    try {
      assertFiscalConfigurationContext({
        ...context,
        ...patch,
      } as FiscalConfigurationContext);
      throw new Error('context unexpectedly accepted');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'FISCAL_CONFIGURATION_CONTEXT_INVALID',
      });
    }
  });

  it('uses emitter civil day at the SP/AC new-year frontier', () => {
    const date = new Date('2027-01-01T03:30:00Z');
    expect(fiscalTaxRuleDay({ state: 'SP', date })).toBe('2027-01-01');
    expect(fiscalTaxRuleDay({ state: 'AC', date })).toBe('2026-12-31');
    expect(() => assertFiscalConfigurationContext(context)).not.toThrow();
  });

  it.each([undefined, [], ['product-1']])(
    'keeps every configuration lookup accepted by the tenant SQL guard: %p',
    async (productIds) => {
      const tenantId = 'tenant-1';
      const query = jest.fn((statement: Prisma.Sql) => {
        expect(
          resolveTenantRawSqlIntent('$queryRaw', statement, tenantId),
        ).not.toBeNull();
        return Promise.resolve([]);
      });
      const tx = {
        $queryRaw: query,
        branchFiscalProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      await expect(
        resolveFiscalConfiguration(
          tx as never,
          {
            tenantId,
            branchId: 'branch-1',
          },
          context,
          { productIds },
        ),
      ).rejects.toBeInstanceOf(FiscalConfigurationUnavailableError);
      expect(query).toHaveBeenCalledTimes(productIds?.length ? 3 : 2);
    },
  );

  it('keeps publication scoped and writes one successor for repeated import targets', async () => {
    const tenantId = 'tenant-1';
    const profile = { state: 'SP', taxRegime: 3 };
    const contentHash = fiscalConfigurationHash({ deleted: true });
    const query = jest.fn((statement: Prisma.Sql) => {
      expect(resolveTenantRawSqlIntent('$queryRaw', statement, tenantId)).toBe(
        'tenant-predicate',
      );
      return Promise.resolve([]);
    });
    const tx = {
      $queryRaw: query,
      branchFiscalProfile: { findUnique: jest.fn().mockResolvedValue(profile) },
      fiscalConfigurationActivation: {
        findFirst: jest.fn().mockResolvedValue({ id: 'profile-activation' }),
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      fiscalConfigurationRevision: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'revision-product',
            kind: 'PRODUCT',
            entityId: 'product-1',
            contentHash,
          },
          {
            id: 'revision-category',
            kind: 'CATEGORY',
            entityId: 'category-1',
            contentHash,
          },
        ]),
      },
      category: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn().mockResolvedValue([]) },
      categoryFiscalCode: { findMany: jest.fn().mockResolvedValue([]) },
      productFiscalCode: { findMany: jest.fn().mockResolvedValue([]) },
    };
    await recordFiscalConfigurationChange(
      tx as never,
      { tenantId, branchId: 'branch-1' },
      {
        actorId: 'operator',
        reason: 'ENTITIES_DELETED',
      },
      {
        categoryIds: ['category-1', 'category-1'],
        productIds: ['product-1', 'product-1'],
      },
    );
    expect(query).toHaveBeenCalledTimes(2);
    expect(tx.fiscalConfigurationActivation.createMany).toHaveBeenCalledTimes(
      1,
    );
    expect(tx.fiscalConfigurationActivation.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ kind: 'CATEGORY', entityId: 'category-1' }),
        expect.objectContaining({ kind: 'PRODUCT', entityId: 'product-1' }),
      ],
    });
    expect(tx.fiscalConfigurationRevision.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ kind: 'CATEGORY', entityId: 'category-1' }),
        expect.objectContaining({ kind: 'PRODUCT', entityId: 'product-1' }),
      ],
      skipDuplicates: true,
    });
  });
});
