import {
  BillingInvoiceStatus,
  type Prisma,
  SubscriptionStatus,
} from '@prisma/client';
import {
  assertSubscriptionTransition,
  BILLING_CYCLE_DAYS,
} from './commercial.types';
import {
  isSubscriptionEffective,
  type SubscriptionAccessInput,
} from './subscription-access';

/**
 * BILL-SAAS-002 — a assinatura e um PORTAO, nunca uma demolicao.
 *
 * Vencer o trial ou suspender por inadimplencia FECHA o acesso e preserva
 * conta, dados, faturas e historico; pagar (ou reativar pelo painel) REABRE
 * o portao na hora. Este modulo e a lei unica dessa reabertura, para que os
 * caminhos que liquidam dinheiro (webhook de pagamento, reconciliacao manual
 * e reativacao do super-admin) nunca divirjam:
 *
 * 1. Pagamento NUNCA encurta a janela vigente — o fim do periodo e o MAXIMO
 *    entre o que a assinatura ja tinha e o que a fatura cobre. Pagar
 *    adiantado, portanto, jamais tranca a conta.
 * 2. Pagamento NUNCA deixa a conta paga e trancada — se a janela resultante
 *    ja venceu (cobranca em arrears, conta suspensa ha dias), o acesso passa
 *    a valer A PARTIR DO PAGAMENTO, pelo tamanho da janela que foi paga.
 * 3. Reativar nao perdoa divida — enquanto restar fatura aberta e vencida da
 *    MESMA assinatura, a liquidacao devolve bloqueio explicito em vez de
 *    acesso, e o desfecho e nomeado (nunca um contador cego de sucesso).
 * 4. CANCELLED continua terminal por lei declarada (SUBSCRIPTION_TRANSITIONS
 *    em commercial.types), e nao por coincidencia de filtro de updateMany.
 */

const DAY_MS = 24 * 60 * 60_000;

/**
 * O portao de acesso e lido de `subscription-access` (fonte unica, tambem
 * usada por EntitlementsService e pela reativacao do super-admin). Ler a
 * MESMA regra e o que permite esta liquidacao AFIRMAR que devolveu acesso,
 * em vez de gravar ACTIVE e torcer para que o gate concorde.
 */
export type SubscriptionAccessWindow = SubscriptionAccessInput;

export interface InvoicePeriod {
  periodStart: Date | null;
  periodEnd: Date | null;
}

export interface SettledPeriod {
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  /** a fatura empurrou o fim do ciclo para frente */
  advanced: boolean;
  /** a janela ja tinha vencido e passou a valer a partir do pagamento */
  shifted: boolean;
}

/**
 * Janela vigente depois de uma fatura ser quitada. Nunca encurta, nunca
 * antecipa o inicio para o futuro e nunca devolve uma janela ja vencida.
 */
export function settledPeriod(
  subscription: { currentPeriodStart: Date; currentPeriodEnd: Date },
  invoice: InvoicePeriod,
  now: Date,
): SettledPeriod {
  let currentPeriodStart = subscription.currentPeriodStart;
  let currentPeriodEnd = subscription.currentPeriodEnd;
  let advanced = false;
  if (
    invoice.periodStart &&
    invoice.periodEnd &&
    invoice.periodEnd > currentPeriodEnd
  ) {
    // A janela da fatura so AVANCA o ciclo. Substituir o par inteiro (o que o
    // codigo fazia) jogava a assinatura para uma janela ja encerrada sempre
    // que a cobranca era em arrears ou pro-rata.
    currentPeriodEnd = invoice.periodEnd;
    advanced = true;
    if (
      invoice.periodStart > currentPeriodStart &&
      invoice.periodStart <= now
    ) {
      // Inicio da fatura so vale quando ele JA COMECOU: adotar um inicio
      // futuro (fatura do proximo ciclo paga adiantado) derrubaria o acesso
      // de hoje, que e exatamente o que pagar deveria proteger.
      currentPeriodStart = invoice.periodStart;
    }
  }
  if (currentPeriodEnd > now) {
    return { currentPeriodStart, currentPeriodEnd, advanced, shifted: false };
  }
  // Pago e vencido: o acesso vale a partir do pagamento, pelo tamanho da
  // janela efetivamente paga. Conta paga jamais fica trancada.
  const spanMs =
    positiveSpan(invoice.periodStart, invoice.periodEnd) ??
    positiveSpan(
      subscription.currentPeriodStart,
      subscription.currentPeriodEnd,
    ) ??
    BILLING_CYCLE_DAYS * DAY_MS;
  return {
    currentPeriodStart: now,
    currentPeriodEnd: new Date(now.getTime() + spanMs),
    advanced,
    shifted: true,
  };
}

export type SettlementBlockReason =
  | 'SUBSCRIPTION_MISSING'
  | 'TERMINAL_STATUS'
  | 'OPEN_OVERDUE_INVOICE'
  | 'SUBSCRIPTION_NOT_STARTED';

export interface SubscriptionSettlement {
  subscriptionId: string;
  statusBefore: SubscriptionStatus | null;
  statusAfter: SubscriptionStatus | null;
  /** a conta estava SEM acesso e voltou a ter por causa deste pagamento */
  reactivated: boolean;
  /** desfecho medido na assinatura gravada: ela concede acesso agora */
  accessRestored: boolean;
  blockedBy: SettlementBlockReason | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  periodAdvanced: boolean;
  periodShifted: boolean;
}

/**
 * Aplica o efeito de uma fatura QUITADA sobre a assinatura. Chamar depois de
 * marcar a fatura como PAID: a divida remanescente e medida no banco, entao a
 * fatura recem-quitada precisa ja estar fora da contagem.
 */
export async function settleSubscriptionAfterPayment(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    subscriptionId: string;
    invoicePeriod: InvoicePeriod;
    now: Date;
  },
): Promise<SubscriptionSettlement> {
  const subscription = await tx.tenantSubscription.findFirst({
    where: { id: input.subscriptionId, tenantId: input.tenantId },
  });
  if (!subscription) {
    return blocked(input.subscriptionId, null, 'SUBSCRIPTION_MISSING');
  }
  const statusBefore = subscription.status;
  if (statusBefore === SubscriptionStatus.CANCELLED) {
    // Terminal por lei: reativar e emitir assinatura nova, preservando o
    // historico da antiga. A fatura fica paga e o desfecho, declarado.
    return blocked(subscription.id, statusBefore, 'TERMINAL_STATUS');
  }
  const outstanding = await tx.billingInvoice.count({
    where: {
      tenantId: input.tenantId,
      subscriptionId: input.subscriptionId,
      status: BillingInvoiceStatus.OPEN,
      amountCents: { gt: 0 },
      dueAt: { lte: input.now },
    },
  });
  if (outstanding > 0) {
    // Quitar UMA fatura nao perdoa a outra: sem isto, a primeira baixa de um
    // tenant com varias faturas vencidas reativaria a conta inteira.
    return blocked(subscription.id, statusBefore, 'OPEN_OVERDUE_INVOICE');
  }

  const hadAccess = isSubscriptionEffective(subscription, input.now);
  const period = settledPeriod(subscription, input.invoicePeriod, input.now);
  assertSubscriptionTransition(statusBefore, SubscriptionStatus.ACTIVE);
  const updated = await tx.tenantSubscription.update({
    where: {
      tenantId_id: { tenantId: input.tenantId, id: subscription.id },
    },
    data: {
      status: SubscriptionStatus.ACTIVE,
      graceEndsAt: null,
      // Reativar sem zerar o degrau de dunning devolvia acesso e tirava a
      // assinatura da coleta (collectDueCharges exige dunningAttempts=0):
      // o tenant voltava a operar e nunca mais era cobrado.
      dunningAttempts: 0,
      nextChargeAt: null,
      trialEndsAt: null,
      currentPeriodStart: period.currentPeriodStart,
      currentPeriodEnd: period.currentPeriodEnd,
    },
  });
  const accessRestored = isSubscriptionEffective(updated, input.now);
  return {
    subscriptionId: subscription.id,
    statusBefore,
    statusAfter: updated.status,
    reactivated: accessRestored && !hadAccess,
    accessRestored,
    blockedBy: accessRestored ? null : 'SUBSCRIPTION_NOT_STARTED',
    periodStart: updated.currentPeriodStart,
    periodEnd: updated.currentPeriodEnd,
    periodAdvanced: period.advanced,
    periodShifted: period.shifted,
  };
}

/** Metadata JSON-safe para o audit: desfecho declarado, nunca inferido. */
export function settlementAuditMetadata(settlement: SubscriptionSettlement) {
  return {
    subscriptionId: settlement.subscriptionId,
    statusBefore: settlement.statusBefore,
    statusAfter: settlement.statusAfter,
    reactivated: settlement.reactivated,
    accessRestored: settlement.accessRestored,
    blockedBy: settlement.blockedBy,
    periodStart: settlement.periodStart?.toISOString() ?? null,
    periodEnd: settlement.periodEnd?.toISOString() ?? null,
    periodAdvanced: settlement.periodAdvanced,
    periodShifted: settlement.periodShifted,
  };
}

function blocked(
  subscriptionId: string,
  statusBefore: SubscriptionStatus | null,
  reason: SettlementBlockReason,
): SubscriptionSettlement {
  return {
    subscriptionId,
    statusBefore,
    statusAfter: statusBefore,
    reactivated: false,
    accessRestored: false,
    blockedBy: reason,
    periodStart: null,
    periodEnd: null,
    periodAdvanced: false,
    periodShifted: false,
  };
}

function positiveSpan(start: Date | null, end: Date | null): number | null {
  if (!start || !end) return null;
  const span = end.getTime() - start.getTime();
  return span > 0 ? span : null;
}
