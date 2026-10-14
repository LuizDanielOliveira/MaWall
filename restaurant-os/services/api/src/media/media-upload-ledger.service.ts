import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma, type MediaUploadIntent } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { MEDIA_STORAGE } from './media-storage.factory';
import {
  pendingMediaKey,
  type MediaAssetKindName,
  type MediaContentType,
  type MediaScope,
  type StorageAdapter,
} from './media-storage';

export const MEDIA_PENDING_MAX_BYTES = 100 * 1024 * 1024;
export const MEDIA_PENDING_MAX_COUNT = 20;
export const MEDIA_CONFIRM_WINDOW_MS = 15 * 60_000;
export const MEDIA_CLEANUP_GRACE_MS = 60 * 60_000;
const CLEANUP_LEASE_MS = 60_000;

export function invalidUploadIntent() {
  return new ConflictException({
    code: 'MEDIA_UPLOAD_EXPIRED',
    message: 'Este envio expirou ou foi recusado. Envie o arquivo novamente.',
  });
}

/** Durable capacity and object ownership; no raw upload credential is stored. */
@Injectable()
export class MediaUploadLedger {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: StorageAdapter,
  ) {}

  reserve(
    scope: MediaScope,
    kind: MediaAssetKindName,
    contentType: MediaContentType,
    byteSize: number,
    storageKey: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`media-upload-quota:${scope.tenantId}`}, 0)) IS NULL AS locked`,
      );
      const usage = await tx.mediaUploadIntent.aggregate({
        where: { tenantId: scope.tenantId, confirmedAt: null, cleanedAt: null },
        _sum: { byteSize: true },
        _count: true,
      });
      if (
        usage._count >= MEDIA_PENDING_MAX_COUNT ||
        (usage._sum.byteSize ?? 0) + byteSize > MEDIA_PENDING_MAX_BYTES
      ) {
        throw new ConflictException({
          code: 'MEDIA_PENDING_QUOTA_EXCEEDED',
          message:
            'Há muitos envios pendentes. Conclua-os ou aguarde a limpeza automática antes de enviar mais arquivos.',
        });
      }
      const expiresAt = new Date(Date.now() + MEDIA_CONFIRM_WINDOW_MS);
      return tx.mediaUploadIntent.create({
        data: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          kind,
          contentType,
          byteSize,
          storageKey,
          expiresAt,
          cleanupAfter: new Date(expiresAt.getTime() + MEDIA_CLEANUP_GRACE_MS),
        },
      });
    });
  }

  async requirePending(
    scope: MediaScope,
    storageKey: string,
    kind: MediaAssetKindName,
  ) {
    const intent = await this.prisma.mediaUploadIntent.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        storageKey,
        kind,
      },
    });
    this.assertUsable(intent);
    return intent;
  }

  private assertUsable(
    intent: MediaUploadIntent | null,
  ): asserts intent is MediaUploadIntent {
    if (
      !intent ||
      intent.rejectedAt ||
      intent.cleanedAt ||
      intent.expiresAt <= new Date()
    )
      throw invalidUploadIntent();
  }

  async reject(scope: MediaScope, storageKey: string) {
    // Keep the reservation until GC runs after URL expiry. Deleting an object
    // early allows its still-valid If-None-Match URL to recreate it.
    await this.prisma.mediaUploadIntent.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        storageKey,
        confirmedAt: null,
      },
      data: { rejectedAt: new Date() },
    });
  }

  withConfirmation<T>(
    scope: MediaScope,
    storageKey: string,
    persist: (
      tx: Prisma.TransactionClient,
      intent: MediaUploadIntent,
    ) => Promise<T>,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const [intent] = await tx.$queryRaw<MediaUploadIntent[]>(Prisma.sql`
        SELECT * FROM "MediaUploadIntent"
        WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId} AND "storageKey" = ${storageKey}
        FOR UPDATE
      `);
        this.assertUsable(intent ?? null);
        const result = await persist(tx, intent);
        await tx.mediaUploadIntent.updateMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: intent.id,
          },
          data: { confirmedAt: new Date() },
        });
        return result;
      },
      { timeout: 20_000 },
    );
  }

  async cleanupOne(scope: MediaScope, id: string, now: Date) {
    const leaseToken = randomUUID();
    const claim = await this.prisma.$transaction(async (tx) => {
      const [intent] = await tx.$queryRaw<MediaUploadIntent[]>(Prisma.sql`
        SELECT * FROM "MediaUploadIntent"
        WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId} AND "id" = ${id}
        FOR UPDATE
      `);
      if (
        !intent ||
        intent.cleanupAfter > now ||
        (intent.cleanupLeaseUntil && intent.cleanupLeaseUntil > now)
      )
        return null;
      const asset = await tx.mediaAsset.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          storageKey: intent.storageKey,
        },
        select: { id: true },
      });
      await tx.mediaUploadIntent.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id,
        },
        data: {
          cleanupLeaseToken: leaseToken,
          cleanupLeaseUntil: new Date(now.getTime() + CLEANUP_LEASE_MS),
          ...(!asset ? { rejectedAt: now } : {}),
        },
      });
      return {
        storageKey: intent.storageKey,
        preservePublished: Boolean(asset),
      };
    });
    if (!claim) return false;
    // The transaction above permanently closes confirmation before remote I/O.
    // Failed deletes retain both the ledger and its quota for a later retry.
    await this.storage.deleteObject(pendingMediaKey(claim.storageKey));
    if (!claim.preservePublished)
      await this.storage.deleteObject(claim.storageKey);
    await this.prisma.mediaUploadIntent.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id,
        cleanupLeaseToken: leaseToken,
      },
      data: {
        cleanedAt: now,
        cleanupLeaseToken: null,
        cleanupLeaseUntil: null,
        // Recheck tombstones daily: an upload accepted before URL expiration may
        // finish late. Bucket lifecycle on pending/ is the independent backstop.
        cleanupAfter: new Date(now.getTime() + 24 * 60 * 60_000),
      },
    });
    return true;
  }
}
