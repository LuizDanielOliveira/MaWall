import { Injectable } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import { decideUsage } from './commercial.types';
import { EntitlementsService } from './entitlements.service';
import { QuotaExceededException } from './usage-reservations.service';

type ResourceCapability = 'branches.max' | 'users.max';

@Injectable()
export class ResourceCapacityService {
  constructor(private readonly entitlements: EntitlementsService) {}

  assertBranchCreationAllowedWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ) {
    return this.assertAvailableWithin(tx, tenantId, 'branches.max', () =>
      tx.branch.count({ where: { tenantId } }),
    );
  }

  assertUserActivationAllowedWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    excludeUserId?: string,
  ) {
    return this.assertAvailableWithin(tx, tenantId, 'users.max', () =>
      tx.user.count({
        where: {
          tenantId,
          status: UserStatus.ACTIVE,
          ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
        },
      }),
    );
  }

  private async assertAvailableWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    capability: ResourceCapability,
    currentCount: () => Promise<number>,
  ) {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial-resource:${tenantId}:${capability}`}, 0)) IS NULL AS "locked"`,
    );
    const entitlement = await this.entitlements.resolveWithin(
      tx,
      tenantId,
      capability,
    );
    const current = await currentCount();
    const decision = decideUsage(
      entitlement.enabled ? entitlement.limit : 0,
      current,
      0,
      1,
    );
    if (!decision.allowed) throw new QuotaExceededException(decision);
    return { capability, entitlement, current, decision };
  }
}
