import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';

/** FNV-1a estavel para a chave int32 aceita pelo advisory lock do Postgres. */
export function backgroundJobLockKey(name: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash | 0;
}

/**
 * Segunda barreira alem do lease do BullMQ. Ela impede que dois jobs
 * recorrentes do mesmo tipo se sobreponham entre replicas ou durante recovery
 * de um job stalled. A transacao libera a trava automaticamente em crash.
 */
@Injectable()
export class BackgroundJobLeaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async runExclusive<T>(
    name: string,
    operation: () => Promise<T>,
  ): Promise<{ acquired: false } | { acquired: true; value: T }> {
    const key = backgroundJobLockKey(`background-job:${name}`);
    const timeout = this.config.get<number>(
      'BACKGROUND_JOBS_LEASE_TIMEOUT_MS',
      300_000,
    );
    let acquired = false;
    let value: T | undefined;

    await this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(${key}::int) AS locked
        `;
        if (!rows[0]?.locked) return;

        acquired = true;
        value = await operation();
      },
      { timeout, maxWait: 5_000 },
    );

    return acquired
      ? { acquired: true, value: value as T }
      : { acquired: false };
  }
}
