import type { Prisma } from '@prisma/client';

export type EntitlementSource = 'PLAN' | 'OVERRIDE' | 'NONE';

export interface ResolvedEntitlement {
  capability: string;
  enabled: boolean;
  limit: number | null;
  config: Prisma.JsonValue | null;
  source: EntitlementSource;
  subscriptionId: string | null;
  planCode: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
}

export interface ReserveUsageInput {
  tenantId: string;
  branchId?: string | null;
  metric: string;
  reservationKey: string;
  quantity: number;
  /** @deprecated Billing periods are derived server-side from the subscription. */
  periodStart?: Date;
  /** @deprecated Billing periods are derived server-side from the subscription. */
  periodEnd?: Date;
  expiresAt: Date;
}

export type ReserveUsageForCurrentPeriodInput = Omit<
  ReserveUsageInput,
  'periodStart' | 'periodEnd'
>;

export interface UsageWindow {
  periodStart: Date;
  periodEnd: Date;
}

export interface UsageDecision {
  allowed: boolean;
  limit: number | null;
  consumed: number;
  reserved: number;
  requested: number;
  remaining: number | null;
}

export function decideUsage(
  limit: number | null,
  consumed: number,
  reserved: number,
  requested: number,
): UsageDecision {
  const total = consumed + reserved + requested;
  return {
    allowed: limit === null || total <= limit,
    limit,
    consumed,
    reserved,
    requested,
    remaining: limit === null ? null : Math.max(0, limit - total),
  };
}
