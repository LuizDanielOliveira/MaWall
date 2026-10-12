import { ApiError } from '../../lib/api-error';
import { periodRangeFrom } from '../../lib/business-day';
import { operatorErrorMessage, serverErrorCode } from '../../lib/operator-error';
import type {
  Bill,
  BillStatus,
  PaymentMethod,
  TableSession,
} from '../../lib/api';
import type {
  BillingPeriod,
  BillTimelineEntry,
  BillWorkflowState,
} from './billing.types';
import {
  formatCurrency as formatMoney,
  formatDateTime,
  formatTime,
  getActiveFormatting,
  moneyInputErrorKey,
  parseMoneyInput,
} from '../../ui/formatters';

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

// Rotulos agora saem do i18n: funcoes que recebem `t` para que a troca de
// idioma re-renderize os call sites via useTranslation.
const billStatusKey: Record<BillStatus, string> = {
  OPEN: 'billing.status.open',
  PAYMENT_REQUESTED: 'billing.status.paymentRequested',
  PARTIALLY_PAID: 'billing.status.partiallyPaid',
  PAID: 'billing.status.paid',
  CLOSED: 'billing.status.closed',
  CANCELLED: 'billing.status.cancelled',
};

export function billStatusLabel(t: Translator, status: BillStatus) {
  return t(billStatusKey[status]);
}

const paymentMethodKey: Record<PaymentMethod, string> = {
  CASH: 'billing.paymentMethod.cash',
  CREDIT_MACHINE: 'billing.paymentMethod.creditMachine',
  DEBIT_MACHINE: 'billing.paymentMethod.debitMachine',
  PIX_EXTERNAL: 'billing.paymentMethod.pixExternal',
  PIX_ONLINE: 'billing.paymentMethod.pixOnline',
  CARD_ONLINE: 'billing.paymentMethod.cardOnline',
  CARD_TERMINAL_CREDIT: 'billing.paymentMethod.cardTerminalCredit',
  CARD_TERMINAL_DEBIT: 'billing.paymentMethod.cardTerminalDebit',
  CHANNEL_PREPAID: 'billing.paymentMethod.channelPrepaid',
  VOUCHER: 'billing.paymentMethod.voucher',
  COURTESY: 'billing.paymentMethod.courtesy',
  PENDING: 'billing.paymentMethod.pending',
};

export function paymentMethodLabel(t: Translator, method: PaymentMethod) {
  return t(paymentMethodKey[method]);
}

export {
  formatMoney,
  moneyInputErrorKey,
  parseMoneyInput,
};

export function getRemainingCents(bill: Bill) {
  return Math.max(0, bill.totalCents - bill.paidCents);
}

export function getBillTableLabel(t: Translator, bill: Bill) {
  const table = bill.session?.table;
  if (table)
    return table.name || t('billing.labels.table', { code: table.code });
  const code = bill.order?.code || `#${shortBillId(bill.orderId ?? bill.id)}`;
  if (bill.channel === 'DELIVERY')
    return t('billing.labels.delivery', { code });
  if (bill.channel === 'TAKEAWAY')
    return t('billing.labels.takeaway', { code });
  if (bill.channel === 'COUNTER') return t('billing.labels.counter', { code });
  return t('billing.labels.sale', { code });
}

export function getBillItemsCount(bill: Bill) {
  return (bill.items ?? []).reduce((total, item) => total + item.quantity, 0);
}

export function shortBillId(value: string) {
  return value.slice(-6).toUpperCase();
}

export function shortSessionId(value: string) {
  return value.slice(-6).toUpperCase();
}

/**
 * A HORA DA CONTA ESCREVE-SE "19h42" em portugues ("aberta 19h42", "20h05",
 * "estornado 20h20" no desenho aprovado); o Intl da "19:42". So o separador
 * muda, e so quando a filial formata em portugues — em en-US o Intl segue
 * como esta ("07:42 PM"), onde um "h" nao faria sentido.
 */
export function formatBillTime(value?: string | null) {
  if (!value) return '-';
  const time = formatTime(value);
  return formatsInPortuguese() ? time.replace(':', 'h') : time;
}

function formatsInPortuguese() {
  try {
    return getActiveFormatting().locale.toLowerCase().startsWith('pt');
  } catch {
    return false;
  }
}

export function formatBillDateTime(value?: string | null) {
  if (!value) return '-';
  return formatDateTime(value);
}

/**
 * "Hoje" e o dia da FILIAL, nao o do aparelho: ate 03/09/2026 esta funcao e
 * a gemea em `orders.utils.ts` cortavam o dia com `setHours(0,0,0,0)` no fuso
 * do tablet, e dois operadores no mesmo turno podiam ler "hoje" diferente.
 * O que continua aberto e ancorar o dia comercial no turno — decisao de
 * produto, registrada no consolidado da varredura.
 */
export function getBillingPeriodRange(period: BillingPeriod) {
  return periodRangeFrom(period, { timeZone: getActiveFormatting().timeZone });
}

export function getBillWorkflowState(
  t: Translator,
  bill: Bill,
  session?: TableSession | null,
): BillWorkflowState {
  const sessionOpen = session?.status === 'OPEN';
  const direct = bill.channel !== 'DINE_IN';
  const hasDraftOrder = session?.orders?.some(
    (order) => order.status === 'DRAFT',
  );
  const hasPendingProduction = session?.orders?.some((order) =>
    (order.kitchenTickets ?? []).some((ticket) =>
      ['OPEN', 'IN_PREPARATION', 'READY'].includes(ticket.status),
    ),
  );

  if (bill.status === 'OPEN') {
    const blockedReasons = [
      ...(!sessionOpen ? [t('billing.workflow.blockedSessionNotOpen')] : []),
      ...(hasDraftOrder ? [t('billing.workflow.blockedDraftOrder')] : []),
      ...(hasPendingProduction
        ? [t('billing.workflow.blockedProductionBeforeRequest')]
        : []),
    ];

    return {
      state: bill.status,
      title: t('billing.workflow.requestTitle'),
      description: t('billing.workflow.requestDescription'),
      primaryAction: 'request-payment',
      blockedReasons,
    };
  }

  if (
    bill.status === 'PAYMENT_REQUESTED' ||
    bill.status === 'PARTIALLY_PAID'
  ) {
    /*
     * NADA FALTA ENTRAR: o proximo passo e FECHAR, nao receber. Quitada (ou
     * paga a mais) com o estado ainda atrasado, a conta mostrava um "Receber
     * R$ 0,00" enorme e desabilitado, um beco sem saida. O fechamento do
     * servidor (bills.service `close`) recalcula a conta na mesma transacao e
     * a promove a PAGA quando o pago cobre o total, entao fechar daqui e o
     * caminho certo.
     */
    if (getRemainingCents(bill) <= 0) {
      return {
        state: bill.status,
        title: t('billing.workflow.closeBillTitle'),
        description: t('billing.workflow.closeBillDescription'),
        primaryAction: 'close-bill',
        blockedReasons: [],
      };
    }
    return {
      state: bill.status,
      title:
        bill.status === 'PARTIALLY_PAID'
          ? t('billing.workflow.registerRemainingTitle')
          : t('billing.workflow.registerTitle'),
      description: t('billing.workflow.remainingOpen', {
        amount: formatMoney(getRemainingCents(bill)),
      }),
      primaryAction: 'register-payment',
      blockedReasons: [],
    };
  }

  if (bill.status === 'PAID') {
    return {
      state: bill.status,
      title: t('billing.workflow.closeBillTitle'),
      description: t('billing.workflow.closeBillDescription'),
      primaryAction: 'close-bill',
      blockedReasons:
        getRemainingCents(bill) === 0
          ? []
          : [t('billing.workflow.openAmount')],
    };
  }

  if (bill.status === 'CLOSED') {
    if (direct) {
      return {
        state: bill.status,
        title: t('billing.workflow.saleDoneTitle'),
        description: t('billing.workflow.saleDoneDescription'),
        primaryAction: null,
        blockedReasons: [],
      };
    }
    const blockedReasons = hasPendingProduction
      ? [t('billing.workflow.blockedProductionBeforeClose')]
      : [];

    return {
      state: bill.status,
      title: sessionOpen
        ? t('billing.workflow.closeSessionTitle')
        : t('billing.workflow.sessionClosedTitle'),
      description: sessionOpen
        ? t('billing.workflow.closeSessionDescription')
        : t('billing.workflow.sessionClosedDescription'),
      primaryAction: sessionOpen ? 'close-session' : null,
      blockedReasons,
    };
  }

  return {
    state: bill.status,
    title: t('billing.workflow.cancelledTitle'),
    description: t('billing.workflow.cancelledDescription'),
    primaryAction: null,
    blockedReasons: [],
  };
}

export function getBillTimeline(t: Translator, bill: Bill): BillTimelineEntry[] {
  const entries: BillTimelineEntry[] = [
    {
      id: 'created',
      at: bill.createdAt,
      label: t('billing.timeline.created'),
      tone: 'neutral',
    },
  ];

  const closedLabel = t('billing.timeline.closed');

  for (const event of bill.session?.events ?? []) {
    if (!event.type.startsWith('bill.') && event.type !== 'session.closed') {
      continue;
    }

    const labels: Record<string, string> = {
      'bill.payment_requested': t('billing.timeline.paymentRequested'),
      'bill.payment_registered': t('billing.timeline.paymentRegistered'),
      'bill.discount_applied': t('billing.timeline.discountApplied'),
      'bill.closed': closedLabel,
      'session.closed': t('billing.timeline.sessionClosed'),
    };

    entries.push({
      id: event.id,
      at: event.createdAt,
      label: labels[event.type] ?? event.type,
      detail: event.message || undefined,
      tone:
        event.type === 'bill.closed' || event.type === 'session.closed'
          ? 'success'
          : event.type === 'bill.payment_requested'
            ? 'warning'
            : 'info',
    });
  }

  if (
    bill.closedAt &&
    !entries.some((entry) => entry.label === closedLabel)
  ) {
    entries.push({
      id: 'closed',
      at: bill.closedAt,
      label: closedLabel,
      tone: 'success',
    });
  }

  return entries.sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
  );
}

/**
 * Por CODIGO, nao por substring. O servidor recusa com `code` estruturado
 * (bills.service `recusa()`); a frase dele muda sem derrubar esta traducao.
 * O que nao tem codigo passa pelo tradutor unico: frase de operador do
 * servidor, copy por status, e nunca "Erro HTTP ... em /path".
 */
const BILL_ERROR_COPY: Record<string, string> = {
  BILL_PENDING_PRODUCTION: 'billing.errors.production',
  BILL_OVER_REMAINING: 'billing.errors.overRemaining',
  BILL_ALREADY_CLOSED: 'billing.errors.alreadyClosed',
};

export function getBillErrorMessage(t: Translator, error: unknown) {
  const code = serverErrorCode(error);
  if (code && BILL_ERROR_COPY[code]) return t(BILL_ERROR_COPY[code]);
  if (error instanceof ApiError && error.status === 403) {
    return t('billing.errors.permission');
  }
  return operatorErrorMessage(error, t, t('billing.errors.update'));
}
