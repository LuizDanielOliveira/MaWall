import { Prisma } from '@prisma/client';

export interface AiActionLease {
  executionId: string;
  leaseToken: string;
}

type LockedExecution = {
  id: string;
  status: string;
  leaseToken: string | null;
  leaseExpiresAt: Date | null;
  effectCommittedAt: Date | null;
};

/**
 * Serializa o commit do efeito com recovery/retry e comprova que quem está
 * prestes a agir ainda possui a tentativa atual. O token impede que um
 * executor antigo "acorde" depois de uma nova tentativa e aplique o comando.
 */
export async function lockCurrentAiActionLease(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string },
  lease: AiActionLease,
  now: Date = new Date(),
): Promise<boolean> {
  const rows = await tx.$queryRaw<LockedExecution[]>(Prisma.sql`
    SELECT "id", "status", "leaseToken", "leaseExpiresAt", "effectCommittedAt"
    FROM "AiActionExecution"
    WHERE "id" = ${lease.executionId}
      AND "tenantId" = ${scope.tenantId}
      AND "branchId" = ${scope.branchId}
    FOR UPDATE
  `);
  const execution = rows[0];

  return Boolean(
    execution &&
    execution.status === 'EXECUTING' &&
    execution.leaseToken === lease.leaseToken &&
    execution.leaseExpiresAt &&
    execution.leaseExpiresAt > now &&
    execution.effectCommittedAt === null,
  );
}

/** Marca o efeito dentro da MESMA transação da mutação de domínio. */
export async function markAiActionEffectCommitted(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string },
  lease: AiActionLease,
  now: Date = new Date(),
): Promise<boolean> {
  const result = await tx.aiActionExecution.updateMany({
    where: {
      id: lease.executionId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      status: 'EXECUTING',
      leaseToken: lease.leaseToken,
      effectCommittedAt: null,
    },
    data: {
      effectCommittedAt: now,
      heartbeatAt: now,
    },
  });

  return result.count === 1;
}
