import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { MEDIA_STORAGE } from './media-storage.factory';
import type { StorageAdapter } from './media-storage';
import { MediaUploadLedger } from './media-upload-ledger.service';

const INTERVAL_MS = 5 * 60_000;
export const MEDIA_INTENT_RETENTION_MS = 7 * 24 * 60 * 60_000;

/** Expired upload cleanup runs even if the client never calls confirmation. */
@Injectable()
export class MediaUploadCleanupMonitor
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(MediaUploadCleanupMonitor.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly uploads: MediaUploadLedger,
    @Inject(MEDIA_STORAGE) private readonly storage: StorageAdapter,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    if (
      this.storage.driver === 'disabled' ||
      this.config.get<string>('NODE_ENV') === 'test'
    )
      return;
    this.active = true;
    this.schedule(30_000 + Math.floor(Math.random() * 30_000));
  }

  onModuleDestroy() {
    this.active = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delay: number) {
    if (!this.active) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.schedule(INTERVAL_MS));
    }, delay);
    this.timer.unref?.();
  }

  async tick(now = new Date()) {
    const result = { scanned: 0, cleaned: 0, failures: 0, pruned: 0 };
    if (this.running || this.storage.driver === 'disabled') return result;
    this.running = true;
    try {
      await this.tenantContext.runWithSystemScope(
        {
          name: 'media-upload-cleanup',
          owner: 'MediaUploadCleanupMonitor.tick',
          reason:
            'Coletar objetos de uploads vencidos e remover apenas recibos cuja limpeza terminou',
        },
        async () => {
          const intents = await this.prisma.mediaUploadIntent.findMany({
            where: {
              cleanupAfter: { lte: now },
              OR: [
                { cleanupLeaseUntil: null },
                { cleanupLeaseUntil: { lte: now } },
              ],
            },
            orderBy: [{ cleanupAfter: 'asc' }, { id: 'asc' }],
            take: 50,
            select: { id: true, tenantId: true, branchId: true },
          });
          for (const intent of intents) {
            result.scanned++;
            try {
              const cleaned = await this.tenantContext.runWithTenantScope(
                {
                  tenantId: intent.tenantId,
                  branchId: intent.branchId,
                  source: 'internal',
                },
                () => this.uploads.cleanupOne(intent, intent.id, now),
              );
              if (cleaned) result.cleaned++;
            } catch {
              result.failures++;
            }
          }
          const receipts = await this.prisma.mediaUploadIntent.findMany({
            where: {
              createdAt: {
                lt: new Date(now.getTime() - MEDIA_INTENT_RETENTION_MS),
              },
              cleanedAt: { not: null },
              cleanupLeaseToken: null,
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: 100,
            select: { id: true, tenantId: true, branchId: true },
          });
          for (const receipt of receipts) {
            const pruned = await this.tenantContext.runWithTenantScope(
              {
                tenantId: receipt.tenantId,
                branchId: receipt.branchId,
                source: 'internal',
              },
              () =>
                this.prisma.mediaUploadIntent.deleteMany({
                  where: {
                    tenantId: receipt.tenantId,
                    branchId: receipt.branchId,
                    id: receipt.id,
                    createdAt: {
                      lt: new Date(now.getTime() - MEDIA_INTENT_RETENTION_MS),
                    },
                    cleanedAt: { not: null },
                    cleanupLeaseToken: null,
                  },
                }),
            );
            result.pruned += pruned.count;
          }
        },
      );
    } catch {
      result.failures++;
    } finally {
      this.running = false;
    }
    if (result.cleaned || result.failures || result.pruned) {
      this.logger.log(
        JSON.stringify({ event: 'media_upload_cleanup', ...result }),
      );
    }
    return result;
  }
}
