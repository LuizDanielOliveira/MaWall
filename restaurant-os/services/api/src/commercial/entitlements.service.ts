import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  Prisma,
  SubscriptionStatus,
  type TenantSubscription,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { ResolvedEntitlement } from './commercial.types';

type DbClient = Prisma.TransactionClient | PrismaService;
type SubscriptionWithPlan = TenantSubscription & {
  planVersion: {
    plan: { code: string };
    entitlements: Array<{
      capability: string;
      enabled: boolean;
      limit: number | null;
      config: Prisma.JsonValue | null;
    }>;
  };
};

@Injectable()
export class EntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  resolve(tenantId: string, capability: string, now = new Date()) {
    return this.resolveWithin(this.prisma, tenantId, capability, now);
  }

  assertEnabled(tenantId: string, capability: string, now = new Date()) {
    return this.assertEnabledWithin(this.prisma, tenantId, capability, now);
  }

  async assertEnabledWithin(
    db: DbClient,
    tenantId: string,
    capability: string,
    now = new Date(),
  ) {
    const entitlement = await this.resolveWithin(db, tenantId, capability, now);
    if (!entitlement.enabled) {
      throw new ForbiddenException({
        code: 'COMMERCIAL_CAPABILITY_DISABLED',
        message: `Capability contratual indisponivel: ${capability}.`,
        capability,
      });
    }
    return entitlement;
  }

  async resolveMany(
    tenantId: string,
    capabilities: string[],
    now = new Date(),
  ) {
    const unique = [...new Set(capabilities)];
    return Promise.all(
      unique.map((capability) =>
        this.resolveWithin(this.prisma, tenantId, capability, now),
      ),
    );
  }

  async subscriptionSummary(tenantId: string, now = new Date()) {
    const subscription = await this.findEffectiveSubscription(
      this.prisma,
      tenantId,
      now,
    );
    const overrides = await this.prisma.subscriptionOverride.findMany({
      where: {
        tenantId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: [{ capability: 'asc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        capability: true,
        enabled: true,
        limit: true,
        config: true,
        reason: true,
        expiresAt: true,
        createdAt: true,
      },
    });
    if (!subscription)
      return { subscription: null, entitlements: [], overrides };
    return {
      subscription: {
        id: subscription.id,
        status: subscription.status,
        planCode: subscription.planVersion.plan.code,
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
        trialEndsAt: subscription.trialEndsAt,
        graceEndsAt: subscription.graceEndsAt,
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      },
      entitlements: subscription.planVersion.entitlements
        .map((entry) => ({
          capability: entry.capability,
          enabled: entry.enabled,
          limit: entry.limit,
          config: entry.config,
        }))
        .sort((left, right) => left.capability.localeCompare(right.capability)),
      overrides,
    };
  }

  async usageSummary(tenantId: string, now = new Date()) {
    const subscription = await this.findEffectiveSubscription(
      this.prisma,
      tenantId,
      now,
    );
    const periodStart = subscription?.currentPeriodStart ?? startOfMonth(now);
    const periodEnd = subscription?.currentPeriodEnd ?? startOfNextMonth(now);
    if (!subscription) {
      return { periodStart, periodEnd, metrics: [] };
    }
    const [events, reservations] = await Promise.all([
      this.prisma.usageEvent.groupBy({
        by: ['metric'],
        where: {
          tenantId,
          subscriptionId: subscription.id,
          occurredAt: { gte: periodStart, lt: periodEnd },
        },
        _sum: { quantity: true },
      }),
      this.prisma.usageReservation.groupBy({
        by: ['metric', 'status'],
        where: {
          tenantId,
          subscriptionId: subscription.id,
          status: 'ACTIVE',
          expiresAt: { gt: now },
          periodStart: { gte: periodStart },
          periodEnd: { lte: periodEnd },
        },
        _sum: { reserved: true, actual: true },
      }),
    ]);
    const metrics = new Map<
      string,
      { consumed: number; activeReserved: number }
    >();
    for (const event of events) {
      metrics.set(event.metric, {
        consumed: event._sum.quantity ?? 0,
        activeReserved: 0,
      });
    }
    for (const reservation of reservations) {
      const metric = metrics.get(reservation.metric) ?? {
        consumed: 0,
        activeReserved: 0,
      };
      if (reservation.status === 'ACTIVE') {
        metric.activeReserved += reservation._sum.reserved ?? 0;
      }
      metrics.set(reservation.metric, metric);
    }
    return {
      periodStart,
      periodEnd,
      metrics: [...metrics.entries()]
        .map(([metric, usage]) => ({ metric, ...usage }))
        .sort((left, right) => left.metric.localeCompare(right.metric)),
    };
  }

  async resolveWithin(
    db: DbClient,
    tenantId: string,
    capability: string,
    now = new Date(),
  ): Promise<ResolvedEntitlement> {
    const override = await db.subscriptionOverride.findFirst({
      where: {
        tenantId,
        capability,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const subscription = await this.findEffectiveSubscription(
      db,
      tenantId,
      now,
    );
    const planEntitlement = subscription?.planVersion.entitlements.find(
      (entry) => entry.capability === capability,
    );

    if (!subscription) {
      return {
        capability,
        enabled: false,
        limit: null,
        config: null,
        source: 'NONE',
        subscriptionId: null,
        planCode: null,
        periodStart: null,
        periodEnd: null,
      };
    }

    if (override) {
      return {
        capability,
        enabled: override.enabled ?? planEntitlement?.enabled ?? false,
        limit: override.limit ?? planEntitlement?.limit ?? null,
        config: override.config ?? planEntitlement?.config ?? null,
        source: 'OVERRIDE',
        subscriptionId: subscription.id,
        planCode: subscription.planVersion.plan.code,
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
      };
    }

    if (!planEntitlement) {
      return {
        capability,
        enabled: false,
        limit: null,
        config: null,
        source: 'NONE',
        subscriptionId: subscription?.id ?? null,
        planCode: subscription?.planVersion.plan.code ?? null,
        periodStart: subscription?.currentPeriodStart ?? null,
        periodEnd: subscription?.currentPeriodEnd ?? null,
      };
    }

    // Degradacao de inadimplencia (BILL-SAAS-001): durante a carencia
    // (PAST_DUE) as capabilities marcadas com config.dunningRestricted
    // desligam; as demais continuam — pagar dentro da carencia restaura tudo.
    // Suspensao/cancelamento bloqueiam TUDO por outro caminho: a assinatura
    // deixa de ser efetiva em findEffectiveSubscription.
    const degraded =
      subscription.status === SubscriptionStatus.PAST_DUE &&
      isDunningRestricted(planEntitlement.config);

    return {
      capability,
      enabled: degraded ? false : planEntitlement.enabled,
      limit: planEntitlement.limit,
      config: planEntitlement.config,
      source: 'PLAN',
      subscriptionId: subscription.id,
      planCode: subscription.planVersion.plan.code,
      periodStart: subscription.currentPeriodStart,
      periodEnd: subscription.currentPeriodEnd,
      ...(degraded ? { degraded } : {}),
    };
  }

  private async findEffectiveSubscription(
    db: DbClient,
    tenantId: string,
    now: Date,
  ): Promise<SubscriptionWithPlan | null> {
    const candidates = await db.tenantSubscription.findMany({
      where: {
        tenantId,
        startsAt: { lte: now },
        currentPeriodStart: { lte: now },
        status: {
          in: [
            SubscriptionStatus.TRIAL,
            SubscriptionStatus.ACTIVE,
            SubscriptionStatus.PAST_DUE,
          ],
        },
      },
      include: {
        planVersion: {
          include: { plan: true, entitlements: true },
        },
      },
      orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }],
      take: 5,
    });

    return (
      candidates.find((candidate) => {
        if (candidate.status === SubscriptionStatus.TRIAL) {
          return Boolean(
            candidate.trialEndsAt &&
            candidate.trialEndsAt > now &&
            candidate.currentPeriodEnd > now,
          );
        }
        if (candidate.status === SubscriptionStatus.PAST_DUE) {
          return Boolean(candidate.graceEndsAt && candidate.graceEndsAt > now);
        }
        return candidate.currentPeriodEnd > now;
      }) ?? null
    );
  }
}

function isDunningRestricted(config: Prisma.JsonValue | null): boolean {
  return (
    typeof config === 'object' &&
    config !== null &&
    !Array.isArray(config) &&
    (config as Record<string, unknown>).dunningRestricted === true
  );
}

function startOfMonth(value: Date) {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), 1));
}

function startOfNextMonth(value: Date) {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 1));
}
