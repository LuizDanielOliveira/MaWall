import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  TenantIntegrationHarness,
  defineTenantIntegrationTest,
} from '../testing/tenant-integration-harness';
import { CustomersService } from '../customers/customers.service';
import { ProductsService } from './products.service';

jest.setTimeout(90_000);

describe('Portuguese commercial search corpus on PostgreSQL', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantId = `search-${randomUUID()}`;
  const scoped = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => scoped);
  let prisma: PrismaService;
  let branchId: string;
  let products: ProductsService;
  let customers: CustomersService;
  const pids = Array.from({ length: 6 }, () => randomUUID());
  const cids = Array.from({ length: 3 }, () => randomUUID());
  beforeAll(async () => {
    if (!/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? ''))
      throw new Error('Disposable database required');
    prisma = new PrismaService(
      new ConfigService({ ...process.env, DATABASE_POOL_SIZE: 4 }),
      fixture.tenantContext,
    );
    await prisma.$connect();
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: 'Search corpus', slug: tenantId },
    });
    await scoped.runInTenant(async () => {
      branchId = (
        await prisma.branch.create({
          data: { tenantId, name: 'Synthetic', slug: randomUUID() },
        })
      ).id;
      const otherBranch = await prisma.branch.create({
        data: { tenantId, name: 'Foreign branch', slug: randomUUID() },
      });
      const category = await prisma.category.create({
        data: { tenantId, branchId, name: 'Bebidas geladas', sortOrder: 1 },
      });
      const station = await prisma.kitchenStation.create({
        data: { tenantId, branchId, name: 'Cozinha Quente' },
      });
      await prisma.product.createMany({
        data: [
          { id: pids[0], name: 'Café coado', sku: 'CF-001', sortOrder: 2 },
          { id: pids[1], name: 'Açaí na tigela', sku: 'AC-002', sortOrder: 3 },
          {
            id: pids[2],
            name: 'Pão de queijo',
            kitchenStationId: station.id,
            sortOrder: 1,
          },
          {
            id: pids[3],
            name: 'Suco de limão',
            description: 'Sem açúcar',
            categoryId: category.id,
            sortOrder: 0,
          },
          { id: pids[4], name: 'Pizza família', sku: 'PZ-004', sortOrder: 4 },
          { id: pids[5], name: 'Queijo especial', sortOrder: 9 },
          ...Array.from({ length: 3000 }, (_, i) => ({
            id: randomUUID(),
            name: `Item sintético ${i}`,
            sortOrder: 100,
          })),
        ].map((item) => ({ ...item, tenantId, branchId, priceCents: 1990 })),
      });
      await prisma.product.create({
        data: {
          tenantId,
          branchId: otherBranch.id,
          name: 'Café coado',
          priceCents: 1990,
        },
      });
      await prisma.customer.createMany({
        data: [
          { id: cids[0], name: 'José Silva', phone: '(11) 99876-5432' },
          { id: cids[1], name: 'João Santos', phone: '21998765432' },
          { id: cids[2], name: 'Maria Teste', email: 'maria@mawall.invalid' },
          ...Array.from({ length: 3000 }, (_, i) => ({
            id: randomUUID(),
            name: `Pessoa sintética ${i}`,
          })),
        ].map((item) => ({ ...item, tenantId, branchId })),
      });
    });
    products = new ProductsService(prisma, {} as never, {} as never);
    customers = new CustomersService(prisma, {} as never, {} as never);
  });
  afterAll(async () => {
    if (prisma) {
      await scoped.runInTenant(() =>
        prisma.tenant.deleteMany({ where: { id: tenantId } }),
      );
      await prisma.onModuleDestroy();
    }
  });

  ti(
    'measures judged accent, partial, phone, SKU, category and commercial-order cases',
    async () => {
      const actor = { sub: 'synthetic', tenantId, branchId } as never;
      const corpus = [
        {
          kind: 'product',
          query: 'cafe',
          expected: [pids[0]],
          rule: 'accent-insensitive',
        },
        {
          kind: 'product',
          query: 'AÇAI',
          expected: [pids[1]],
          rule: 'case-and-accent',
        },
        {
          kind: 'product',
          query: 'pao',
          expected: [pids[2]],
          rule: 'nasal-accent',
        },
        {
          kind: 'product',
          query: 'sem acucar',
          expected: [pids[3]],
          rule: 'description',
        },
        {
          kind: 'product',
          query: 'PZ-004',
          expected: [pids[4]],
          rule: 'exact-SKU',
        },
        {
          kind: 'product',
          query: 'geladas',
          expected: [pids[3]],
          rule: 'category',
        },
        {
          kind: 'product',
          query: 'quente',
          expected: [pids[2]],
          rule: 'kitchen-station',
        },
        {
          kind: 'product',
          query: 'quei',
          expected: [pids[2], pids[5]],
          rule: 'partial-commercial-order',
        },
        {
          kind: 'product',
          query: 'café',
          expected: [pids[0]],
          rule: 'accented-control',
        },
        {
          kind: 'customer',
          query: 'jose',
          expected: [cids[0]],
          rule: 'person-accent',
        },
        {
          kind: 'customer',
          query: 'joao',
          expected: [cids[1]],
          rule: 'person-nasal-accent',
        },
        {
          kind: 'customer',
          query: '11998765432',
          expected: [cids[0]],
          rule: 'stored-formatted-phone',
        },
        {
          kind: 'customer',
          query: '(21) 99876-5432',
          expected: [cids[1]],
          rule: 'query-formatted-phone',
        },
        {
          kind: 'customer',
          query: 'MARIA@MAWALL',
          expected: [cids[2]],
          rule: 'email-partial-case',
        },
        {
          kind: 'customer',
          query: 'Silva',
          expected: [cids[0]],
          rule: 'name-partial',
        },
      ];
      const results = [];
      for (const entry of corpus) {
        const times: number[] = [];
        let ids: string[] = [];
        for (let sample = 0; sample < 6; sample++) {
          const start = performance.now();
          const rows =
            entry.kind === 'product'
              ? await products.findAll(actor, { search: entry.query })
              : await customers.findAll(actor, {
                  search: entry.query,
                  page: 1,
                  limit: 50,
                });
          if (sample > 0) times.push(performance.now() - start);
          ids = rows.map((row) => row.id);
        }
        const truePositives = ids.filter((id) =>
          entry.expected.includes(id),
        ).length;
        const exact = JSON.stringify(ids) === JSON.stringify(entry.expected);
        times.sort((a, b) => a - b);
        results.push({
          kind: entry.kind,
          query: entry.query,
          rule: entry.rule,
          expectedCount: entry.expected.length,
          returnedCount: ids.length,
          recall: truePositives / entry.expected.length,
          precision: ids.length ? truePositives / ids.length : null,
          exactOrderedMatch: exact,
          p50Ms: times[2],
          p95Ms: times[4],
          samples: times.length,
        });
        if (
          entry.rule === 'partial-commercial-order' ||
          entry.rule === 'exact-SKU'
        )
          expect(ids).toEqual(entry.expected);
        expect(ids).toEqual(entry.expected);
      }
      const candidateFilterPlan = await prisma.$queryRaw(Prisma.sql`
        EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
        SELECT "id" FROM "Product" WHERE "tenantId" = ${tenantId} AND "branchId" = ${branchId}
          AND "searchFolded" ILIKE ${'%cafe%'}
      `);
      if (process.env.SEARCH_CORPUS_OUTPUT)
        writeFileSync(
          process.env.SEARCH_CORPUS_OUTPUT,
          JSON.stringify(
            {
              schemaVersion: 1,
              observedAt: new Date().toISOString(),
              node: process.version,
              platform: process.platform,
              fixture: {
                products: 3006,
                customers: 3003,
                foreignBranchProducts: 1,
                pool: 4,
              },
              limits:
                'Synthetic Portuguese corpus, local PostgreSQL, five warm samples per query; no production-volume guarantee or field CWV.',
              exactCases: results.filter((row) => row.exactOrderedMatch).length,
              totalCases: results.length,
              results,
              candidateFilterPlan,
              planScope:
                'Candidate product text filter only; excludes relational OR and result enrichment. No new index selected from this small synthetic plan.',
            },
            null,
            2,
          ),
        );
    },
  );

  ti(
    'keeps generated fields current for legacy writes and uses the same composed PT normalization',
    async () => {
      const actor = { sub: 'synthetic', tenantId, branchId } as never;
      await prisma.product.updateMany({
        where: { tenantId, branchId, id: pids[0] },
        data: { name: 'Cafe\u0301 extra', sku: 'XT-991' },
      });
      expect(
        (await products.findAll(actor, { search: 'cafe extra' })).map(
          (row) => row.id,
        ),
      ).toEqual([pids[0]]);
      expect(
        (await products.findAll(actor, { search: 'xt-991' })).map(
          (row) => row.id,
        ),
      ).toEqual([pids[0]]);
      await prisma.customer.updateMany({
        where: { tenantId, branchId, id: cids[0] },
        data: { name: 'André Costa', phone: '+55 (31) 99999-1234' },
      });
      const found = await customers.findAll(actor, {
        search: '5531999991234',
        page: 1,
        limit: 50,
      });
      expect(found.map((row) => row.id)).toEqual([cids[0]]);
      expect(found[0]).not.toHaveProperty('searchFolded');
      expect(found[0]).not.toHaveProperty('searchPhone');
      const normalized = await prisma.$queryRaw<
        Array<{ folded: string }>
      >(Prisma.sql`
      SELECT mawall_search_fold("name") AS folded FROM "Customer"
      WHERE "tenantId" = ${tenantId} AND "branchId" = ${branchId} AND "id" = ${cids[0]}
    `);
      expect(normalized).toEqual([{ folded: 'andre costa' }]);
    },
  );
});
