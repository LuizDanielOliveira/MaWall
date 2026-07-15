import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import {
  assertCommercialReplay,
  commercialOperationFingerprint,
} from './commercial-idempotency';

export const DEFAULT_TRIAL_PLAN_CODE = 'FOUNDATION_TRIAL';
export const DEFAULT_TRIAL_DAYS = 30;

@Injectable()
export class CommercialProvisioningService {
  async provisionTrialWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    actorId: string,
    now = new Date(),
  ) {
    const trialEndsAt = new Date(
      now.getTime() + DEFAULT_TRIAL_DAYS * 24 * 60 * 60_000,
    );
    const externalProvider = 'tenant-provisioning';
    const externalReference = tenantId;
    const fingerprint = commercialOperationFingerprint({
      tenantId,
      planCode: DEFAULT_TRIAL_PLAN_CODE,
    });
    const existing = await tx.tenantSubscription.findUnique({
      where: {
        externalProvider_externalReference: {
          externalProvider,
          externalReference,
        },
      },
    });
    if (existing) {
      assertCommercialReplay(existing.operationFingerprint, fingerprint);
      return existing;
    }
    const planVersion = await tx.planVersion.findFirst({
      where: {
        plan: { code: DEFAULT_TRIAL_PLAN_CODE, isActive: true },
        effectiveAt: { lte: now },
        OR: [{ retiredAt: null }, { retiredAt: { gt: now } }],
      },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    if (!planVersion) {
      throw new BadRequestException(
        'Plano de trial padrao indisponivel para provisionamento.',
      );
    }
    return tx.tenantSubscription.create({
      data: {
        tenantId,
        planVersionId: planVersion.id,
        status: SubscriptionStatus.TRIAL,
        startsAt: now,
        trialEndsAt,
        currentPeriodStart: now,
        currentPeriodEnd: trialEndsAt,
        externalProvider,
        externalReference,
        operationFingerprint: fingerprint,
        createdBy: actorId,
      },
    });
  }
}
