import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { UnprocessableEntityException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { MediaService } from './media.service';
import {
  buildStorageKey,
  type StorageAdapter,
  type MediaContentType,
} from './media-storage';

// Real PostgreSQL persistence and unique-key races. The R2 transport is covered
// separately by workerd: this fixture deliberately supplies a storage adapter.
describe('media confirmation persistence and isolation', () => {
  const context = new TenantContextService();
  const tenantId = randomUUID();
  const user: JwtPayload = {
    sub: randomUUID(),
    tenantId,
    branchId: randomUUID(),
    email: 'media@example.test',
  };
  let first: PrismaService;
  let second: PrismaService;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const database = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !database ||
      !/^mawall_test_[a-z0-9_]+$/i.test(database) ||
      new URL(databaseUrl).pathname !== `/${database}`
    ) {
      throw new Error('Disposable test database required');
    }
    const config = new ConfigService({
      DATABASE_URL: databaseUrl,
      DATABASE_POOL_SIZE: 2,
      NODE_ENV: 'test',
    });
    first = new PrismaService(config, context);
    second = new PrismaService(config, context);
    await Promise.all([first.onModuleInit(), second.onModuleInit()]);
  });

  afterEach(() =>
    context.runWithTenant(tenantId, () =>
      first.mediaAsset.deleteMany({ where: { tenantId } }),
    ),
  );
  afterAll(async () => {
    await Promise.all([first?.onModuleDestroy(), second?.onModuleDestroy()]);
  });

  function fixture(contentType: MediaContentType, header: Uint8Array) {
    const kind =
      contentType === 'video/mp4' ? 'PRODUCT_VIDEO' : 'PRODUCT_PHOTO';
    const key = buildStorageKey({
      scope: { tenantId, branchId: user.branchId! },
      kind,
      contentType,
      randomId: randomUUID().replaceAll('-', ''),
    });
    const deleted = jest.fn(() => Promise.resolve(undefined));
    const head = jest.fn(() =>
      Promise.resolve({
        contentType,
        byteSize: header.length,
        checksum: 'fixed-version',
      }),
    );
    const adapter: StorageAdapter = {
      driver: 'r2',
      createUploadUrl: () => Promise.reject(new Error('Unexpected signing')),
      headObject: head,
      readObjectHeader: () => Promise.resolve(header),
      deleteObject: deleted,
      publicUrlFor: (value) => `https://media.example.test/${value}`,
    };
    return { adapter, head, deleted, dto: { kind, storageKey: key } };
  }

  it.each([
    ['image/png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])],
    [
      'video/mp4',
      Buffer.from('000000146674797069736f6d000000006d703432', 'hex'),
    ],
  ] as const)(
    'concurrent %s confirmations persist one asset and replay it',
    (mime, header) =>
      context.runWithTenant(tenantId, async () => {
        const f = fixture(mime, header);
        // Both services pass findFirst before either is allowed to create.
        let arrivals = 0;
        let release!: () => void;
        const barrier = new Promise<void>((resolve) => {
          release = resolve;
        });
        f.head.mockImplementation(async () => {
          if (++arrivals === 2) release();
          await barrier;
          return {
            contentType: mime,
            byteSize: header.length,
            checksum: 'fixed-version',
          };
        });
        const a = new MediaService(first, f.adapter);
        const b = new MediaService(second, f.adapter);
        const results = await Promise.all([
          a.confirmProductUpload(user, f.dto),
          b.confirmProductUpload(user, f.dto),
        ]);
        expect(results[0]).toEqual(results[1]);
        expect(results[0]).toMatchObject({
          kind: f.dto.kind,
          contentType: mime,
          byteSize: header.length,
        });
        expect(
          await first.mediaAsset.count({
            where: { tenantId, storageKey: f.dto.storageKey },
          }),
        ).toBe(1);
        f.head.mockClear();
        await expect(a.confirmProductUpload(user, f.dto)).resolves.toEqual(
          results[0],
        );
        expect(f.head).not.toHaveBeenCalled();
        expect(f.deleted).not.toHaveBeenCalled();
      }),
  );

  it('another branch or tenant cannot confirm or remove the existing object', () =>
    context.runWithTenant(tenantId, async () => {
      const f = fixture(
        'image/png',
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      const service = new MediaService(first, f.adapter);
      const asset = await service.confirmProductUpload(user, f.dto);
      f.head.mockClear();
      for (const stranger of [
        { ...user, branchId: randomUUID() },
        { ...user, tenantId: randomUUID(), branchId: randomUUID() },
      ]) {
        await context.runWithTenant(stranger.tenantId, async () => {
          await expect(
            service.confirmProductUpload(stranger, f.dto),
          ).rejects.toThrow(UnprocessableEntityException);
        });
      }
      expect(f.head).not.toHaveBeenCalled();
      expect(f.deleted).not.toHaveBeenCalled();
      expect(
        await first.mediaAsset.findFirst({ where: { tenantId, id: asset.id } }),
      ).not.toBeNull();
    }));

  it('mislabeled content leaves no confirmed database record', () =>
    context.runWithTenant(tenantId, async () => {
      const f = fixture('image/png', Buffer.from('<html>invalid</html>'));
      await expect(
        new MediaService(first, f.adapter).confirmProductUpload(user, f.dto),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(await first.mediaAsset.count({ where: { tenantId } })).toBe(0);
      expect(f.deleted).toHaveBeenCalledWith(f.dto.storageKey);
    }));
});
