import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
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
  type BillingProviderAdapter,
  ManualSandboxBillingProvider,
  type NormalizedBillingEvent,
} from './billing-provider';
import { commercialOperationFingerprint } from './commercial-idempotency';
import { assertSubscriptionTransition } from './commercial.types';
import {
  type InvoicePeriod,
  settleSubscriptionAfterPayment,
  settlementAuditMetadata,
  type SubscriptionSettlement,
} from './subscription-settlement';

const PROVIDERS: BillingProviderAdapter[] = [
  new ManualSandboxBillingProvider(),
];

/** Carencia aberta quando uma fatura vence sem quitacao (dias). */
const RECONCILE_GRACE_DAYS = 7;

/**
 * Estados em que a reconciliacao do provedor ainda aplica inadimplencia.
 *
 * `SUSPENDED` e `CANCELLED` ficam de fora: la a regua ja terminou de agir, e
 * reaplicar nao teria efeito nenhum alem de ruido de auditoria.
 */
const DUNNABLE_STATUSES: readonly SubscriptionStatus[] = [
  SubscriptionStatus.TRIAL,
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.LIMITED,
  SubscriptionStatus.SUSPENSION_SCHEDULED,
];

/**
 * Degraus JA avancados: quem esta neles nao volta para `PAST_DUE` so porque a
 * reconciliacao passou por ali. A regua so avanca.
 */
const DUNNING_ADVANCED_STATUSES: readonly SubscriptionStatus[] = [
  SubscriptionStatus.LIMITED,
  SubscriptionStatus.SUSPENSION_SCHEDULED,
];

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async ingest(
    providerCode: string,
    eventId: string,
    body: unknown,
    actorId: string,
    now = new Date(),
  ) {
    const provider = providerFor(providerCode);
    const event = provider.normalize(body);
    const normalizedEventId = requiredIdentifier(eventId, 'eventId');
    const bodyHash = commercialOperationFingerprint(body);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`billing:${provider.provider}:${normalizedEventId}`}, 0)) IS NULL AS "locked"`,
        );
        const existing = await tx.billingEventReceipt.findUnique({
          where: {
            provider_eventId: {
              provider: provider.provider,
              eventId: normalizedEventId,
            },
          },
        });
        if (existing && existing.bodyHash !== bodyHash) {
          throw new ConflictException({
            code: 'BILLING_EVENT_ID_REUSED',
            message: 'O eventId de billing foi reutilizado com outro payload.',
          });
        }
        if (existing?.status === BillingEventStatus.PROCESSED) {
          return { duplicate: true, receiptId: existing.id };
        }
        const receipt = existing
          ? await tx.billingEventReceipt.update({
              where: { id: existing.id },
              data: {
                tenantId: event.tenantId,
                eventType: event.type,
                status: BillingEventStatus.RECEIVED,
                attempts: { increment: 1 },
                processedAt: null,
                errorCode: null,
              },
            })
          : await tx.billingEventReceipt.create({
              data: {
                tenantId: event.tenantId,
                provider: provider.provider,
                eventId: normalizedEventId,
                eventType: event.type,
                bodyHash,
              },
            });
        const result = await this.applyEvent(tx, provider.provider, event, now);
        await tx.billingEventReceipt.update({
          where: { id: receipt.id },
          data: {
            status: BillingEventStatus.PROCESSED,
            processedAt: new Date(),
            errorCode: null,
          },
        });
        await this.audit.createWithin(tx, {
          tenantId: event.tenantId,
          userId: actorId,
          action: 'commercial.billing.event_processed',
          entity: 'BillingEventReceipt',
          entityId: receipt.id,
          metadata: {
            provider: provider.provider,
            eventId: normalizedEventId,
            eventType: event.type,
            // Desfecho na assinatura declarado no proprio audit: um pagamento
            // que NAO reabriu o acesso (divida restante, assinatura
            // cancelada) precisa ser legivel, nunca silencioso.
            ...(result.settlement
              ? { settlement: settlementAuditMetadata(result.settlement) }
              : {}),
          },
        });
        return { duplicate: false, receiptId: receipt.id, ...result };
      });
    } catch (error) {
      await this.recordFailure(
        provider.provider,
        normalizedEventId,
        event,
        bodyHash,
        error,
      ).catch(() => undefined);
      throw error;
    }
  }

  ledger(tenantId: string) {
    return this.prisma.billingInvoice.findMany({
      where: { tenantId },
      include: { payments: { orderBy: { occurredAt: 'desc' } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /**
   * Reconciliacao manual do super-admin — DESFECHO DECLARADO, nunca inferido.
   *
   * `paid` conta faturas que mudaram para PAID; `reactivated` conta contas que
   * voltaram a ter acesso; `paidButNotReactivated` conta o caso que antes era
   * invisivel: o dinheiro entrou e a conta continuou trancada. Antes disto uma
   * assinatura SUSPENDED que quitava a fatura era contada como sucesso
   * (`paid += 1`) enquanto o restaurante seguia sem acesso, porque a
   * atualizacao da assinatura filtrava SUSPENDED fora e casava zero linhas.
   */
  async reconcile(tenantId: string, actorId: string, now = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`billing-reconcile:${tenantId}`}, 0)) IS NULL AS "locked"`,
      );
      const invoices = await tx.billingInvoice.findMany({
        where: {
          tenantId,
          status: {
            in: [BillingInvoiceStatus.OPEN, BillingInvoiceStatus.PAID],
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      let paid = 0;
      let overdue = 0;
      // O efeito na ASSINATURA e decidido DEPOIS do laco. Aplicar dentro dele
      // fazia o estado final depender da ordem das faturas no banco
      // (suspende-depois-reativa x reativa-depois-suspende) para o mesmo
      // tenant com uma fatura quitada e outra vencida.
      const settledPeriods = new Map<string, InvoicePeriod>();
      const overdueSubscriptions = new Set<string>();
      for (const invoice of invoices) {
        await lockBillingInvoiceWithin(
          tx,
          invoice.provider,
          invoice.externalInvoiceId,
        );
        const currentInvoice = await tx.billingInvoice.findFirst({
          where: {
            id: invoice.id,
            tenantId,
            status: {
              in: [BillingInvoiceStatus.OPEN, BillingInvoiceStatus.PAID],
            },
          },
        });
        if (!currentInvoice) continue;
        const aggregate = await tx.billingPayment.aggregate({
          where: {
            tenantId,
            invoiceId: currentInvoice.id,
            status: BillingPaymentStatus.SUCCEEDED,
          },
          _sum: { amountCents: true },
        });
        const collectedCents = aggregate._sum.amountCents ?? 0;
        if (collectedCents > currentInvoice.amountCents) {
          throw new ConflictException({
            code: 'BILLING_INVOICE_OVERPAYMENT',
            message:
              'A reconciliacao detectou pagamentos acima do valor do invoice. O status permanece inalterado para investigacao.',
          });
        }
        if (currentInvoice.status === BillingInvoiceStatus.PAID) {
          if (collectedCents !== currentInvoice.amountCents) {
            throw new ConflictException({
              code: 'BILLING_PAID_INVOICE_LEDGER_MISMATCH',
              message:
                'O total do ledger nao corresponde ao invoice marcado como pago. A reconciliacao foi interrompida para investigacao.',
            });
          }
          continue;
        }
        if (collectedCents === currentInvoice.amountCents) {
          await tx.billingInvoice.update({
            where: { id: currentInvoice.id },
            data: { status: BillingInvoiceStatus.PAID, paidAt: now },
          });
          paid += 1;
          settledPeriods.set(
            currentInvoice.subscriptionId,
            longestInvoicePeriod(
              settledPeriods.get(currentInvoice.subscriptionId),
              currentInvoice,
            ),
          );
        } else if (currentInvoice.dueAt && currentInvoice.dueAt <= now) {
          overdue += 1;
          overdueSubscriptions.add(currentInvoice.subscriptionId);
        }
      }

      let reactivated = 0;
      let paidButNotReactivated = 0;
      for (const [subscriptionId, invoicePeriod] of settledPeriods) {
        // A liquidacao reabre o portao (inclusive de SUSPENDED), recusa
        // reabrir enquanto restar fatura vencida em aberto e devolve o
        // desfecho — os contadores abaixo apenas transcrevem o que ocorreu.
        const settlement = await settleSubscriptionAfterPayment(tx, {
          tenantId,
          subscriptionId,
          invoicePeriod,
          now,
        });
        if (settlement.reactivated) reactivated += 1;
        else if (!settlement.accessRestored) paidButNotReactivated += 1;
      }
      let dunned = 0;
      for (const subscriptionId of overdueSubscriptions) {
        const applied = await this.applyDunningWithin(
          tx,
          tenantId,
          subscriptionId,
          now,
        );
        if (applied) dunned += 1;
      }

      const report = {
        inspected: invoices.length,
        paid,
        overdue,
        reactivated,
        paidButNotReactivated,
        dunned,
      };
      await this.audit.createWithin(tx, {
        tenantId,
        userId: actorId,
        action: 'commercial.billing.reconciled',
        entity: 'Tenant',
        entityId: tenantId,
        metadata: report,
      });
      return report;
    });
  }

  /**
   * Fatura vencida e nao quitada: carencia primeiro, suspensao quando ela
   * expira. Aplicado UMA vez por assinatura (ja com todas as faturas do tenant
   * conhecidas) e passando pela maquina de estados declarada, em vez de usar o
   * filtro do updateMany como substituto informal de transicao valida.
   */
  private async applyDunningWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    subscriptionId: string,
    now: Date,
  ) {
    const subscription = await tx.tenantSubscription.findFirst({
      where: { id: subscriptionId, tenantId },
    });
    if (!subscription) return false;
    /*
     * A RECONCILIACAO ALCANCA OS DEGRAUS NOVOS.
     *
     * Este e o caminho do PROVEDOR: quando um webhook se perde e a reconciliacao
     * descobre uma fatura vencida, e aqui que a inadimplencia e aplicada. Sem os
     * degraus da regua nesta lista, uma conta em `LIMITED` viraria no-op — o
     * unico caminho de recuperacao de webhook perdido deixaria de existir
     * exatamente para as contas que mais dependem dele.
     */
    if (!DUNNABLE_STATUSES.includes(subscription.status)) {
      return false;
    }
    const graceEndsAt =
      subscription.graceEndsAt ??
      new Date(now.getTime() + RECONCILE_GRACE_DAYS * 24 * 60 * 60_000);
    /*
     * O ALVO NUNCA REGRIDE.
     *
     * `PAST_DUE` era o alvo unico enquanto a carencia durava, o que estava certo
     * quando so existia um degrau. Com a regua, uma conta ja em `LIMITED` seria
     * empurrada de volta para `PAST_DUE` — regressao que a tabela de transicoes
     * recusa (e com razao: seria devolver ao cliente a expansao que ele acabou
     * de perder). Dentro da carencia, o alvo passa a ser o MAIOR entre o estado
     * atual e `PAST_DUE`; ou seja, quem ja avancou fica onde esta.
     */
    const target =
      graceEndsAt <= now
        ? SubscriptionStatus.SUSPENDED
        : DUNNING_ADVANCED_STATUSES.includes(subscription.status)
          ? subscription.status
          : SubscriptionStatus.PAST_DUE;
    assertSubscriptionTransition(subscription.status, target);
    await tx.tenantSubscription.update({
      where: { tenantId_id: { tenantId, id: subscription.id } },
      data: { status: target, graceEndsAt },
    });
    return true;
  }

  private async applyEvent(
    tx: Prisma.TransactionClient,
    provider: string,
    event: NormalizedBillingEvent,
    now: Date,
  ): Promise<{
    invoiceId: string;
    paymentId?: string;
    settlement?: SubscriptionSettlement;
  }> {
    await lockBillingInvoiceWithin(tx, provider, event.invoiceId);
    const subscription = await tx.tenantSubscription.findFirst({
      where: { id: event.subscriptionId, tenantId: event.tenantId },
    });
    if (!subscription) {
      throw new BadRequestException('Assinatura do evento nao encontrada.');
    }

    if (event.type === 'invoice.opened') {
      const existing = await tx.billingInvoice.findUnique({
        where: {
          provider_externalInvoiceId: {
            provider,
            externalInvoiceId: event.invoiceId,
          },
        },
      });
      if (
        existing &&
        (existing.tenantId !== event.tenantId ||
          existing.subscriptionId !== event.subscriptionId ||
          existing.amountCents !== event.amountCents ||
          existing.currency !== event.currency)
      ) {
        throw new ConflictException({
          code: 'BILLING_INVOICE_ID_REUSED',
          message:
            'Invoice externo reutilizado com outro escopo, valor ou moeda.',
        });
      }
      const invoice = existing
        ? await updateInvoiceFromOpenedEvent(tx, existing, event)
        : await tx.billingInvoice.create({
            data: {
              tenantId: event.tenantId,
              subscriptionId: event.subscriptionId,
              provider,
              externalInvoiceId: event.invoiceId,
              status: BillingInvoiceStatus.OPEN,
              amountCents: event.amountCents,
              currency: event.currency,
              dueAt: event.dueAt,
              periodStart: event.periodStart,
              periodEnd: event.periodEnd,
            },
          });
      return { invoiceId: invoice.id };
    }

    const invoice = await tx.billingInvoice.findFirst({
      where: {
        tenantId: event.tenantId,
        subscriptionId: event.subscriptionId,
        provider,
        externalInvoiceId: event.invoiceId,
      },
    });
    if (!invoice)
      throw new BadRequestException('Invoice de billing nao encontrada.');
    if (event.type === 'invoice.voided') {
      const nextStatus = nextInvoiceStatus(invoice.status, 'void');
      if (nextStatus !== invoice.status) {
        await tx.billingInvoice.update({
          where: { id: invoice.id },
          data: { status: nextStatus, paidAt: null },
        });
      }
      return { invoiceId: invoice.id };
    }

    const paymentId = event.paymentId!;
    const paymentStatus =
      event.type === 'payment.succeeded'
        ? BillingPaymentStatus.SUCCEEDED
        : BillingPaymentStatus.FAILED;
    if (event.currency !== invoice.currency) {
      throw new ConflictException({
        code: 'BILLING_CURRENCY_MISMATCH',
        message: 'A moeda do pagamento difere da moeda do invoice.',
      });
    }
    if (
      invoice.status === BillingInvoiceStatus.VOID ||
      invoice.status === BillingInvoiceStatus.UNCOLLECTIBLE
    ) {
      throw new ConflictException({
        code: 'BILLING_INVOICE_TERMINAL',
        message: 'Invoice terminal nao aceita novos pagamentos.',
      });
    }
    const existingPayment = await tx.billingPayment.findUnique({
      where: {
        provider_externalPaymentId: {
          provider,
          externalPaymentId: paymentId,
        },
      },
    });
    if (
      existingPayment &&
      (existingPayment.tenantId !== event.tenantId ||
        existingPayment.invoiceId !== invoice.id ||
        existingPayment.amountCents !== event.amountCents)
    ) {
      throw new ConflictException(
        'Pagamento externo reutilizado com outro escopo.',
      );
    }
    if (
      invoice.status === BillingInvoiceStatus.PAID &&
      paymentStatus === BillingPaymentStatus.SUCCEEDED &&
      existingPayment?.status !== BillingPaymentStatus.SUCCEEDED &&
      existingPayment?.status !== BillingPaymentStatus.REFUNDED
    ) {
      throw new ConflictException({
        code: 'BILLING_INVOICE_ALREADY_PAID',
        message:
          'Invoice pago nao aceita um novo pagamento bem-sucedido sem fluxo explicito de ajuste.',
      });
    }
    const nextPayment = existingPayment
      ? nextPaymentStatus(existingPayment.status, paymentStatus)
      : paymentStatus;
    const paymentStateChanged =
      !existingPayment || nextPayment !== existingPayment.status;
    const payment = existingPayment
      ? nextPayment === existingPayment.status
        ? existingPayment
        : await tx.billingPayment.update({
            where: { id: existingPayment.id },
            data: {
              status: nextPayment,
              occurredAt: event.occurredAt,
              failureCode:
                nextPayment === BillingPaymentStatus.FAILED
                  ? event.failureCode
                  : null,
            },
          })
      : await tx.billingPayment.create({
          data: {
            tenantId: event.tenantId,
            invoiceId: invoice.id,
            provider,
            externalPaymentId: paymentId,
            status: nextPayment,
            amountCents: event.amountCents,
            occurredAt: event.occurredAt,
            failureCode: event.failureCode,
          },
        });
    let settlement: SubscriptionSettlement | undefined;
    if (nextPayment === BillingPaymentStatus.SUCCEEDED && paymentStateChanged) {
      const aggregate = await tx.billingPayment.aggregate({
        where: {
          tenantId: event.tenantId,
          invoiceId: invoice.id,
          status: BillingPaymentStatus.SUCCEEDED,
        },
        _sum: { amountCents: true },
      });
      const collectedCents = aggregate._sum.amountCents ?? 0;
      if (collectedCents > invoice.amountCents) {
        throw new ConflictException({
          code: 'BILLING_INVOICE_OVERPAYMENT',
          message:
            'O pagamento excede o saldo restante do invoice e foi rejeitado.',
        });
      }
      if (collectedCents === invoice.amountCents) {
        await tx.billingInvoice.update({
          where: { id: invoice.id },
          data: {
            status: BillingInvoiceStatus.PAID,
            paidAt: event.occurredAt,
          },
        });
        // Fatura quitada reabre o portao pela lei unica de liquidacao: inclui
        // SUSPENDED (antes o filtro do updateMany casava zero linhas e a conta
        // paga ficava trancada), nunca encurta a janela vigente e nunca deixa
        // um periodo ja vencido no lugar. `now` (relogio do processamento) e
        // nao `occurredAt`: webhook atrasado precisa devolver acesso HOJE.
        settlement = await settleSubscriptionAfterPayment(tx, {
          tenantId: event.tenantId,
          subscriptionId: subscription.id,
          invoicePeriod: {
            periodStart: invoice.periodStart,
            periodEnd: invoice.periodEnd,
          },
          now,
        });
      }
    }
    return {
      invoiceId: invoice.id,
      paymentId: payment.id,
      ...(settlement ? { settlement } : {}),
    };
  }

  private async recordFailure(
    provider: string,
    eventId: string,
    event: NormalizedBillingEvent,
    bodyHash: string,
    error: unknown,
  ) {
    const code = billingErrorCode(error);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`billing:${provider}:${eventId}`}, 0)) IS NULL AS "locked"`,
      );
      const existing = await tx.billingEventReceipt.findUnique({
        where: { provider_eventId: { provider, eventId } },
      });
      if (existing?.status === BillingEventStatus.PROCESSED) return;
      if (existing && existing.bodyHash !== bodyHash) return;
      if (existing) {
        await tx.billingEventReceipt.update({
          where: { id: existing.id },
          data: {
            status: BillingEventStatus.FAILED,
            attempts: { increment: 1 },
            processedAt: null,
            errorCode: code,
          },
        });
      } else {
        await tx.billingEventReceipt.create({
          data: {
            tenantId: event.tenantId,
            provider,
            eventId,
            eventType: event.type,
            bodyHash,
            status: BillingEventStatus.FAILED,
            errorCode: code,
          },
        });
      }
    });
  }
}

/**
 * Entre varias faturas quitadas da MESMA assinatura no mesmo reconcile, quem
 * decide o ciclo e a que cobre mais longe — nunca a ultima linha lida.
 */
function longestInvoicePeriod(
  previous: InvoicePeriod | undefined,
  invoice: { periodStart: Date | null; periodEnd: Date | null },
): InvoicePeriod {
  const candidate: InvoicePeriod = {
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
  };
  if (!previous?.periodEnd) return candidate;
  if (!candidate.periodEnd) return previous;
  return candidate.periodEnd > previous.periodEnd ? candidate : previous;
}

async function lockBillingInvoiceWithin(
  tx: Prisma.TransactionClient,
  provider: string,
  externalInvoiceId: string,
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`billing-invoice:${provider}:${externalInvoiceId}`}, 0)) IS NULL AS "locked"`,
  );
}

async function updateInvoiceFromOpenedEvent(
  tx: Prisma.TransactionClient,
  existing: {
    id: string;
    status: BillingInvoiceStatus;
  },
  event: NormalizedBillingEvent,
) {
  const nextStatus = nextInvoiceStatus(existing.status, 'open');
  if (
    nextStatus === existing.status &&
    existing.status !== BillingInvoiceStatus.OPEN
  ) {
    return tx.billingInvoice.findUniqueOrThrow({ where: { id: existing.id } });
  }
  return tx.billingInvoice.update({
    where: { id: existing.id },
    data: {
      status: nextStatus,
      currency: event.currency,
      dueAt: event.dueAt,
      periodStart: event.periodStart,
      periodEnd: event.periodEnd,
      ...(nextStatus === BillingInvoiceStatus.OPEN ? { paidAt: null } : {}),
    },
  });
}

export function nextInvoiceStatus(
  current: BillingInvoiceStatus,
  event: 'open' | 'void',
) {
  if (event === 'open') {
    return current === BillingInvoiceStatus.DRAFT ||
      current === BillingInvoiceStatus.OPEN
      ? BillingInvoiceStatus.OPEN
      : current;
  }
  if (current === BillingInvoiceStatus.PAID) {
    throw new ConflictException({
      code: 'BILLING_INVOICE_TERMINAL',
      message: 'Invoice paga nao pode ser anulada sem estorno explicito.',
    });
  }
  return current === BillingInvoiceStatus.VOID ||
    current === BillingInvoiceStatus.UNCOLLECTIBLE
    ? current
    : BillingInvoiceStatus.VOID;
}

export function nextPaymentStatus(
  current: BillingPaymentStatus,
  incoming: BillingPaymentStatus,
) {
  if (
    current === BillingPaymentStatus.SUCCEEDED ||
    current === BillingPaymentStatus.REFUNDED
  ) {
    return current;
  }
  if (incoming === BillingPaymentStatus.SUCCEEDED) {
    return BillingPaymentStatus.SUCCEEDED;
  }
  return incoming;
}

function providerFor(code: string) {
  const provider = PROVIDERS.find((entry) => entry.provider === code);
  if (!provider) throw new BadRequestException('Provider de billing invalido.');
  return provider;
}

function requiredIdentifier(value: string, field: string) {
  const normalized = value.trim();
  if (!normalized || normalized.length > 191) {
    throw new BadRequestException(`${field} e invalido.`);
  }
  return normalized;
}

function billingErrorCode(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    return String(error.code).slice(0, 120);
  }
  if (
    error &&
    typeof error === 'object' &&
    'response' in error &&
    error.response &&
    typeof error.response === 'object' &&
    'code' in error.response
  ) {
    return String(error.response.code).slice(0, 120);
  }
  return 'BILLING_EVENT_FAILED';
}
