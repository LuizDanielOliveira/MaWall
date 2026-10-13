import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { MediaService } from './media.service';
import {
  MediaUploadLedger,
  MEDIA_PENDING_MAX_BYTES,
} from './media-upload-ledger.service';
import { MediaUploadCleanupMonitor } from './media-upload-cleanup.monitor';
import {
  buildStorageKey,
  pendingMediaKey,
  type StorageAdapter,
  type MediaContentType,
} from './media-storage';

// Real PostgreSQL locks/persistence across two pools. Storage is a transport
// double; workerd proves public Worker behavior, never R2's S3 signature policy.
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
  let observer: Pool;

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
    observer = new Pool({ connectionString: databaseUrl, max: 1 });
    await Promise.all([first.onModuleInit(), second.onModuleInit()]);
  });

  afterEach(() =>
    context.runWithTenant(tenantId, async () => {
      await first.mediaAsset.deleteMany({ where: { tenantId } });
      await first.mediaUploadIntent.deleteMany({ where: { tenantId } });
    }),
  );
  afterAll(async () => {
    await Promise.all([first?.onModuleDestroy(), second?.onModuleDestroy()]);
    await observer?.end();
  });

  async function fixture(contentType: MediaContentType, header: Uint8Array) {
    const kind =
      contentType === 'video/mp4' ? 'PRODUCT_VIDEO' : 'PRODUCT_PHOTO';
    const key = buildStorageKey({
      scope: { tenantId, branchId: user.branchId! },
      kind,
      contentType,
      randomId: randomUUID().replaceAll('-', ''),
    });
    const deleted = jest.fn((key: string) => {
      void key;
      return Promise.resolve(undefined);
    });
    const promoted = jest.fn(() => Promise.resolve());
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
      promoteObject: promoted,
      deleteObject: deleted,
      publicUrlFor: (value) => `https://media.example.test/${value}`,
    };
    const scope = { tenantId, branchId: user.branchId! };
    const ledger = new MediaUploadLedger(first, adapter);
    const intent = await ledger.reserve(
      scope,
      kind,
      contentType,
      header.length,
      key,
    );
    return {
      adapter,
      head,
      deleted,
      promoted,
      scope,
      ledger,
      intent,
      dto: { kind, storageKey: key },
    };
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
        const f = await fixture(mime, header);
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
        expect(f.promoted).toHaveBeenCalledTimes(1);
        expect(f.promoted).toHaveBeenCalledWith(
          pendingMediaKey(f.dto.storageKey),
          f.dto.storageKey,
          'fixed-version',
        );
      }),
  );

  it('another branch or tenant cannot confirm or remove the existing object', () =>
    context.runWithTenant(tenantId, async () => {
      const f = await fixture(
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
      const f = await fixture('image/png', Buffer.from('<html>invalid</html>'));
      await expect(
        new MediaService(first, f.adapter).confirmProductUpload(user, f.dto),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(await first.mediaAsset.count({ where: { tenantId } })).toBe(0);
      expect(f.deleted).toHaveBeenCalledWith(pendingMediaKey(f.dto.storageKey));
    }));

  it.each(['bytes', 'count'] as const)(
    'reserves pending %s atomically across pools',
    (limit) =>
      context.runWithTenant(tenantId, async () => {
        const f = await fixture(
          'image/png',
          Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        );
        await first.mediaUploadIntent.deleteMany({ where: { tenantId } });
        const other = new MediaUploadLedger(second, f.adapter);
        const expected = limit === 'bytes' ? 2 : 20;
        const byteSize = limit === 'bytes' ? MEDIA_PENDING_MAX_BYTES / 2 : 1;
        const results = await Promise.allSettled(
          Array.from({ length: expected + 1 }, (_, index) =>
            (index % 2 ? f.ledger : other).reserve(
              f.scope,
              'PRODUCT_VIDEO',
              'video/mp4',
              byteSize,
              buildStorageKey({
                scope: f.scope,
                kind: 'PRODUCT_VIDEO',
                contentType: 'video/mp4',
                randomId: randomUUID().replaceAll('-', ''),
              }),
            ),
          ),
        );
        expect(
          results.filter((result) => result.status === 'fulfilled'),
        ).toHaveLength(expected);
        const denied = results.find((result) => result.status === 'rejected');
        expect(denied?.status === 'rejected' && denied.reason).toBeInstanceOf(
          ConflictException,
        );
        expect(
          await first.mediaUploadIntent.count({ where: { tenantId } }),
        ).toBe(expected);
      }),
  );

  it('refuses expired, absent and differently sized intents before promotion', () =>
    context.runWithTenant(tenantId, async () => {
      const f = await fixture(
        'image/png',
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      const service = new MediaService(first, f.adapter);
      await first.mediaUploadIntent.updateMany({
        where: { tenantId, id: f.intent.id },
        data: { byteSize: 9 },
      });
      await expect(service.confirmProductUpload(user, f.dto)).rejects.toThrow(
        ConflictException,
      );
      await first.mediaUploadIntent.updateMany({
        where: { tenantId, id: f.intent.id },
        data: { expiresAt: new Date(0) },
      });
      f.head.mockClear();
      await expect(service.confirmProductUpload(user, f.dto)).rejects.toThrow(
        ConflictException,
      );
      expect(f.head).not.toHaveBeenCalled();
      await first.mediaUploadIntent.deleteMany({ where: { tenantId } });
      await expect(service.confirmProductUpload(user, f.dto)).rejects.toThrow(
        ConflictException,
      );
      expect(f.promoted).not.toHaveBeenCalled();
      expect(await first.mediaAsset.count({ where: { tenantId } })).toBe(0);
    }));

  it('retains failed cleanup and quota, then retries after lease expiry', () =>
    context.runWithTenant(tenantId, async () => {
      const f = await fixture(
        'image/png',
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      const now = new Date(f.intent.cleanupAfter.getTime() + 1);
      f.deleted.mockRejectedValueOnce(new Error('offline'));
      await expect(
        f.ledger.cleanupOne(f.scope, f.intent.id, now),
      ).rejects.toThrow('offline');
      const retained = await first.mediaUploadIntent.findFirstOrThrow({
        where: { tenantId, id: f.intent.id },
      });
      expect(retained.cleanedAt).toBeNull();
      expect(retained.rejectedAt).not.toBeNull();
      expect(await f.ledger.cleanupOne(f.scope, f.intent.id, now)).toBe(false);
      await expect(
        new MediaService(first, f.adapter).confirmProductUpload(user, f.dto),
      ).rejects.toThrow(ConflictException);
      expect(
        await f.ledger.cleanupOne(
          f.scope,
          f.intent.id,
          new Date(now.getTime() + 60_001),
        ),
      ).toBe(true);
      expect(f.deleted).toHaveBeenCalledWith(pendingMediaKey(f.dto.storageKey));
      expect(f.deleted).toHaveBeenCalledWith(f.dto.storageKey);
      expect(
        (
          await first.mediaUploadIntent.findFirstOrThrow({
            where: { tenantId, id: f.intent.id },
          })
        ).cleanedAt,
      ).not.toBeNull();
    }));

  it('one cleanup worker claims an intent; another branch cannot claim it', () =>
    context.runWithTenant(tenantId, async () => {
      const f = await fixture(
        'image/png',
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      const now = new Date(f.intent.cleanupAfter.getTime() + 1);
      let arrived!: () => void;
      const entered = new Promise<void>((resolve) => {
        arrived = resolve;
      });
      let unblock!: () => void;
      const released = new Promise<void>((resolve) => {
        unblock = resolve;
      });
      f.deleted.mockImplementationOnce(async () => {
        arrived();
        await released;
      });
      const a = f.ledger.cleanupOne(f.scope, f.intent.id, now);
      await entered;
      const other = new MediaUploadLedger(second, f.adapter);
      try {
        expect(await other.cleanupOne(f.scope, f.intent.id, now)).toBe(false);
        expect(
          await other.cleanupOne(
            { ...f.scope, branchId: randomUUID() },
            f.intent.id,
            now,
          ),
        ).toBe(false);
      } finally {
        unblock();
      }
      expect(await a).toBe(true);
      expect(f.deleted).toHaveBeenCalledTimes(2);
    }));

  it('cleanup waits for an in-flight confirmation and preserves its published object', () =>
    context.runWithTenant(tenantId, async () => {
      const f = await fixture(
        'image/png',
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      let arrived!: () => void;
      const entered = new Promise<void>((resolve) => {
        arrived = resolve;
      });
      let unblock!: () => void;
      const released = new Promise<void>((resolve) => {
        unblock = resolve;
      });
      jest.spyOn(f.adapter, 'promoteObject').mockImplementation(async () => {
        arrived();
        await released;
      });
      const confirming = new MediaService(
        first,
        f.adapter,
      ).confirmProductUpload(user, f.dto);
      await entered;
      const cleaning = new MediaUploadLedger(second, f.adapter).cleanupOne(
        f.scope,
        f.intent.id,
        new Date(f.intent.cleanupAfter.getTime() + 1),
      );
      try {
        let blocked = false;
        const deadline = Date.now() + 2000;
        while (Date.now() < deadline) {
          const {
            rows: [state],
          } = await observer.query<{ blocked: boolean }>(`
            SELECT EXISTS(SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0
              AND query LIKE '%MediaUploadIntent%' AND query LIKE '%FOR UPDATE%') AS blocked
          `);
          if (state.blocked) {
            blocked = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(blocked).toBe(true);
      } finally {
        unblock();
      }
      const [asset, cleaned] = await Promise.all([confirming, cleaning]);
      expect(cleaned).toBe(true);
      expect(asset.storageKey).toBe(f.dto.storageKey);
      expect(f.deleted.mock.calls).toEqual([
        [pendingMediaKey(f.dto.storageKey)],
      ]);
    }));

  it('cleans a published orphan after remote copy succeeds but its acknowledgement fails', () =>
    context.runWithTenant(tenantId, async () => {
      const f = await fixture(
        'image/png',
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      const objects = new Set([pendingMediaKey(f.dto.storageKey)]);
      f.promoted.mockImplementationOnce(() => {
        objects.add(f.dto.storageKey);
        return Promise.reject(new Error('copy acknowledgement lost'));
      });
      f.deleted.mockImplementation((key: string) => {
        objects.delete(key);
        return Promise.resolve();
      });
      await expect(
        new MediaService(first, f.adapter).confirmProductUpload(user, f.dto),
      ).rejects.toThrow('copy acknowledgement lost');
      expect(await first.mediaAsset.count({ where: { tenantId } })).toBe(0);
      expect(
        (
          await first.mediaUploadIntent.findFirstOrThrow({
            where: { tenantId, id: f.intent.id },
          })
        ).confirmedAt,
      ).toBeNull();
      expect(objects.has(f.dto.storageKey)).toBe(true);
      expect(
        await f.ledger.cleanupOne(
          f.scope,
          f.intent.id,
          new Date(f.intent.cleanupAfter.getTime() + 1),
        ),
      ).toBe(true);
      expect(objects.size).toBe(0);
    }));

  it('monitor prunes only successfully cleaned receipts and retains uncleaned ownership', async () => {
    const f = await context.runWithTenant(tenantId, async () => {
      const cleaned = await fixture(
        'image/png',
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      const pending = await fixture(
        'image/png',
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
      const old = new Date(Date.now() - 8 * 24 * 60 * 60_000);
      await first.mediaUploadIntent.updateMany({
        where: { tenantId },
        data: { createdAt: old },
      });
      await first.mediaUploadIntent.updateMany({
        where: { tenantId, id: cleaned.intent.id },
        data: { cleanedAt: old },
      });
      return { ...cleaned, pendingId: pending.intent.id };
    });
    const monitor = new MediaUploadCleanupMonitor(
      first,
      context,
      f.ledger,
      f.adapter,
      new ConfigService({ NODE_ENV: 'test' }),
    );
    const result = await monitor.tick();
    expect(result).toEqual({ scanned: 0, cleaned: 0, failures: 0, pruned: 1 });
    await context.runWithTenant(tenantId, async () => {
      expect(
        await first.mediaUploadIntent.findFirst({
          where: { tenantId, id: f.intent.id },
        }),
      ).toBeNull();
      expect(
        await first.mediaUploadIntent.findFirst({
          where: { tenantId, id: f.pendingId },
        }),
      ).not.toBeNull();
    });
  });
});
