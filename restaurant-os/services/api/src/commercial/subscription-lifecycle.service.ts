import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingEventStatus,
  BillingInvoiceStatus,
  BillingPaymentStatus,
  Prisma,
  SubscriptionStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  BILLING_CHARGE_PROVIDER,
  BillingChargeError,
  type BillingChargeLookup,
  type BillingChargeOutcome,
  type BillingChargeProviderPort,
} from './billing-charge.port';
import { BILLING_CLOCK, type BillingClock } from './billing-clock';
import { lockCommercialTenant } from './commercial-admin.service';
import {
  assertCommercialReplay,
  commercialOperationFingerprint,
} from './commercial-idempotency';
import {
  assertSubscriptionTransition,
  BILLING_CYCLE_DAYS,
} from './commercial.types';

/**
 * BILL-SAAS-001 — lifecycle de assinatura dirigido por RELOGIO INJETADO.
 *
 * Nada aqui le Date.now(): cada tick captura UM instante do BillingClock e
 * decide todas as transicoes a partir dele. As invariantes de dinheiro:
 *
 * 1. Fatura de ciclo tem id externo DETERMINISTICO (assinatura+inicio do
 *    periodo) protegido por unique(provider, externalInvoiceId): dois ticks
 *    concorrentes nunca abrem duas faturas para o mesmo periodo.
 * 2. Cobranca usa idempotencyKey deterministica (fatura+tentativa): o
 *    provider (contrato da porta) nunca executa a mesma chave duas vezes.
 *    A tentativa deriva de BillingInvoice.chargeAttempts — contador POR
 *    FATURA que so cresce e NUNCA reseta. Derivar da assinatura
 *    (dunningAttempts) reusava chave queimada apos reativacao manual e o
 *    provider replayava a recusa antiga para sempre (achado BILL-SAAS-001).
 * 3. Todo registro de desfecho reentra por tenant sob o MESMO advisory lock
 *    das operacoes manuais do super-admin e re-le o estado antes de aplicar:
 *    o segundo gravador de uma corrida vira no-op.
 *
 * Ciclo fake-first de 30 dias fixos (calendario real vem com o provider real,
 * BLK-BILLING-001). Dunning em degraus D+1/D+3/D+5 do inicio da carencia, com
 * suspensao quando a carencia (7 dias) expira. Cancelamento e SEMPRE no fim do
 * ciclo e nunca apaga dados; suspensao tambem nao.
 */

// O tamanho do ciclo mora em commercial.types: o lifecycle, a liquidacao de
// fatura paga e a reativacao manual precisam da MESMA janela.
export { BILLING_CYCLE_DAYS };
export const DUNNING_GRACE_DAYS = 7;
export const DUNNING_RETRY_OFFSETS_DAYS: readonly number[] = [1, 3, 5];

const LIFECYCLE_ACTOR = 'subscription-lifecycle';
const LIFECYCLE_RECEIPT_PROVIDER = 'subscription-lifecycle';
const TICK_BATCH = 100;
const OPERATION_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,120}$/;

export function cycleInvoiceExternalId(
  subscriptionId: string,
  periodStart: Date,
) {
  return `slc:${subscriptionId}:${periodStart.toISOString()}`;
}

export function prorationInvoiceExternalId(
  subscriptionId: string,
  operationKey: string,
) {
  return `slc-proration:${subscriptionId}:${operationKey}`;
}

export function chargeIdempotencyKey(
  externalInvoiceId: string,
  attempt: number,
) {
  return `${externalInvoiceId}#a${attempt}`;
}

/**
 * Marca, no proprio registro da fatura, que ESTA chave de cobranca saiu sem
 * desfecho conhecido. E o unico estado que permite ao proximo tick CONSULTAR
 * antes de cobrar de novo.
 */
const PENDING_CHARGE_KEY = 'pendingChargeKey';

/**
 * O que fazer com um erro da porta de cobranca.
 *
 * A porta declara `failureClass`/`retryable` por classe de falha e ate
 * 23/08/2026 NENHUM codigo lia esses campos: todo erro caia no mesmo caminho
 * "nao mexe no estado". Consequencia real de uma falha que nunca vai dar certo
 * (resposta fora do contrato, pedido invalido, cobranca inexistente): a fatura
 * ficava OPEN para sempre, chargeAttempts parado, a assinatura nunca virava
 * PAST_DUE nem SUSPENDED — acesso de graca eterno, com uma linha de audit por
 * tick por fatura.
 *
 *  - RETRY_SAME_KEY: desfecho DESCONHECIDO (timeout/indisponivel, ou erro nao
 *    tipado do adapter). O dinheiro pode ter movido; o proximo tick reconcilia
 *    pela MESMA chave antes de cobrar.
 *  - RECONCILE_BEFORE_BURN: falha definitiva de forma AMBIGUA quanto ao efeito.
 *    Retentar nunca vai aprovar, mas o pedido pode ter sido capturado — so
 *    queima a tentativa depois que a consulta PROVAR que o provider nunca viu
 *    a chave.
 *  - BURN_ATTEMPT: falha definitiva DESTA tentativa cuja classe PROVA que o
 *    efeito nao aconteceu. Queima a tentativa como uma recusa: degrau de
 *    dunning e, esgotada a carencia, suspensao.
 *  - HALT: provider desligado (BLK-BILLING-001). Nao e inadimplencia do
 *    assinante: audita e para, sem queimar tentativa. O kill switch do tick ja
 *    impede chegar aqui com o provider default-off.
 *
 * A REGRA que separa BURN_ATTEMPT de RECONCILE_BEFORE_BURN e uma so: queimar a
 * tentativa cunha a chave #a(n+1) e manda dinheiro DE NOVO, entao so pode
 * queimar a classe de falha que PROVA que nao houve efeito.
 */
export type ChargeErrorDisposition =
  'RETRY_SAME_KEY' | 'RECONCILE_BEFORE_BURN' | 'BURN_ATTEMPT' | 'HALT';

export function chargeErrorDisposition(error: unknown): ChargeErrorDisposition {
  if (!(error instanceof BillingChargeError)) return 'RETRY_SAME_KEY';
  if (error.failureClass === 'DISABLED') return 'HALT';
  if (error.retryable) return 'RETRY_SAME_KEY';
  // `retryable = false` responde "adianta retentar?", NAO "houve efeito?".
  // MALFORMED e o desfecho AMBIGUO da porta: 200 com corpo ilegivel significa
  // que o pedido FOI processado — o cartao pode estar capturado e a resposta e
  // que nao deu para ler. Queimar aqui cunharia a chave da tentativa seguinte
  // e cobraria a MESMA fatura duas vezes, com o primeiro pagamento perdido.
  // NOT_FOUND e resposta LEGIVEL e estruturada do provider recusando o pedido:
  // essa sim prova que nenhuma cobranca nasceu.
  return error.failureClass === 'MALFORMED'
    ? 'RECONCILE_BEFORE_BURN'
    : 'BURN_ATTEMPT';
}

/**
 * Rotulo do erro para audit/dunning. Erro TIPADO entra pelo `code` (constante
 * fixa da porta): audit e metadata de fatura nunca copiam texto que um adapter
 * real possa ter montado com payload, chave ou identidade do tenant.
 */
export function chargeErrorLabel(error: unknown): string {
  if (error instanceof BillingChargeError) return error.code;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Proximo degrau de recobranca, medido do INICIO da carencia (deterministico:
 * graceEndsAt - 7d), nunca do "agora" — assim dois ticks no mesmo instante
 * calculam o mesmo degrau. `failedAttempts` conta as cobrancas do ciclo que ja
 * falharam (1 = cobranca inicial falhou). null = degraus esgotados; a
 * assinatura aguarda a carencia expirar para suspender.
 */
export function nextDunningRetryAt(
  graceStartsAt: Date,
  failedAttempts: number,
): Date | null {
  const index = failedAttempts - 1;
  if (index < 0 || index >= DUNNING_RETRY_OFFSETS_DAYS.length) return null;
  return addDays(graceStartsAt, DUNNING_RETRY_OFFSETS_DAYS[index]);
}

/**
 * Pro-rata linear pela fracao restante do periodo. Positivo = upgrade (cobrar
 * agora); negativo = downgrade (virar credito para o proximo ciclo). Fora do
 * periodo o resultado e 0 — nunca extrapola.
 */
export function prorationDeltaCents(
  currentPriceCents: number,
  targetPriceCents: number,
  periodStart: Date,
  periodEnd: Date,
  now: Date,
): number {
  const total = periodEnd.getTime() - periodStart.getTime();
  if (total <= 0) return 0;
  const remaining = Math.min(
    Math.max(periodEnd.getTime() - now.getTime(), 0),
    total,
  );
  return Math.round(
    (targetPriceCents - currentPriceCents) * (remaining / total),
  );
}

export interface LifecycleTickReport {
  enabled: boolean;
  now: Date;
  cancelled: number;
  cyclesOpened: number;
  chargesSucceeded: number;
  chargesFailed: number;
  suspended: number;
}

interface DueInvoice {
  id: string;
  tenantId: string;
  subscriptionId: string;
  externalInvoiceId: string;
  amountCents: number;
  currency: string;
}

@Injectable()
export class SubscriptionLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
    @Inject(BILLING_CLOCK) private readonly clock: BillingClock,
    @Inject(BILLING_CHARGE_PROVIDER)
    private readonly chargeProvider: BillingChargeProviderPort,
  ) {}

  /**
   * Kill switch (default-off): sem BILLING_LIFECYCLE_ENABLED=true E um
   * provider de cobranca habilitado, o tick nao move estado nem dinheiro.
   */
  private lifecycleEnabled(): boolean {
    return (
      this.config.get<string>('BILLING_LIFECYCLE_ENABLED', 'false') ===
        'true' && this.chargeProvider.enabled
    );
  }

  private assertLifecycleEnabled() {
    if (!this.lifecycleEnabled()) {
      throw new ServiceUnavailableException(
        'Lifecycle de cobranca desabilitado (BILLING_LIFECYCLE_ENABLED / ' +
          'BLK-BILLING-001): nenhuma operacao monetaria automatica disponivel.',
      );
    }
  }

  /**
   * Um passo do relogio. Idempotente por construcao: rodar duas vezes no
   * mesmo instante (sequencial ou concorrente) produz o mesmo estado e no
   * maximo UMA cobranca por fatura+tentativa.
   */
  async tick(): Promise<LifecycleTickReport> {
    const now = this.clock.now();
    const report: LifecycleTickReport = {
      enabled: this.lifecycleEnabled(),
      now,
      cancelled: 0,
      cyclesOpened: 0,
      chargesSucceeded: 0,
      chargesFailed: 0,
      suspended: 0,
    };
    if (!report.enabled) return report;
    await this.processDueCancellations(now, report);
    await this.openDueCycles(now, report);
    await this.collectDueCharges(now, report);
    await this.suspendExpiredGrace(now, report);
    return report;
  }

  /**
   * Cancelamento com fim de ciclo: marca a intencao AGORA, cobra nada a mais
   * e deixa o tick executar a transicao quando o relogio cruzar o limite.
   * Reversivel via revokeCancellation ate o fim do ciclo.
   */
  async requestCancellation(input: { tenantId: string; actorId: string }) {
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const current = await this.findCurrentSubscription(tx, input.tenantId);
      if (!current) {
        throw new BadRequestException('Assinatura atual nao encontrada.');
      }
      if (current.cancelAtPeriodEnd) return current;
      const updated = await tx.tenantSubscription.update({
        where: { tenantId_id: { tenantId: input.tenantId, id: current.id } },
        data: { cancelAtPeriodEnd: true },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.cancellation_requested',
        entity: 'TenantSubscription',
        entityId: current.id,
        before: auditJson(current),
        after: auditJson(updated),
      });
      return updated;
    });
  }

  async revokeCancellation(input: { tenantId: string; actorId: string }) {
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const current = await this.findCurrentSubscription(tx, input.tenantId);
      if (!current) {
        throw new BadRequestException('Assinatura atual nao encontrada.');
      }
      if (!current.cancelAtPeriodEnd) return current;
      const updated = await tx.tenantSubscription.update({
        where: { tenantId_id: { tenantId: input.tenantId, id: current.id } },
        data: { cancelAtPeriodEnd: false },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.cancellation_revoked',
        entity: 'TenantSubscription',
        entityId: current.id,
        before: auditJson(current),
        after: auditJson(updated),
      });
      return updated;
    });
  }

  /**
   * Troca de plano com pro-rata: upgrade cobra AGORA a diferenca proporcional
   * ao restante do periodo; downgrade vira credito consumido na proxima
   * fatura de ciclo. Idempotente por operationKey (receipt em
   * BillingEventReceipt com unique(provider, eventId)).
   */
  async changePlan(input: {
    tenantId: string;
    actorId: string;
    planCode: string;
    planVersion?: number;
    idempotencyKey: string;
  }) {
    this.assertLifecycleEnabled();
    if (!OPERATION_KEY_PATTERN.test(input.idempotencyKey)) {
      throw new BadRequestException('Chave idempotente invalida.');
    }
    const now = this.clock.now();
    const fingerprint = commercialOperationFingerprint({
      tenantId: input.tenantId,
      planCode: input.planCode,
      planVersion: input.planVersion ?? null,
    });
    const eventId = `plan-change:${input.tenantId}:${input.idempotencyKey}`;

    const result = await this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const receipt = await tx.billingEventReceipt.findFirst({
        where: {
          tenantId: input.tenantId,
          provider: LIFECYCLE_RECEIPT_PROVIDER,
          eventId,
        },
      });
      if (receipt) {
        assertCommercialReplay(receipt.bodyHash, fingerprint);
        const subscription = await this.findCurrentSubscription(
          tx,
          input.tenantId,
        );
        return {
          replay: true,
          subscription,
          prorationInvoice: null as DueInvoice | null,
          deltaCents: 0,
          amountDueCents: 0,
        };
      }

      const current = await tx.tenantSubscription.findFirst({
        where: {
          tenantId: input.tenantId,
          status: {
            in: [SubscriptionStatus.TRIAL, SubscriptionStatus.ACTIVE],
          },
        },
        orderBy: { createdAt: 'desc' },
        include: { planVersion: { include: { plan: true } } },
      });
      if (!current) {
        throw new BadRequestException(
          'Troca de plano exige assinatura TRIAL ou ACTIVE em dia.',
        );
      }
      if (current.cancelAtPeriodEnd) {
        throw new ConflictException(
          'Cancelamento pendente: revogue-o antes de trocar de plano.',
        );
      }
      const target = await tx.planVersion.findFirst({
        where: {
          plan: { code: input.planCode, isActive: true },
          ...(input.planVersion !== undefined
            ? { version: input.planVersion }
            : {}),
          effectiveAt: { lte: now },
          OR: [{ retiredAt: null }, { retiredAt: { gt: now } }],
        },
        orderBy: { version: 'desc' },
        include: { plan: true },
      });
      if (!target) {
        throw new BadRequestException('Plano/versao indisponivel.');
      }
      if (target.currency !== current.planVersion.currency) {
        throw new ConflictException(
          'Pro-rata entre moedas diferentes nao e suportado.',
        );
      }

      let deltaCents = 0;
      let amountDueCents = 0;
      let creditCents = current.creditCents;
      let prorationInvoice: DueInvoice | null = null;
      if (
        target.id !== current.planVersionId &&
        current.status === SubscriptionStatus.ACTIVE
      ) {
        deltaCents = prorationDeltaCents(
          current.planVersion.monthlyPriceCents,
          target.monthlyPriceCents,
          current.currentPeriodStart,
          current.currentPeriodEnd,
          now,
        );
        if (deltaCents < 0) {
          creditCents += -deltaCents;
        } else if (deltaCents > 0) {
          const creditApplied = Math.min(creditCents, deltaCents);
          amountDueCents = deltaCents - creditApplied;
          creditCents -= creditApplied;
          const externalInvoiceId = prorationInvoiceExternalId(
            current.id,
            input.idempotencyKey,
          );
          const settled = amountDueCents === 0;
          const invoice = await tx.billingInvoice.create({
            data: {
              tenantId: input.tenantId,
              subscriptionId: current.id,
              provider: this.chargeProvider.provider,
              externalInvoiceId,
              status: settled
                ? BillingInvoiceStatus.PAID
                : BillingInvoiceStatus.OPEN,
              amountCents: amountDueCents,
              currency: target.currency,
              dueAt: now,
              periodStart: now,
              periodEnd: current.currentPeriodEnd,
              paidAt: settled ? now : null,
              metadata: {
                kind: 'proration',
                fromPlan: current.planVersion.plan.code,
                toPlan: target.plan.code,
                deltaCents,
                creditAppliedCents: creditApplied,
              },
            },
          });
          if (!settled) {
            prorationInvoice = {
              id: invoice.id,
              tenantId: invoice.tenantId,
              subscriptionId: invoice.subscriptionId,
              externalInvoiceId: invoice.externalInvoiceId,
              amountCents: invoice.amountCents,
              currency: invoice.currency,
            };
          }
        }
      }

      const updated = await tx.tenantSubscription.update({
        where: { tenantId_id: { tenantId: input.tenantId, id: current.id } },
        data: { planVersionId: target.id, creditCents },
      });
      await tx.billingEventReceipt.create({
        data: {
          tenantId: input.tenantId,
          provider: LIFECYCLE_RECEIPT_PROVIDER,
          eventId,
          eventType: 'subscription.plan_changed',
          bodyHash: fingerprint,
          status: BillingEventStatus.PROCESSED,
          processedAt: now,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.plan_changed',
        entity: 'TenantSubscription',
        entityId: current.id,
        before: auditJson({
          planCode: current.planVersion.plan.code,
          planVersionId: current.planVersionId,
          creditCents: current.creditCents,
        }),
        after: auditJson({
          planCode: target.plan.code,
          planVersionId: target.id,
          creditCents,
        }),
        metadata: {
          operationKey: input.idempotencyKey,
          deltaCents,
          amountDueCents,
        },
      });
      return {
        replay: false,
        subscription: updated,
        prorationInvoice,
        deltaCents,
        amountDueCents,
      };
    });

    // Upgrade cobra imediatamente, fora da transacao (I/O de provider nunca
    // dentro de tx). Se o processo cair aqui, o proximo tick recupera a
    // fatura OPEN com a MESMA idempotencyKey — nada cobra duas vezes.
    if (result.prorationInvoice) {
      const report = emptyReport(now);
      await this.executeChargeForInvoice(result.prorationInvoice, now, report);
    }
    return {
      replay: result.replay,
      subscription: result.subscription,
      deltaCents: result.deltaCents,
      amountDueCents: result.amountDueCents,
    };
  }

  // ── Fases do tick ────────────────────────────────────────────────────────

  private async processDueCancellations(
    now: Date,
    report: LifecycleTickReport,
  ) {
    const due = await this.prisma.tenantSubscription.findMany({
      where: {
        cancelAtPeriodEnd: true,
        OR: [
          { status: SubscriptionStatus.TRIAL, trialEndsAt: { lte: now } },
          {
            status: {
              in: [
                SubscriptionStatus.ACTIVE,
                SubscriptionStatus.PAST_DUE,
                SubscriptionStatus.SUSPENDED,
              ],
            },
            currentPeriodEnd: { lte: now },
          },
        ],
      },
      select: { id: true, tenantId: true },
      orderBy: { createdAt: 'asc' },
      take: TICK_BATCH,
    });
    for (const candidate of due) {
      await this.prisma.$transaction(async (tx) => {
        await lockCommercialTenant(tx, candidate.tenantId);
        const subscription = await tx.tenantSubscription.findFirst({
          where: { id: candidate.id, tenantId: candidate.tenantId },
        });
        if (
          !subscription ||
          !subscription.cancelAtPeriodEnd ||
          subscription.status === SubscriptionStatus.CANCELLED
        ) {
          return;
        }
        const boundary =
          subscription.status === SubscriptionStatus.TRIAL
            ? subscription.trialEndsAt
            : subscription.currentPeriodEnd;
        if (!boundary || boundary > now) return;
        assertSubscriptionTransition(
          subscription.status,
          SubscriptionStatus.CANCELLED,
        );
        const updated = await tx.tenantSubscription.update({
          where: {
            tenantId_id: {
              tenantId: subscription.tenantId,
              id: subscription.id,
            },
          },
          data: {
            status: SubscriptionStatus.CANCELLED,
            cancelledAt: boundary,
            graceEndsAt: null,
            nextChargeAt: null,
          },
        });
        // Cancelar encerra a COBRANCA, nunca os dados: faturas abertas do
        // lifecycle viram VOID (nao ha mais o que coletar), pagas ficam pagas
        // e o historico inteiro permanece.
        const voided = await tx.billingInvoice.updateMany({
          where: {
            tenantId: subscription.tenantId,
            subscriptionId: subscription.id,
            provider: this.chargeProvider.provider,
            status: BillingInvoiceStatus.OPEN,
          },
          data: { status: BillingInvoiceStatus.VOID, paidAt: null },
        });
        await this.audit.createWithin(tx, {
          tenantId: subscription.tenantId,
          userId: LIFECYCLE_ACTOR,
          action: 'commercial.subscription.lifecycle_cancelled',
          entity: 'TenantSubscription',
          entityId: subscription.id,
          before: auditJson(subscription),
          after: auditJson(updated),
          metadata: {
            boundary: boundary.toISOString(),
            voidedInvoices: voided.count,
          },
        });
        report.cancelled += 1;
      });
    }
  }

  /**
   * Abre o proximo ciclo (conversao de trial ou renovacao): roda o periodo,
   * abre a fatura deterministica e consome credito de pro-rata. UM ciclo por
   * assinatura por tick — atraso longo gera recuperacao gradual, nunca uma
   * rajada de cobrancas.
   */
  private async openDueCycles(now: Date, report: LifecycleTickReport) {
    const due = await this.prisma.tenantSubscription.findMany({
      where: {
        cancelAtPeriodEnd: false,
        OR: [
          { status: SubscriptionStatus.TRIAL, trialEndsAt: { lte: now } },
          { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: { lte: now } },
        ],
      },
      select: { id: true, tenantId: true },
      orderBy: { createdAt: 'asc' },
      take: TICK_BATCH,
    });
    for (const candidate of due) {
      await this.prisma.$transaction(async (tx) => {
        await lockCommercialTenant(tx, candidate.tenantId);
        const subscription = await tx.tenantSubscription.findFirst({
          where: { id: candidate.id, tenantId: candidate.tenantId },
          include: { planVersion: true },
        });
        if (!subscription || subscription.cancelAtPeriodEnd) return;
        let periodStart: Date;
        if (subscription.status === SubscriptionStatus.TRIAL) {
          if (!subscription.trialEndsAt || subscription.trialEndsAt > now) {
            return;
          }
          periodStart = subscription.trialEndsAt;
        } else if (subscription.status === SubscriptionStatus.ACTIVE) {
          if (subscription.currentPeriodEnd > now) return;
          periodStart = subscription.currentPeriodEnd;
        } else {
          return;
        }
        const periodEnd = addDays(periodStart, BILLING_CYCLE_DAYS);
        const priceCents = subscription.planVersion.monthlyPriceCents;
        const externalInvoiceId = cycleInvoiceExternalId(
          subscription.id,
          periodStart,
        );
        const existingInvoice = await tx.billingInvoice.findFirst({
          where: {
            tenantId: subscription.tenantId,
            provider: this.chargeProvider.provider,
            externalInvoiceId,
          },
        });
        // Credito so e consumido quando a fatura NASCE; se ela ja existe
        // (recuperacao pos-crash), o consumo ja aconteceu na mesma tx.
        const creditApplied = existingInvoice
          ? 0
          : Math.min(subscription.creditCents, priceCents);
        const amountDueCents = existingInvoice
          ? existingInvoice.amountCents
          : priceCents - creditApplied;
        if (!existingInvoice) {
          const settled = amountDueCents === 0;
          await tx.billingInvoice.create({
            data: {
              tenantId: subscription.tenantId,
              subscriptionId: subscription.id,
              provider: this.chargeProvider.provider,
              externalInvoiceId,
              status: settled
                ? BillingInvoiceStatus.PAID
                : BillingInvoiceStatus.OPEN,
              amountCents: amountDueCents,
              currency: subscription.planVersion.currency,
              dueAt: now,
              periodStart,
              periodEnd,
              paidAt: settled ? now : null,
              metadata: {
                kind: 'cycle',
                priceCents,
                creditAppliedCents: creditApplied,
              },
            },
          });
        }
        const wasTrial = subscription.status === SubscriptionStatus.TRIAL;
        assertSubscriptionTransition(
          subscription.status,
          SubscriptionStatus.ACTIVE,
        );
        await tx.tenantSubscription.update({
          where: {
            tenantId_id: {
              tenantId: subscription.tenantId,
              id: subscription.id,
            },
          },
          data: {
            status: SubscriptionStatus.ACTIVE,
            trialEndsAt: null,
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            graceEndsAt: null,
            dunningAttempts: 0,
            nextChargeAt: null,
            creditCents: subscription.creditCents - creditApplied,
          },
        });
        await this.audit.createWithin(tx, {
          tenantId: subscription.tenantId,
          userId: LIFECYCLE_ACTOR,
          action: wasTrial
            ? 'commercial.subscription.trial_converted'
            : 'commercial.subscription.cycle_renewed',
          entity: 'TenantSubscription',
          entityId: subscription.id,
          metadata: {
            periodStart: periodStart.toISOString(),
            periodEnd: periodEnd.toISOString(),
            amountDueCents,
            creditAppliedCents: creditApplied,
          },
        });
        report.cyclesOpened += 1;
      });
    }
  }

  /**
   * Coleta faturas abertas do lifecycle: cobranca inicial do ciclo (ACTIVE,
   * nenhuma falha ainda) e degraus de dunning (PAST_DUE com degrau vencido
   * dentro da carencia).
   */
  private async collectDueCharges(now: Date, report: LifecycleTickReport) {
    const dueInvoices = await this.prisma.billingInvoice.findMany({
      where: {
        provider: this.chargeProvider.provider,
        status: BillingInvoiceStatus.OPEN,
        amountCents: { gt: 0 },
        subscription: {
          OR: [
            { status: SubscriptionStatus.ACTIVE, dunningAttempts: 0 },
            {
              status: SubscriptionStatus.PAST_DUE,
              nextChargeAt: { lte: now },
              graceEndsAt: { gt: now },
            },
          ],
        },
      },
      select: {
        id: true,
        tenantId: true,
        subscriptionId: true,
        externalInvoiceId: true,
        amountCents: true,
        currency: true,
      },
      orderBy: { createdAt: 'asc' },
      take: TICK_BATCH,
    });
    for (const invoice of dueInvoices) {
      await this.executeChargeForInvoice(invoice, now, report);
    }
  }

  private async suspendExpiredGrace(now: Date, report: LifecycleTickReport) {
    const due = await this.prisma.tenantSubscription.findMany({
      where: {
        status: SubscriptionStatus.PAST_DUE,
        graceEndsAt: { lte: now },
      },
      select: { id: true, tenantId: true },
      orderBy: { createdAt: 'asc' },
      take: TICK_BATCH,
    });
    for (const candidate of due) {
      await this.prisma.$transaction(async (tx) => {
        await lockCommercialTenant(tx, candidate.tenantId);
        const subscription = await tx.tenantSubscription.findFirst({
          where: { id: candidate.id, tenantId: candidate.tenantId },
        });
        if (
          !subscription ||
          subscription.status !== SubscriptionStatus.PAST_DUE ||
          !subscription.graceEndsAt ||
          subscription.graceEndsAt > now
        ) {
          return;
        }
        assertSubscriptionTransition(
          subscription.status,
          SubscriptionStatus.SUSPENDED,
        );
        const updated = await tx.tenantSubscription.update({
          where: {
            tenantId_id: {
              tenantId: subscription.tenantId,
              id: subscription.id,
            },
          },
          data: {
            status: SubscriptionStatus.SUSPENDED,
            nextChargeAt: null,
          },
        });
        await this.audit.createWithin(tx, {
          tenantId: subscription.tenantId,
          userId: LIFECYCLE_ACTOR,
          action: 'commercial.subscription.suspended_for_nonpayment',
          entity: 'TenantSubscription',
          entityId: subscription.id,
          before: auditJson(subscription),
          after: auditJson(updated),
        });
        report.suspended += 1;
      });
    }
  }

  // ── Cobranca ─────────────────────────────────────────────────────────────

  /**
   * Executa UMA tentativa de cobranca para a fatura. A tentativa e derivada
   * do contador persistido DA FATURA (chargeAttempts + 1) — nunca do estado
   * de dunning da assinatura, que reseta e reusaria chave queimada —, a
   * chave e deterministica e o registro do desfecho reentra por tenant
   * re-lendo o estado: corrida entre dois ticks resulta em uma unica
   * cobranca e um unico registro.
   */
  private async executeChargeForInvoice(
    invoice: DueInvoice,
    now: Date,
    report: LifecycleTickReport,
  ) {
    const [subscription, currentInvoice] = await Promise.all([
      this.prisma.tenantSubscription.findFirst({
        where: { id: invoice.subscriptionId, tenantId: invoice.tenantId },
        select: { status: true },
      }),
      this.prisma.billingInvoice.findFirst({
        where: { id: invoice.id, tenantId: invoice.tenantId },
        select: { status: true, chargeAttempts: true, metadata: true },
      }),
    ]);
    if (
      !subscription ||
      (subscription.status !== SubscriptionStatus.ACTIVE &&
        subscription.status !== SubscriptionStatus.PAST_DUE)
    ) {
      return;
    }
    if (
      !currentInvoice ||
      currentInvoice.status !== BillingInvoiceStatus.OPEN
    ) {
      return;
    }
    const attempt = currentInvoice.chargeAttempts + 1;
    const idempotencyKey = chargeIdempotencyKey(
      invoice.externalInvoiceId,
      attempt,
    );
    // A tentativa anterior saiu com desfecho DESCONHECIDO nesta MESMA chave:
    // consultar antes de cobrar. Provider real expira a janela de idempotencia
    // (Stripe: 24h) e um POST com a chave vencida cobra DE NOVO — a consulta e
    // o unico jeito de descobrir que o dinheiro ja saiu.
    if (readPendingChargeKey(currentInvoice.metadata) === idempotencyKey) {
      const settled = await this.reconcilePendingCharge(
        invoice,
        attempt,
        idempotencyKey,
        now,
        report,
      );
      if (settled) return;
    }
    let outcome: BillingChargeOutcome;
    try {
      outcome = await this.chargeProvider.charge({
        tenantId: invoice.tenantId,
        subscriptionId: invoice.subscriptionId,
        externalInvoiceId: invoice.externalInvoiceId,
        amountCents: invoice.amountCents,
        currency: invoice.currency,
        attempt,
        idempotencyKey,
      });
    } catch (error) {
      const disposition = chargeErrorDisposition(error);
      if (disposition === 'BURN_ATTEMPT') {
        // Falha DEFINITIVA desta tentativa e SEM efeito no provider (a classe
        // prova): tratar como recusa, senao a fatura fica OPEN para sempre e a
        // conta usa o sistema de graca.
        await this.recordChargeFailure(
          invoice,
          attempt,
          chargeErrorLabel(error),
          now,
        );
        report.chargesFailed += 1;
        return;
      }
      if (
        disposition === 'RETRY_SAME_KEY' ||
        disposition === 'RECONCILE_BEFORE_BURN'
      ) {
        // Desfecho DESCONHECIDO ou AMBIGUO (nao e recusa): nao mexe no
        // dinheiro, mas deixa a chave em voo marcada — e a marca que autoriza
        // CONSULTAR antes de cobrar, aqui e no proximo tick se a consulta
        // tambem cair.
        await this.markPendingCharge(invoice, idempotencyKey);
      }
      await this.audit.create({
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.charge_errored',
        entity: 'BillingInvoice',
        entityId: invoice.id,
        metadata: {
          idempotencyKey,
          disposition,
          error: chargeErrorLabel(error),
        },
      });
      if (disposition === 'RECONCILE_BEFORE_BURN') {
        // Falha que nunca vai aprovar, mas que NAO prova ausencia de efeito
        // (corpo ilegivel = o pedido foi processado). Consultar a chave antes
        // de queimar a tentativa: se o provider capturou, o desfecho e
        // liquidado aqui e a chave #a(n+1) nunca nasce; se a consulta tambem
        // falhar, a fatura fica em quarentena com a marca em voo.
        const settled = await this.reconcilePendingCharge(
          invoice,
          attempt,
          idempotencyKey,
          now,
          report,
        );
        if (settled) return;
        // UNKNOWN: o provider nunca viu a chave. AGORA esta provado que nao
        // houve efeito e a tentativa pode virar degrau de dunning.
        await this.recordChargeFailure(
          invoice,
          attempt,
          chargeErrorLabel(error),
          now,
        );
        report.chargesFailed += 1;
      }
      return;
    }
    if (outcome.status === 'SUCCEEDED') {
      await this.recordChargeSuccess(invoice, outcome.externalPaymentId, now);
      report.chargesSucceeded += 1;
    } else {
      await this.recordChargeFailure(
        invoice,
        attempt,
        outcome.failureCode,
        now,
      );
      report.chargesFailed += 1;
    }
  }

  /**
   * Resolve uma tentativa que ficou em desfecho DESCONHECIDO consultando o
   * provider pela MESMA chave. Devolve `true` quando o tick nao deve cobrar:
   * ou porque o desfecho ja existe la (liquidado aqui), ou porque a consulta
   * tambem falhou e continua desconhecido — cobrar as cegas com a janela de
   * idempotencia possivelmente vencida e dinheiro em dobro no cartao do dono.
   */
  private async reconcilePendingCharge(
    invoice: DueInvoice,
    attempt: number,
    idempotencyKey: string,
    now: Date,
    report: LifecycleTickReport,
  ): Promise<boolean> {
    let lookup: BillingChargeLookup;
    try {
      lookup = await this.chargeProvider.getCharge({
        tenantId: invoice.tenantId,
        externalInvoiceId: invoice.externalInvoiceId,
        idempotencyKey,
      });
    } catch (error) {
      // Consulta sem resposta = QUARENTENA deliberada da fatura, nao dunning:
      // queimar a tentativa aqui criaria a chave #a(n+1) e cobraria de novo um
      // dinheiro que pode ja ter saido. A fatura fica parada com trilha de
      // audit por tick ate o provider responder ou o super-admin reconciliar
      // pela mao (BillingService.reconcile).
      await this.audit.create({
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.charge_lookup_errored',
        entity: 'BillingInvoice',
        entityId: invoice.id,
        metadata: { idempotencyKey, error: chargeErrorLabel(error) },
      });
      return true;
    }
    // UNKNOWN e o unico "pode cobrar": o provider nunca viu esta chave.
    if (lookup.status === 'UNKNOWN') return false;
    await this.audit.create({
      tenantId: invoice.tenantId,
      userId: LIFECYCLE_ACTOR,
      action: 'commercial.subscription.charge_reconciled',
      entity: 'BillingInvoice',
      entityId: invoice.id,
      metadata: { idempotencyKey, status: lookup.status },
    });
    if (lookup.status === 'SUCCEEDED') {
      await this.recordChargeSuccess(invoice, lookup.externalPaymentId, now);
      report.chargesSucceeded += 1;
      return true;
    }
    await this.recordChargeFailure(invoice, attempt, lookup.failureCode, now);
    report.chargesFailed += 1;
    return true;
  }

  /**
   * Grava a chave em voo no metadata da fatura. Sem lock de proposito: o valor
   * e deterministico (a chave da tentativa corrente), entao dois ticks
   * concorrentes escrevem o MESMO conteudo. Marca velha e inofensiva — a chave
   * carrega o numero da tentativa, e tentativa ja registrada nunca volta a ser
   * a corrente.
   */
  private async markPendingCharge(invoice: DueInvoice, idempotencyKey: string) {
    const current = await this.prisma.billingInvoice.findFirst({
      where: { id: invoice.id, tenantId: invoice.tenantId },
      select: { metadata: true },
    });
    if (!current) return;
    await this.prisma.billingInvoice.updateMany({
      where: { id: invoice.id, tenantId: invoice.tenantId },
      data: {
        metadata: {
          ...asJsonObject(current.metadata),
          [PENDING_CHARGE_KEY]: idempotencyKey,
        },
      },
    });
  }

  private async recordChargeSuccess(
    invoice: DueInvoice,
    externalPaymentId: string,
    now: Date,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, invoice.tenantId);
      const currentInvoice = await tx.billingInvoice.findFirst({
        where: { id: invoice.id, tenantId: invoice.tenantId },
      });
      // VOID no meio do caminho (cancelamento correu junto): nao registra
      // pagamento sobre fatura anulada — fica auditado para conciliacao.
      if (
        !currentInvoice ||
        currentInvoice.status === BillingInvoiceStatus.VOID
      ) {
        await this.audit.createWithin(tx, {
          tenantId: invoice.tenantId,
          userId: LIFECYCLE_ACTOR,
          action: 'commercial.subscription.charge_on_voided_invoice',
          entity: 'BillingInvoice',
          entityId: invoice.id,
          metadata: { externalPaymentId },
        });
        return;
      }
      const existingPayment = await tx.billingPayment.findFirst({
        where: {
          tenantId: invoice.tenantId,
          provider: this.chargeProvider.provider,
          externalPaymentId,
        },
      });
      if (!existingPayment) {
        await tx.billingPayment.create({
          data: {
            tenantId: invoice.tenantId,
            invoiceId: invoice.id,
            provider: this.chargeProvider.provider,
            externalPaymentId,
            status: BillingPaymentStatus.SUCCEEDED,
            amountCents: currentInvoice.amountCents,
            occurredAt: now,
          },
        });
      }
      if (currentInvoice.status !== BillingInvoiceStatus.PAID) {
        await tx.billingInvoice.update({
          where: {
            tenantId_id: { tenantId: invoice.tenantId, id: currentInvoice.id },
          },
          data: { status: BillingInvoiceStatus.PAID, paidAt: now },
        });
      }
      const subscription = await tx.tenantSubscription.findFirst({
        where: { id: invoice.subscriptionId, tenantId: invoice.tenantId },
      });
      if (
        subscription &&
        (subscription.status === SubscriptionStatus.ACTIVE ||
          subscription.status === SubscriptionStatus.PAST_DUE)
      ) {
        assertSubscriptionTransition(
          subscription.status,
          SubscriptionStatus.ACTIVE,
        );
        await tx.tenantSubscription.update({
          where: {
            tenantId_id: { tenantId: invoice.tenantId, id: subscription.id },
          },
          data: {
            status: SubscriptionStatus.ACTIVE,
            graceEndsAt: null,
            dunningAttempts: 0,
            nextChargeAt: null,
          },
        });
      }
      await this.audit.createWithin(tx, {
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.charge_succeeded',
        entity: 'BillingInvoice',
        entityId: invoice.id,
        metadata: {
          externalPaymentId,
          amountCents: currentInvoice.amountCents,
        },
      });
    });
  }

  private async recordChargeFailure(
    invoice: DueInvoice,
    attempt: number,
    failureCode: string,
    now: Date,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, invoice.tenantId);
      const currentInvoice = await tx.billingInvoice.findFirst({
        where: { id: invoice.id, tenantId: invoice.tenantId },
        select: { id: true, chargeAttempts: true },
      });
      // Idempotencia da tentativa: o segundo gravador da mesma tentativa
      // (dois ticks concorrentes) encontra chargeAttempts >= attempt na
      // FATURA e vira no-op. O contador so cresce — mesmo que o dunning da
      // assinatura seja resetado (reativacao manual, sucesso de outra
      // fatura), a proxima chave de cobranca nasce virgem no provider.
      if (!currentInvoice || currentInvoice.chargeAttempts >= attempt) return;
      await tx.billingInvoice.update({
        where: {
          tenantId_id: { tenantId: invoice.tenantId, id: currentInvoice.id },
        },
        data: { chargeAttempts: attempt },
      });
      const subscription = await tx.tenantSubscription.findFirst({
        where: { id: invoice.subscriptionId, tenantId: invoice.tenantId },
      });
      if (
        !subscription ||
        (subscription.status !== SubscriptionStatus.ACTIVE &&
          subscription.status !== SubscriptionStatus.PAST_DUE)
      ) {
        return;
      }
      // O degrau de dunning e estado da ASSINATURA e progride por si
      // (dunningAttempts + 1) — desacoplado da numeracao de tentativas da
      // fatura, que nunca volta atras.
      const dunningStep = subscription.dunningAttempts + 1;
      const graceEndsAt =
        subscription.graceEndsAt ?? addDays(now, DUNNING_GRACE_DAYS);
      const graceStartsAt = addDays(graceEndsAt, -DUNNING_GRACE_DAYS);
      assertSubscriptionTransition(
        subscription.status,
        SubscriptionStatus.PAST_DUE,
      );
      const updated = await tx.tenantSubscription.update({
        where: {
          tenantId_id: { tenantId: invoice.tenantId, id: subscription.id },
        },
        data: {
          status: SubscriptionStatus.PAST_DUE,
          graceEndsAt,
          dunningAttempts: dunningStep,
          nextChargeAt: nextDunningRetryAt(graceStartsAt, dunningStep),
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.dunning_step',
        entity: 'TenantSubscription',
        entityId: subscription.id,
        before: auditJson({
          status: subscription.status,
          dunningAttempts: subscription.dunningAttempts,
        }),
        after: auditJson({
          status: updated.status,
          dunningAttempts: updated.dunningAttempts,
          nextChargeAt: updated.nextChargeAt,
          graceEndsAt: updated.graceEndsAt,
        }),
        metadata: {
          failureCode,
          invoiceId: invoice.id,
          attempt,
          dunningStep,
        },
      });
    });
  }

  private findCurrentSubscription(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ) {
    return tx.tenantSubscription.findFirst({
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
      orderBy: { createdAt: 'desc' },
    });
  }
}

function emptyReport(now: Date): LifecycleTickReport {
  return {
    enabled: true,
    now,
    cancelled: 0,
    cyclesOpened: 0,
    chargesSucceeded: 0,
    chargesFailed: 0,
    suspended: 0,
  };
}

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60_000);
}

function auditJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === null || value === undefined
    ? undefined
    : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
}

function asJsonObject(metadata: Prisma.JsonValue | null): Prisma.JsonObject {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return {};
  }
  return metadata;
}

/** Chave de cobranca em voo gravada na fatura, se houver. */
function readPendingChargeKey(
  metadata: Prisma.JsonValue | null,
): string | null {
  const pending = asJsonObject(metadata)[PENDING_CHARGE_KEY];
  return typeof pending === 'string' ? pending : null;
}
