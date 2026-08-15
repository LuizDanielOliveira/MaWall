import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  Prisma,
  SubscriptionStatus,
  type TenantSubscription,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { ResolvedEntitlement } from './commercial.types';
import {
  isSubscriptionEffective,
  subscriptionAccess,
  type SubscriptionAccess,
} from './subscription-access';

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

  /**
   * Resumo comercial do tenant — INCLUSIVO POR PADRAO.
   *
   * `subscription` continua sendo a assinatura EFETIVA (null quando o portao
   * esta fechado): nenhum consumidor de autoridade muda de comportamento.
   * `current` e a assinatura que existe no banco AGORA, inclusive SUSPENDED e
   * CANCELLED, e `access` diz por que ela nao concede acesso. Antes desta
   * mudanca o painel da plataforma recebia `subscription: null` e apagava o
   * cartao do plano junto com o botao de mudar status — o super-admin perdia
   * a conta de vista exatamente no unico estado em que precisa dela.
   */
  async subscriptionSummary(tenantId: string, now = new Date()) {
    const subscription = await this.findEffectiveSubscription(
      this.prisma,
      tenantId,
      now,
    );
    const current = await this.findCurrentSubscription(this.prisma, tenantId);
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
    const access = accessSummary(subscription ?? current, now);
    return {
      // Contrato antigo, intocado: `subscription` e a EFETIVA.
      subscription: subscription ? describeSubscription(subscription) : null,
      // Novo, so para exibir/administrar: a assinatura que existe no banco,
      // inclusive suspensa, vencida ou cancelada.
      current: current
        ? {
            ...describeSubscription(current),
            cancelledAt: current.cancelledAt,
            access: subscriptionAccess(current, now),
          }
        : null,
      access,
      entitlements: (subscription?.planVersion.entitlements ?? [])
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
      candidates.find((candidate) => isSubscriptionEffective(candidate, now)) ??
      null
    );
  }

  /**
   * Assinatura CORRENTE do tenant — a linha que o super-admin administra.
   *
   * Mesma selecao do CommercialAdminService (CURRENT_STATUSES, mais recente
   * por createdAt), para que o painel mostre exatamente a assinatura que o
   * PATCH/reativacao vai tocar. Quando nao ha nenhuma corrente, devolve a
   * ultima CANCELADA: a conta nao pode sumir da tela so porque o portao
   * fechou — desaparecer do painel e perder o caminho de volta.
   */
  private async findCurrentSubscription(
    db: DbClient,
    tenantId: string,
  ): Promise<SubscriptionWithPlan | null> {
    const include = {
      planVersion: { include: { plan: true, entitlements: true } },
    } as const;
    const current = await db.tenantSubscription.findFirst({
      where: {
        tenantId,
        status: {
          in: [
            SubscriptionStatus.TRIAL,
            SubscriptionStatus.ACTIVE,
            SubscriptionStatus.PAST_DUE,
            SubscriptionStatus.SUSPENDED,
          ],
        },
      },
      include,
      orderBy: { createdAt: 'desc' },
    });
    if (current) return current;
    return db.tenantSubscription.findFirst({
      where: { tenantId, status: SubscriptionStatus.CANCELLED },
      include,
      orderBy: [{ cancelledAt: 'desc' }, { createdAt: 'desc' }],
    });
  }
}

function describeSubscription(subscription: SubscriptionWithPlan) {
  return {
    id: subscription.id,
    status: subscription.status,
    planCode: subscription.planVersion.plan.code,
    periodStart: subscription.currentPeriodStart,
    periodEnd: subscription.currentPeriodEnd,
    trialEndsAt: subscription.trialEndsAt,
    graceEndsAt: subscription.graceEndsAt,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
  };
}

/**
 * Estado do acesso da CONTA (nao de uma linha): diz se ha acesso agora, por
 * que nao ha, e se existe caminho de volta sem criar assinatura nova.
 */
function accessSummary(
  subscription: SubscriptionWithPlan | null,
  now: Date,
): SubscriptionAccess & { hasSubscription: boolean; now: Date } {
  if (!subscription) {
    return {
      effective: false,
      state: 'NONE',
      blockedBy: null,
      blockedAt: null,
      repairable: false,
      hasSubscription: false,
      now,
    };
  }
  return {
    ...subscriptionAccess(subscription, now),
    hasSubscription: true,
    now,
  };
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
