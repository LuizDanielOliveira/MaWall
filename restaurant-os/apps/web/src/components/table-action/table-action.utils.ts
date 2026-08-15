import type { KitchenTicket, Order } from '../../lib/api';
import {
  ACTIVE_PRODUCTION_ORDER_STATUSES,
  ACTIVE_PRODUCTION_TICKET_STATUSES,
} from '../../lib/kitchen-production-status';
import type {
  TableWorkflowAction,
  TableWorkflowInput,
  TableWorkflowState,
  TableWorkflowStateName,
} from './table-action.types';

// A lista canonica mora em lib/kitchen-production-status: e a MESMA regra que o
// app do garcom precisa ler. Manter uma copia local aqui foi o que deixou as
// duas telas discordarem sobre READY.
const activeProductionOrderStatuses = new Set(
  ACTIVE_PRODUCTION_ORDER_STATUSES,
);

const activeProductionTicketStatuses = new Set(
  ACTIVE_PRODUCTION_TICKET_STATUSES,
);

function action(
  id: TableWorkflowAction['id'],
  label: string,
  enabled: boolean,
  variant: TableWorkflowAction['variant'] = 'secondary',
  disabledReason?: string,
): TableWorkflowAction {
  return {
    id,
    label,
    icon: actionIcon(id),
    enabled,
    variant,
    disabledReason: enabled ? undefined : disabledReason,
  };
}

function actionIcon(id: TableWorkflowAction['id']): TableWorkflowAction['icon'] {
  switch (id) {
    case 'OPEN_SESSION':
      return 'play';
    case 'CALL_SERVICE':
      return 'users';
    case 'BLOCK_TABLE':
      return 'lock';
    case 'RELEASE_TABLE':
      return 'unlock';
    case 'CLEAN_TABLE':
      return 'clean';
    case 'CREATE_ORDER':
    case 'ADD_ITEM':
      return 'add';
    case 'SEND_ORDER':
      return 'send';
    case 'REQUEST_BILL':
      return 'bill';
    case 'REGISTER_PAYMENT':
      return 'payment';
    case 'CLOSE_BILL':
      return 'check';
    case 'CLOSE_SESSION':
    case 'CANCEL_EMPTY_SESSION':
      return 'close';
  }
}

function state(
  stateName: TableWorkflowStateName,
  label: string,
  title: string,
  description: string,
  primaryAction?: TableWorkflowAction,
  secondaryActions: TableWorkflowAction[] = [],
  blockedReasons: string[] = [],
): TableWorkflowState {
  return {
    state: stateName,
    label,
    title,
    description,
    primaryAction,
    secondaryActions,
    blockedReasons,
  };
}

export function getTableWorkflowState({
  table,
  session,
  orders,
  bill,
  productionTickets,
}: TableWorkflowInput): TableWorkflowState {
  if (!table) {
    return state(
      'NO_TABLE_SELECTED',
      'Mesa',
      'Selecione uma mesa',
      'O fluxo operacional aparece quando uma mesa e selecionada.',
    );
  }

  const openSession = session?.status === 'OPEN' ? session : null;
  const activeOrders = orders.filter((order) => order.status !== 'CANCELLED');
  const draftOrder =
    activeOrders.find((order) => order.status === 'DRAFT') ?? null;
  const hasOrders = activeOrders.length > 0;
  const hasBillTotal = (bill?.totalCents ?? 0) > 0;
  const remainingCents = getRemainingCents(bill);
  const paidCents = bill?.paidCents ?? 0;
  const billClosed =
    bill?.status === 'CLOSED' || Boolean(bill?.closedAt);
  const billRequested =
    table.status === 'WAITING_PAYMENT' ||
    bill?.status === 'PAYMENT_REQUESTED' ||
    bill?.status === 'PARTIALLY_PAID' ||
    bill?.status === 'PAID' ||
    billClosed;
  const pendingProduction = hasPendingProduction(activeOrders, productionTickets);
  const canCancelEmptySession =
    Boolean(openSession) && !hasOrders && !hasBillTotal && !pendingProduction;

  if (table.status === 'BLOCKED') {
    return state(
      'BLOCKED',
      'Indisponivel',
      'Mesa bloqueada',
      'Mesa fora da operacao ate ser liberada.',
      action('RELEASE_TABLE', 'Liberar mesa', !table.currentSessionId, 'primary'),
    );
  }

  if (table.status === 'DIRTY') {
    return state(
      'DIRTY',
      'Limpeza',
      'Mesa suja',
      'Limpe a mesa antes de abrir um novo atendimento.',
      action('CLEAN_TABLE', 'Limpar mesa', !table.currentSessionId, 'primary'),
    );
  }

  if (!openSession) {
    const canOpen =
      table.status === 'AVAILABLE' || table.status === 'WAITING_SERVICE';

    return state(
      'AVAILABLE',
      'Proxima acao',
      table.status === 'WAITING_SERVICE'
        ? 'Atendimento chamado'
        : 'Abrir atendimento',
      table.status === 'WAITING_SERVICE'
        ? 'O cliente chamou atendimento. Abra a sessao para iniciar a mesa.'
        : 'Comece criando uma sessao para a mesa.',
      action(
        'OPEN_SESSION',
        'Abrir atendimento',
        canOpen,
        'primary',
        'A mesa precisa estar disponivel.',
      ),
      [
        action(
          'CALL_SERVICE',
          'Chamar atendimento',
          table.status === 'AVAILABLE',
          'secondary',
          'Atendimento ja foi chamado.',
        ),
        action('BLOCK_TABLE', 'Bloquear mesa', table.status === 'AVAILABLE'),
      ],
    );
  }

  if (billClosed) {
    return state(
      'READY_TO_CLOSE_SESSION',
      'Finalizacao',
      'Conta fechada',
      'Feche a sessao para enviar a mesa para limpeza.',
      action('CLOSE_SESSION', 'Fechar sessao', !pendingProduction, 'primary'),
    );
  }

  if (draftOrder) {
    const hasDraftItems = (draftOrder.items?.length ?? 0) > 0;

    return state(
      'DRAFT_ORDER',
      'Pedido',
      'Pedido em rascunho',
      'Adicione os itens e envie para preparo.',
      action(
        'SEND_ORDER',
        'Enviar para preparo',
        hasDraftItems && !billRequested,
        'primary',
        billRequested
          ? 'A conta ja foi solicitada.'
          : 'Adicione pelo menos um item.',
      ),
      [
        action(
          'ADD_ITEM',
          'Adicionar item',
          !billRequested,
          'secondary',
          'A conta ja foi solicitada.',
        ),
      ],
    );
  }

  if (pendingProduction) {
    return state(
      'PRODUCTION_PENDING',
      'Producao',
      'Producao em andamento',
      'A conta fica bloqueada ate todos os tickets serem entregues.',
      action(
        'CREATE_ORDER',
        'Criar novo pedido',
        !billRequested,
        'primary',
        'A conta ja foi solicitada.',
      ),
      [
        action(
          'REQUEST_BILL',
          'Pedir conta',
          false,
          'secondary',
          'Existem itens em producao.',
        ),
      ],
      ['Conta bloqueada ate todos os tickets serem entregues.'],
    );
  }

  if (
    (table.status === 'WAITING_PAYMENT' ||
      bill?.status === 'PAYMENT_REQUESTED') &&
    remainingCents > 0
  ) {
    return state(
      paidCents > 0 ? 'PARTIALLY_PAID' : 'BILL_REQUESTED',
      'Conta',
      paidCents > 0 ? 'Pagamento parcial' : 'Conta solicitada',
      'Registre o pagamento externo para continuar.',
      action('REGISTER_PAYMENT', 'Registrar pagamento', true, 'primary'),
      [
        action(
          'CREATE_ORDER',
          'Criar pedido',
          false,
          'secondary',
          'A conta ja foi solicitada.',
        ),
      ],
    );
  }

  if (remainingCents > 0 && bill?.status === 'PARTIALLY_PAID') {
    return state(
      'PARTIALLY_PAID',
      'Conta',
      'Pagamento parcial',
      'Registre o valor restante antes de fechar a conta.',
      action('REGISTER_PAYMENT', 'Registrar pagamento restante', true, 'primary'),
    );
  }

  if (bill?.status === 'PAID' && remainingCents <= 0) {
    return state(
      'PAID',
      'Conta',
      'Conta paga',
      'Feche a conta para concluir o financeiro desta sessao.',
      action('CLOSE_BILL', 'Fechar conta', true, 'primary'),
    );
  }

  if (hasOrders) {
    return state(
      'READY_FOR_BILL',
      'Atendimento',
      'Pedidos entregues',
      'Crie outro pedido ou solicite a conta.',
      action('REQUEST_BILL', 'Pedir conta', true, 'primary'),
      [action('CREATE_ORDER', 'Criar novo pedido', true, 'secondary')],
    );
  }

  return state(
    'SESSION_OPEN',
    'Atendimento',
    'Atendimento aberto',
    'Crie o primeiro pedido desta mesa.',
    action('CREATE_ORDER', 'Criar pedido', true, 'primary'),
    canCancelEmptySession
      ? [
          action(
            'CANCEL_EMPTY_SESSION',
            'Cancelar atendimento sem consumo',
            true,
            'secondary',
          ),
        ]
      : [],
  );
}

export function getRemainingCents(bill: TableWorkflowInput['bill']) {
  if (!bill) return 0;

  return Math.max(0, bill.totalCents - bill.paidCents);
}

export function getOrderTotalCents(order: Order) {
  return (order.items ?? []).reduce(
    (total, item) =>
      total + (item.totalCents ?? item.unitPriceCents * item.quantity),
    0,
  );
}

export function getProductionTickets(orders: Order[]) {
  return orders.flatMap((order) => order.kitchenTickets ?? []);
}

export function getProductionSummary(tickets: KitchenTicket[]) {
  return tickets.reduce(
    (summary, ticket) => {
      const stationType = ticket.kitchenStation?.type ?? 'KITCHEN';
      const bucket = stationType === 'BAR' ? 'bar' : 'kitchen';

      if (ticket.status === 'DELIVERED' || ticket.status === 'CANCELLED') {
        summary.resolved += 1;
        return summary;
      }

      summary[bucket] += 1;

      if (ticket.status === 'READY') {
        summary.ready += 1;
      }

      return summary;
    },
    { kitchen: 0, bar: 0, ready: 0, resolved: 0 },
  );
}

export function hasPendingProduction(
  orders: Order[],
  productionTickets: KitchenTicket[],
) {
  if (
    productionTickets.some((ticket) =>
      activeProductionTicketStatuses.has(ticket.status),
    )
  ) {
    return true;
  }

  return orders.some((order) => activeProductionOrderStatuses.has(order.status));
}
