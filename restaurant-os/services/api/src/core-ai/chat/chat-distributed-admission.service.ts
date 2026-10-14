import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import {
  AI_CHAT_TENANT_CONCURRENCY,
  AI_CHAT_USER_RATE_LIMIT,
  AI_CHAT_USER_RATE_WINDOW_MS,
} from './chat-execution.policy';

export const DISTRIBUTED_LEASE_MS = 30_000;
export const DISTRIBUTED_LEASE_RENEW_MS = 10_000;
const ADMISSION_RETRY_MS = 100;

type DistributedAdmissionDb = {
  aiChatUserRateLimit: {
    create(args: unknown): Promise<unknown>;
    findUnique(args: unknown): Promise<{
      windowStartedAt: Date;
      count: number;
    } | null>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
  aiChatTenantSlot: {
    upsert(args: unknown): Promise<unknown>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
};

export type DistributedChatLease = Readonly<{
  tenantId: string;
  slot: number;
  leaseToken: string;
  leaseExpiresAt: Date;
}>;

/**
 * Admission shared by every API replica. Rows are tiny coordination records:
 * no prompt or provider payload is stored here. The process-local governor is
 * still useful for queuing, while these CAS updates enforce the real ceiling.
 */
@Injectable()
export class ChatDistributedAdmissionService {
  constructor(private readonly prisma: PrismaService) {}

  async consumeUserRate(input: {
    tenantId: string;
    subjectId: string;
    now?: Date;
  }): Promise<void> {
    const now = input.now ?? new Date();
    const db = this.db();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const current = await db.aiChatUserRateLimit.findUnique({
        where: {
          tenantId_userId: {
            tenantId: input.tenantId,
            userId: input.subjectId,
          },
        },
        select: { windowStartedAt: true, count: true },
      });
      if (!current) {
        try {
          await db.aiChatUserRateLimit.create({
            data: {
              tenantId: input.tenantId,
              userId: input.subjectId,
              windowStartedAt: now,
              count: 1,
            },
          });
          return;
        } catch (error) {
          if (isUniqueViolation(error)) continue;
          throw error;
        }
      }

      if (
        now.getTime() - current.windowStartedAt.getTime() >=
        AI_CHAT_USER_RATE_WINDOW_MS
      ) {
        const reset = await db.aiChatUserRateLimit.updateMany({
          where: {
            tenantId: input.tenantId,
            userId: input.subjectId,
            windowStartedAt: current.windowStartedAt,
          },
          data: { windowStartedAt: now, count: 1 },
        });
        if (reset.count === 1) return;
        continue;
      }

      const incremented = await db.aiChatUserRateLimit.updateMany({
        where: {
          tenantId: input.tenantId,
          userId: input.subjectId,
          windowStartedAt: current.windowStartedAt,
          count: { lt: AI_CHAT_USER_RATE_LIMIT },
        },
        data: { count: { increment: 1 } },
      });
      if (incremented.count === 1) return;
      if (current.count >= AI_CHAT_USER_RATE_LIMIT) throwUserRateLimit();
    }
    throwUserRateLimit();
  }

  async acquireTenant(input: {
    tenantId: string;
    requestId: string;
    signal: AbortSignal;
  }): Promise<DistributedChatLease> {
    const db = this.db();
    const leaseToken = randomUUID();
    while (!input.signal.aborted) {
      const now = new Date();
      for (let slot = 0; slot < AI_CHAT_TENANT_CONCURRENCY; slot += 1) {
        await db.aiChatTenantSlot.upsert({
          where: { tenantId_slot: { tenantId: input.tenantId, slot } },
          create: { tenantId: input.tenantId, slot },
          update: {},
        });
        const claimed = await db.aiChatTenantSlot.updateMany({
          where: {
            tenantId: input.tenantId,
            slot,
            OR: [{ leaseToken: null }, { leaseExpiresAt: { lte: now } }],
          },
          data: {
            requestId: input.requestId,
            leaseToken,
            leaseExpiresAt: new Date(now.getTime() + DISTRIBUTED_LEASE_MS),
          },
        });
        if (claimed.count === 1) {
          return {
            tenantId: input.tenantId,
            slot,
            leaseToken,
            leaseExpiresAt: new Date(now.getTime() + DISTRIBUTED_LEASE_MS),
          };
        }
      }
      await waitForRetry(input.signal);
    }
    input.signal.throwIfAborted();
    throw new Error('AI_CHAT_ADMISSION_ABORTED');
  }

  async releaseTenant(lease: DistributedChatLease): Promise<void> {
    await this.db().aiChatTenantSlot.updateMany({
      where: {
        tenantId: lease.tenantId,
        slot: lease.slot,
        leaseToken: lease.leaseToken,
      },
      data: { requestId: null, leaseToken: null, leaseExpiresAt: null },
    });
  }

  async renewTenant(lease: DistributedChatLease): Promise<boolean> {
    const now = new Date();
    const renewed = await this.db().aiChatTenantSlot.updateMany({
      where: {
        tenantId: lease.tenantId,
        slot: lease.slot,
        leaseToken: lease.leaseToken,
        leaseExpiresAt: { gt: now },
      },
      data: {
        leaseExpiresAt: new Date(now.getTime() + DISTRIBUTED_LEASE_MS),
      },
    });
    return renewed.count === 1;
  }

  private db(): DistributedAdmissionDb {
    return this.prisma;
  }
}

function waitForRetry(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(done, ADMISSION_RETRY_MS);
    const onAbort = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
      reject(abortError(signal, 'AI_CHAT_ADMISSION_ABORTED'));
    };
    function done() {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function abortError(signal: AbortSignal, fallback: string): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new Error(fallback);
}

function throwUserRateLimit(): never {
  throw new HttpException(
    {
      code: 'AI_CHAT_USER_RATE_LIMITED',
      message:
        'Muitas perguntas em pouco tempo. Aguarde antes de tentar novamente.',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

function isUniqueViolation(error: unknown) {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002',
  );
}
