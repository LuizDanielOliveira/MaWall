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
/**
 * OS STATUS VIVOS — tudo que nao e `CANCELLED`.
 *
 * Esta lista existia COPIADA em quatro arquivos (`entitlements.service`,
 * `commercial-admin.service`, `subscription-lifecycle.service` e o indice
 * parcial do banco), sempre com os mesmos quatro valores escritos a mao. Ao
 * acrescentar dois degraus a regua em 25/08/2026, cada copia esquecida virava
 * um defeito silencioso diferente: a conta some do painel, a reativacao cria
 * linha nova, o cancelamento agendado nunca executa, duas assinaturas vivas
 * coexistem.
 *
 * Uma lista, um lugar. Quem precisar de um subconjunto declara o subconjunto
 * com o proprio nome e o proprio motivo — nunca reescreve a lista inteira.
 *
 * O espelho desta lista no banco e o predicado do indice
 * `TenantSubscription_one_current_per_tenant_key`. Os dois tem de andar juntos,
 * e o preflight de schema confere o predicado por token.
 */
export const LIVE_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = [
  SubscriptionStatus.TRIAL,
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.LIMITED,
  SubscriptionStatus.SUSPENSION_SCHEDULED,
  SubscriptionStatus.SUSPENDED,
];

/**
 * Os degraus da regua em que a OPERACAO CONTINUA INTEGRAL.
 *
 * A politica de 25/08/2026 e explicita: PDV, caixa, mesas, pedidos, link
 * publico, KDS, impressao, pagamentos e fiscal ja configurado seguem
 * funcionando em `PAST_DUE`, `LIMITED` e `SUSPENSION_SCHEDULED`. `LIMITED`
 * bloqueia EXPANSAO administrativa, nao atendimento; `SUSPENSION_SCHEDULED` e
 * aviso, nao corte. O corte comeca em `SUSPENDED`.
 */
export const OPERATING_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = [
  SubscriptionStatus.TRIAL,
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.LIMITED,
  SubscriptionStatus.SUSPENSION_SCHEDULED,
];

/**
 * Os degraus em que a EXPANSAO ADMINISTRATIVA esta bloqueada — nova filial,
 * novo usuario, nova integracao, upgrade. Ninguem esta com fome esperando por
 * um cadastro, e este e exatamente o proposito de `LIMITED` existir.
 */
export const EXPANSION_BLOCKED_STATUSES: readonly SubscriptionStatus[] = [
  SubscriptionStatus.LIMITED,
  SubscriptionStatus.SUSPENSION_SCHEDULED,
  SubscriptionStatus.SUSPENDED,
];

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
    // Os dois degraus novos da regua de 25/08/2026. `SUSPENSION_SCHEDULED`
    // entra direto porque o relogio pode atrasar: uma conta parada em D+1 que
    // so seja processada depois de D+25 nao pode ser obrigada a passar por
    // LIMITED so para satisfazer a tabela.
    SubscriptionStatus.LIMITED,
    SubscriptionStatus.SUSPENSION_SCHEDULED,
    SubscriptionStatus.SUSPENDED,
    SubscriptionStatus.CANCELLED,
  ],
  /*
   * LIMITED (D+15) — bloqueia EXPANSAO, nao operacao.
   *
   * Nao volta para PAST_DUE pela mesma regra que ja governa SUSPENDED: a regua
   * so avanca. Quem paga vai direto para ACTIVE, de qualquer degrau — e esse e
   * o unico caminho de volta que existe.
   */
  LIMITED: [
    SubscriptionStatus.LIMITED,
    SubscriptionStatus.ACTIVE,
    SubscriptionStatus.SUSPENSION_SCHEDULED,
    // Pulo D+15 -> D+30 para o caso de o tick de D+25 nao ter rodado.
    SubscriptionStatus.SUSPENDED,
    SubscriptionStatus.CANCELLED,
  ],
  /*
   * SUSPENSION_SCHEDULED (D+25) — o restaurante ja recebeu data e hora.
   *
   * NAO regride para LIMITED. Desagendar a suspensao sem quitar seria util num
   * acordo parcial, mas e uma decisao comercial que ninguem tomou; enquanto nao
   * for tomada, a unica saida sem pagar e o cancelamento. Acrescentar a celula
   * depois e uma linha; tira-la de volta, com contas ja desagendadas, nao e.
   */
  SUSPENSION_SCHEDULED: [
    SubscriptionStatus.SUSPENSION_SCHEDULED,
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
