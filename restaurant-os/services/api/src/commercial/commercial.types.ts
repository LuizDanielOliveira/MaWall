import { ConflictException } from '@nestjs/common';
import { SubscriptionStatus, type Prisma } from '@prisma/client';

export type EntitlementSource = 'PLAN' | 'OVERRIDE' | 'NONE';

/**
 * Ciclo padrao de faturamento, em dias. Fonte unica compartilhada pelos tres
 * caminhos que abrem janela de acesso — lifecycle dirigido por relogio,
 * liquidacao de fatura paga e reativacao manual do super-admin. Se cada um
 * inventasse o proprio tamanho, o mesmo cliente receberia janelas diferentes
 * dependendo de por onde o dinheiro entrou.
 */
export const BILLING_CYCLE_DAYS = 30;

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
  /**
   * true quando a assinatura esta inadimplente (PAST_DUE) e o entitlement do
   * plano marca a capability como restrita durante dunning
   * (config.dunningRestricted === true). Degradacao e reversivel: pagar
   * dentro da carencia devolve tudo.
   */
  degraded?: boolean;
}

/**
 * Maquina de estados de assinatura — fonte unica, compartilhada entre o
 * update manual do super-admin (CommercialAdminService) e as transicoes
 * automaticas dirigidas por relogio (SubscriptionLifecycleService).
 *
 * TRIAL -> PAST_DUE existe porque a conversao de trial cobra a primeira
 * fatura: se a cobranca falha, o tenant entra em carencia (o reconcile de
 * billing ja fazia essa transicao na pratica; aqui ela vira lei declarada).
 * CANCELLED e terminal: nenhum caminho sai dele — reativar e criar assinatura
 * nova, preservando o historico da antiga.
 */
const SUBSCRIPTION_TRANSITIONS: Record<
  SubscriptionStatus,
  SubscriptionStatus[]
> = {
  TRIAL: [
    SubscriptionStatus.TRIAL,
    SubscriptionStatus.ACTIVE,
    SubscriptionStatus.PAST_DUE,
    SubscriptionStatus.SUSPENDED,
    SubscriptionStatus.CANCELLED,
  ],
  ACTIVE: [
    SubscriptionStatus.ACTIVE,
    SubscriptionStatus.PAST_DUE,
    SubscriptionStatus.SUSPENDED,
    SubscriptionStatus.CANCELLED,
  ],
  PAST_DUE: [
    SubscriptionStatus.PAST_DUE,
    SubscriptionStatus.ACTIVE,
    SubscriptionStatus.SUSPENDED,
    SubscriptionStatus.CANCELLED,
  ],
  SUSPENDED: [
    SubscriptionStatus.SUSPENDED,
    SubscriptionStatus.ACTIVE,
    SubscriptionStatus.CANCELLED,
  ],
  CANCELLED: [],
};

export function assertSubscriptionTransition(
  from: SubscriptionStatus,
  to: SubscriptionStatus,
) {
  if (!SUBSCRIPTION_TRANSITIONS[from].includes(to)) {
    throw new ConflictException(
      `Transicao de assinatura invalida: ${from} -> ${to}.`,
    );
  }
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
