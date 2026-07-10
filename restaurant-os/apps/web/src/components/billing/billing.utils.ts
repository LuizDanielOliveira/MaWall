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
import * as status from '../../ui/status';
import {
  formatCurrency as formatMoney,
  formatDateTime,
  formatTime,
  parseMoneyToCents,
} from '../../ui/formatters';

// Status e formatadores agora vêm do Design System (ui/). Reexportado para
// manter os call sites existentes funcionando.
export const billStatusLabel = Object.fromEntries(
  Object.entries(status.billStatus).map(([key, info]) => [key, info.label]),
) as Record<BillStatus, string>;

export const paymentMethodLabel: Record<PaymentMethod, string> =
  status.paymentMethodLabel;

export { formatMoney, parseMoneyToCents };

export function getRemainingCents(bill: Bill) {
  return Math.max(0, bill.totalCents - bill.paidCents);
}

export function getBillElapsedMinutes(bill: Bill, now = Date.now()) {
  return Math.max(
    0,
    Math.floor((now - new Date(bill.createdAt).getTime()) / 60_000),
  );
}

export function getBillTableLabel(bill: Bill) {
  const table = bill.session?.table;
  if (table) return table.name || `Mesa ${table.code}`;
  const code = bill.order?.code || `#${shortBillId(bill.orderId ?? bill.id)}`;
  if (bill.channel === 'DELIVERY') return `Entrega ${code}`;
  if (bill.channel === 'TAKEAWAY') return `Retirada ${code}`;
  if (bill.channel === 'COUNTER') return `Balcão ${code}`;
  return `Venda ${code}`;
}

export function getBillItemsCount(bill: Bill) {
  return (bill.items ?? []).reduce((total, item) => total + item.quantity, 0);
}

export function getBillPaymentsCount(bill: Bill) {
  return bill.payments?.length ?? 0;
}

export function shortBillId(value: string) {
  return value.slice(-6).toUpperCase();
}

export function shortSessionId(value: string) {
  return value.slice(-6).toUpperCase();
}

export function formatBillTime(value?: string | null) {
  if (!value) return '-';
  return formatTime(value);
}

export function formatBillDateTime(value?: string | null) {
  if (!value) return '-';
  return formatDateTime(value);
}

export function getPaymentRequestedAt(bill: Bill) {
  return bill.session?.events?.find(
    (event) => event.type === 'bill.payment_requested',
  )?.createdAt;
}

export function getBillingPeriodRange(period: BillingPeriod) {
  const now = new Date();
  const from = new Date(now);

  if (period === 'today') {
    from.setHours(0, 0, 0, 0);
  } else if (period === '24h') {
    from.setTime(now.getTime() - 24 * 60 * 60 * 1000);
  } else {
    from.setTime(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  }

  return { from: from.toISOString() };
}

export function getBillWorkflowState(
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
      ...(!sessionOpen ? ['A sessão da mesa não está aberta.'] : []),
      ...(hasDraftOrder
        ? ['Existe um pedido em rascunho. Envie ou resolva o pedido primeiro.']
        : []),
      ...(hasPendingProduction
        ? ['Finalize a produção antes de pedir a conta.']
        : []),
    ];

    return {
      state: bill.status,
      title: 'Solicitar a conta',
      description: 'Encerra novos pedidos e inicia o recebimento.',
      primaryAction: 'request-payment',
      blockedReasons,
    };
  }

  if (
    bill.status === 'PAYMENT_REQUESTED' ||
    bill.status === 'PARTIALLY_PAID'
  ) {
    return {
      state: bill.status,
      title:
        bill.status === 'PARTIALLY_PAID'
          ? 'Registrar pagamento restante'
          : 'Registrar pagamento',
      description: `${formatMoney(getRemainingCents(bill))} ainda em aberto.`,
      primaryAction: 'register-payment',
      blockedReasons:
        getRemainingCents(bill) > 0 ? [] : ['A conta já está integralmente paga.'],
    };
  }

  if (bill.status === 'PAID') {
    return {
      state: bill.status,
      title: 'Fechar conta',
      description: 'Pagamento completo. A conta está pronta para fechamento.',
      primaryAction: 'close-bill',
      blockedReasons:
        getRemainingCents(bill) === 0
          ? []
          : ['Ainda existe valor em aberto.'],
    };
  }

  if (bill.status === 'CLOSED') {
    if (direct) {
      return {
        state: bill.status,
        title: 'Venda concluída',
        description: 'Pedido, recebimento e conta estão encerrados.',
        primaryAction: null,
        blockedReasons: [],
      };
    }
    const blockedReasons = hasPendingProduction
      ? ['Finalize a produção antes de fechar a sessão.']
      : [];

    return {
      state: bill.status,
      title: sessionOpen ? 'Fechar sessão' : 'Sessão encerrada',
      description: sessionOpen
        ? 'A mesa será marcada como suja e seguirá para limpeza.'
        : 'Conta e sessão concluídas.',
      primaryAction: sessionOpen ? 'close-session' : null,
      blockedReasons,
    };
  }

  return {
    state: bill.status,
    title: 'Conta cancelada',
    description: 'Consulte a timeline e a auditoria para entender o motivo.',
    primaryAction: null,
    blockedReasons: [],
  };
}

export function getBillTimeline(bill: Bill): BillTimelineEntry[] {
  const entries: BillTimelineEntry[] = [
    {
      id: 'created',
      at: bill.createdAt,
      label: 'Conta criada',
      tone: 'neutral',
    },
  ];

  for (const event of bill.session?.events ?? []) {
    if (!event.type.startsWith('bill.') && event.type !== 'session.closed') {
      continue;
    }

    const labels: Record<string, string> = {
      'bill.payment_requested': 'Conta solicitada',
      'bill.payment_registered': 'Pagamento externo registrado',
      'bill.discount_applied': 'Desconto aplicado',
      'bill.closed': 'Conta fechada',
      'session.closed': 'Sessão encerrada',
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
    !entries.some((entry) => entry.label === 'Conta fechada')
  ) {
    entries.push({
      id: 'closed',
      at: bill.closedAt,
      label: 'Conta fechada',
      tone: 'success',
    });
  }

  return entries.sort(
    (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
  );
}

export function getBillErrorMessage(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : 'Não foi possível atualizar a conta.';
  const normalized = message.toLowerCase();

  if (normalized.includes('produção') || normalized.includes('producao')) {
    return 'Finalize a produção antes de continuar.';
  }
  if (normalized.includes('maior que o valor restante')) {
    return 'O valor informado é maior que o restante da conta.';
  }
  if (normalized.includes('ainda não está paga')) {
    return 'Registre o pagamento restante antes de fechar.';
  }
  if (normalized.includes('já fechada')) {
    return 'Esta conta já foi fechada.';
  }
  if (normalized.includes('permiss')) {
    return 'Você não tem permissão para executar esta ação.';
  }

  return message;
}
