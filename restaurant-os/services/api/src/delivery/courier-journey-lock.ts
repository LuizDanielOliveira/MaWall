import { Prisma } from '@prisma/client';

/** Shared by recording, revocation and erasure so an in-flight fix cannot recreate erased data. */
export async function lockCourierJourney(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string; courierId: string },
): Promise<void> {
  const identity = JSON.stringify([
    'courier-observed-journey-v1',
    scope.tenantId,
    scope.branchId,
    scope.courierId,
  ]);
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${identity}, 0)) IS NULL AS "locked"`,
  );
}
