import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { BackgroundJobName } from './background-jobs.types';

export class BackgroundJobWatermarkLostError extends Error {
  constructor() {
    super('Background job logical slot ownership was lost');
    this.name = 'BackgroundJobWatermarkLostError';
  }
}

/**
 * Relogio monotono dos jobs cujo `scheduledAt` identifica os efeitos.
 *
 * A lease evita duas execucoes simultaneas do mesmo handler. O watermark
 * resolve outro problema: um retry antigo nao pode rodar depois que um slot
 * mais novo terminou. Falhas deixam o mesmo slot reclamavel para o retry.
 */
@Injectable()
export class BackgroundJobWatermarkService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  async lastCompletedAt(
    names: readonly BackgroundJobName[],
  ): Promise<ReadonlyMap<BackgroundJobName, Date>> {
    const uniqueNames = [...new Set(names)];
    if (uniqueNames.length === 0) return new Map();

    const jobByWatermarkName = new Map(
      uniqueNames.map((name) => [this.watermarkName(name), name]),
    );
    const rows = await this.databaseBoundary(() =>
      this.prisma.backgroundJobWatermark.findMany({
        where: {
          name: { in: [...jobByWatermarkName.keys()] },
          lastCompletedAt: { not: null },
        },
        select: { name: true, lastCompletedAt: true },
      }),
    );
    const completed = new Map<BackgroundJobName, Date>();
    for (const row of rows) {
      const jobName = jobByWatermarkName.get(row.name);
      if (jobName && row.lastCompletedAt) {
        completed.set(jobName, row.lastCompletedAt);
      }
    }
    return completed;
  }

  async claim(name: BackgroundJobName, scheduledAt: Date): Promise<boolean> {
    const watermarkName = this.watermarkName(name);
    const lockIdentity = JSON.stringify(['background-job-watermark-v1', name]);

    return this.databaseBoundary(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );
        const watermark = await tx.backgroundJobWatermark.findUnique({
          where: { name: watermarkName },
        });

        if (
          watermark?.lastCompletedAt &&
          watermark.lastCompletedAt.getTime() >= scheduledAt.getTime()
        ) {
          return false;
        }
        if (
          watermark &&
          watermark.lastClaimedAt.getTime() > scheduledAt.getTime()
        ) {
          return false;
        }

        await tx.backgroundJobWatermark.upsert({
          where: { name: watermarkName },
          create: { name: watermarkName, lastClaimedAt: scheduledAt },
          update: { lastClaimedAt: scheduledAt },
        });
        return true;
      }),
    );
  }

  async complete(name: BackgroundJobName, scheduledAt: Date): Promise<void> {
    const watermarkName = this.watermarkName(name);
    const lockIdentity = JSON.stringify(['background-job-watermark-v1', name]);

    await this.databaseBoundary(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
        );
        const completed = await tx.backgroundJobWatermark.updateMany({
          where: {
            name: watermarkName,
            lastClaimedAt: scheduledAt,
            OR: [
              { lastCompletedAt: null },
              { lastCompletedAt: { lt: scheduledAt } },
            ],
          },
          data: { lastCompletedAt: scheduledAt },
        });
        if (completed.count !== 1) {
          throw new BackgroundJobWatermarkLostError();
        }
      }),
    );
  }

  private watermarkName(name: BackgroundJobName): string {
    return `scheduler:${name}`;
  }

  private databaseBoundary<T>(callback: () => T): T {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'background-job-coordination',
        owner: 'BackgroundJobWatermarkService.databaseBoundary',
        reason:
          'Coordenar exclusivamente o journal global de watermarks duraveis',
      },
      callback,
    );
  }
}
