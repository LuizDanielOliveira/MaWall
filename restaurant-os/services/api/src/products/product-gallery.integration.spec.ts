import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { PublicMenuService } from '../public-store/public-menu.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { ProductsService } from './products.service';

jest.setTimeout(30_000);

describe('product gallery persisted in PostgreSQL', () => {
  const harness = new TenantIntegrationHarness();
  const tenantIds = new Set<string>();
  let prisma: PrismaService;
  let sql: Client;
  let products: ProductsService;
  let menu: PublicMenuService;
  let tenantId: string;
  let branchId: string;
  const cover = 'https://cdn.example.com/cover.jpg';
  const video = 'https://cdn.example.com/dish.mp4';
  const gallery = [
    'https://cdn.example.com/front',
    'https://cdn.example.com/side?width=1200',
  ];
  const ti = defineTenantIntegrationTest(() => ({
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  }));
  const user = () => ({ sub: randomUUID(), tenantId, branchId }) as never;
  const store = () => ({ tenantId, branchId }) as never;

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
    const pgUrl = new URL(databaseUrl);
    if (
      decodeURIComponent(pgUrl.pathname.slice(1)) !== disposableDb ||
      (pgUrl.searchParams.has('schema') &&
        pgUrl.searchParams.get('schema') !== 'public')
    ) {
      throw new Error(
        'This suite requires the runner disposable database and public schema',
      );
    }
    prisma = harness.createPrisma(
      new ConfigService({
        DATABASE_URL: databaseUrl,
        DATABASE_POOL_SIZE: 2,
        NODE_ENV: 'test',
      }),
    );
    await prisma.onModuleInit();
    pgUrl.searchParams.delete('schema');
    sql = new Client({ connectionString: pgUrl.toString() });
    await sql.connect();
    await sql.query('SET search_path TO public');
    products = new ProductsService(
      prisma,
      { emitToBranch: jest.fn() } as never,
      new AuditLogService(prisma),
    );
    menu = new PublicMenuService(prisma);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Gallery test',
        slug: `gallery-${randomUUID()}`,
      },
    });
    tenantIds.add(tenantId);
    await harness.runInTenant(tenantId, () =>
      prisma.branch.create({
        data: { id: branchId, tenantId, name: 'Centro', slug: 'centro' },
      }),
    );
  });

  afterEach(async () => {
    for (const id of tenantIds) {
      await harness.runInTenant(id, () =>
        prisma.tenant.deleteMany({ where: { id } }),
      );
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await sql?.end();
    await prisma?.onModuleDestroy();
  });

  ti(
    'gives legacy SQL inserts the database default and keeps their photo/video',
    async () => {
      // The old insert shape omits the new column entirely: no Prisma default
      // can hide a missing PostgreSQL default or a nullable array here.
      const id = randomUUID();
      const result = await sql.query<{ galleryImageUrls: string[] }>(
        `INSERT INTO "Product" ("id", "tenantId", "branchId", "name", "priceCents", "imageUrl", "videoUrl", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW()) RETURNING "galleryImageUrls"`,
        [id, tenantId, branchId, 'Legacy dish', 1200, cover, video],
      );
      expect(result.rows[0].galleryImageUrls).toEqual([]);
      expect(await products.findOne(user(), id)).toEqual(
        expect.objectContaining({
          galleryImageUrls: [],
          imageUrl: cover,
          videoUrl: video,
        }),
      );
      const publicItem = (await menu.build(store())).categories[0].items[0];
      expect(publicItem).toEqual(
        expect.objectContaining({
          galleryImageUrls: [],
          imageUrl: cover,
          videoUrl: video,
        }),
      );
      await expect(
        sql.query(
          'UPDATE "Product" SET "galleryImageUrls" = NULL WHERE "id" = $1 AND "tenantId" = $2',
          [id, tenantId],
        ),
      ).rejects.toMatchObject({ code: '23502' });
    },
  );

  ti(
    'round-trips create, reorder, omitted update and clear through the real public projection',
    async () => {
      const created = await products.create(user(), {
        name: 'Prato',
        priceCents: 1200,
        imageUrl: cover,
        videoUrl: video,
        galleryImageUrls: [' HTTPS://CDN.EXAMPLE.COM.:443/front ', gallery[1]],
      });
      const readPersisted = () =>
        prisma.product.findFirstOrThrow({
          where: { id: created.id, tenantId, branchId },
        });
      expect((await readPersisted()).galleryImageUrls).toEqual(gallery);
      expect(await products.findAll(user())).toEqual([
        expect.objectContaining({ galleryImageUrls: gallery }),
      ]);
      const first = await menu.build(store());
      expect(first.categories[0].items[0].galleryImageUrls).toEqual(gallery);
      const reversed = [...gallery].reverse();
      await products.update(user(), created.id, { galleryImageUrls: reversed });
      expect((await readPersisted()).galleryImageUrls).toEqual(reversed);
      const second = await menu.build(store());
      expect(second.categories[0].items[0].galleryImageUrls).toEqual(reversed);
      expect(second.etag).not.toBe(first.etag);
      await products.update(user(), created.id, { description: 'Atualizada' });
      expect((await readPersisted()).galleryImageUrls).toEqual(reversed);
      const beforeClear = await menu.build(store());
      await products.update(user(), created.id, { galleryImageUrls: [] });
      expect(await readPersisted()).toEqual(
        expect.objectContaining({
          galleryImageUrls: [],
          imageUrl: cover,
          videoUrl: video,
        }),
      );
      const cleared = await menu.build(store());
      expect(cleared.categories[0].items[0].galleryImageUrls).toEqual([]);
      expect(cleared.etag).not.toBe(beforeClear.etag);
    },
  );

  ti(
    'rejects invalid direct service input without replacing persisted images',
    async () => {
      const created = await products.create(user(), {
        name: 'Prato',
        priceCents: 1200,
        galleryImageUrls: gallery,
      });
      for (const value of [
        null,
        ['http://cdn.example.com/front'],
        [gallery[0], gallery[0]],
      ]) {
        await expect(
          products.update(user(), created.id, {
            galleryImageUrls: value,
          } as never),
        ).rejects.toThrow();
      }
      expect(
        (
          await prisma.product.findFirstOrThrow({
            where: { id: created.id, tenantId, branchId },
          })
        ).galleryImageUrls,
      ).toEqual(gallery);
    },
  );
});
