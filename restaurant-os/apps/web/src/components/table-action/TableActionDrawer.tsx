import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BadgePlus,
  CheckCircle2,
  CircleDollarSign,
  ClipboardList,
  CreditCard,
  FileText,
  Lock,
  PlayCircle,
  ReceiptText,
  RefreshCcw,
  Send,
  ShoppingBag,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  type Bill,
  type Order,
  type PaymentMethod,
  type Product,
  type RestaurantTable,
  type TableSession,
  type TableStatus,
} from '../../lib/api';
import type { TableWorkflowAction } from './table-action.types';
import {
  getProductionSummary,
  getProductionTickets,
  getRemainingCents as getWorkflowRemainingCents,
  getTableWorkflowState,
  hasPendingProduction,
} from './table-action.utils';

type TableActionDrawerProps = {
  token: string | null;
  table: RestaurantTable | null;
  products: Product[];
  onRefresh: () => Promise<void> | void;
};

const statusLabel: Record<string, string> = {
  AVAILABLE: 'Disponível',
  OCCUPIED: 'Ocupada',
  WAITING_SERVICE: 'Chamando atendimento',
  ORDER_IN_PROGRESS: 'Pedido em preparo',
  WAITING_PAYMENT: 'Aguardando pagamento',
  DIRTY: 'Suja',
  BLOCKED: 'Bloqueada',
};

const orderStatusLabel: Record<string, string> = {
  DRAFT: 'Rascunho',
  SENT: 'Enviado',
  IN_PREPARATION: 'Em preparo',
  PARTIALLY_READY: 'Parcialmente pronto',
  READY: 'Pronto',
  DELIVERED: 'Entregue',
  CANCELLED: 'Cancelado',
};

const billStatusLabel: Record<string, string> = {
  OPEN: 'Aberta',
  PAYMENT_REQUESTED: 'Conta solicitada',
  PARTIALLY_PAID: 'Parcialmente paga',
  PAID: 'Paga',
  CLOSED: 'Fechada',
  CANCELLED: 'Cancelada',
};

const paymentMethods: Array<{
  value: PaymentMethod;
  label: string;
}> = [
  { value: 'CASH', label: 'Dinheiro' },
  { value: 'CREDIT_MACHINE', label: 'Crédito na maquininha' },
  { value: 'DEBIT_MACHINE', label: 'Débito na maquininha' },
  { value: 'PIX_EXTERNAL', label: 'Pix externo' },
  { value: 'VOUCHER', label: 'Voucher' },
  { value: 'COURTESY', label: 'Cortesia' },
];

export function TableActionDrawer({
  token,
  table,
  products,
  onRefresh,
}: TableActionDrawerProps) {
  const queryClient = useQueryClient();
  const lastTableIdRef = useRef<string | null>(null);

  const [partySize, setPartySize] = useState(2);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [currentOrder, setCurrentOrder] = useState<Order | null>(null);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>('CREDIT_MACHINE');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const tableSessionId =
    activeSessionId ?? table?.currentSessionId ?? table?.sessions?.[0]?.id ?? null;

  const sessionQuery = useQuery({
    queryKey: ['table-session-detail', tableSessionId],
    queryFn: () => api.tableSession(token as string, tableSessionId as string),
    enabled: Boolean(token && tableSessionId),
    refetchInterval: 7000,
  });

  const availableProducts = useMemo(() => {
    return products
      .filter(
        (product) =>
          product.isActive &&
          product.isAvailable &&
          (product.category?.isActive ?? true) &&
          (product.kitchenStation?.isActive ?? true) &&
          (product.type === 'SERVICE' || Boolean(product.kitchenStationId)),
      )
      .sort((a, b) => {
        const categoryOrder =
          (a.category?.sortOrder ?? Number.MAX_SAFE_INTEGER) -
          (b.category?.sortOrder ?? Number.MAX_SAFE_INTEGER);
        return categoryOrder || a.name.localeCompare(b.name);
      });
  }, [products]);

  const selectedProduct = useMemo(() => {
    return (
      availableProducts.find((product) => product.id === selectedProductId) ??
      null
    );
  }, [availableProducts, selectedProductId]);

  useEffect(() => {
    if (!table) {
      lastTableIdRef.current = null;
      setActiveSessionId(null);
      setCurrentOrder(null);
      setMessage(null);
      return;
    }

    const sessionId = table.currentSessionId ?? table.sessions?.[0]?.id ?? null;
    const changedTable = lastTableIdRef.current !== table.id;

    setActiveSessionId(sessionId);

    if (changedTable) {
      lastTableIdRef.current = table.id;
      setCurrentOrder(null);
      setMessage(null);
      setNotes('');
      setQuantity(1);
      setPaymentAmount('');
    }
  }, [table]);

  useEffect(() => {
    if (!selectedProductId && availableProducts[0]) {
      setSelectedProductId(availableProducts[0].id);
      return;
    }

    if (
      selectedProductId &&
      availableProducts.length > 0 &&
      !availableProducts.some((product) => product.id === selectedProductId)
    ) {
      setSelectedProductId(availableProducts[0].id);
    }
  }, [availableProducts, selectedProductId]);

  if (!table) {
    return (
      <section className="table-action-drawer table-action-drawer-pro is-empty">
        <ClipboardList size={30} />
        <strong>Selecione uma mesa</strong>
        <span>
          O fluxo operacional aparece aqui: atendimento, pedido, preparo, conta e
          fechamento.
        </span>
      </section>
    );
  }

  const selectedTable = table;
  const session = sessionQuery.data ?? null;
  const bill = session?.bill ?? null;
  const orders = session?.orders ?? [];

  const draftOrder =
    currentOrder?.status === 'DRAFT'
      ? currentOrder
      : orders.find((order) => order.status === 'DRAFT') ?? null;

  const effectiveOrder = draftOrder ?? currentOrder;
  const effectiveOrderItems = effectiveOrder?.items ?? [];

  const openOrders = orders.filter((order) => order.status !== 'CANCELLED');
  const hasOpenSession = Boolean(tableSessionId);
  const productionTickets = getProductionTickets(openOrders);
  const productionSummary = getProductionSummary(productionTickets);
  const hasProductionPending = hasPendingProduction(
    openOrders,
    productionTickets,
  );

  const billStatus = bill?.status ?? 'OPEN';
  const remainingCents = getWorkflowRemainingCents(bill);
  const hasBillTotal = (bill?.totalCents ?? 0) > 0;
  const billClosed = billStatus === 'CLOSED' || Boolean(bill?.closedAt);
  const isPaymentStep =
    selectedTable.status === 'WAITING_PAYMENT' ||
    billStatus === 'PAYMENT_REQUESTED' ||
    billStatus === 'PARTIALLY_PAID' ||
    billStatus === 'PAID' ||
    billClosed;
  const isBillRequested = isPaymentStep;
  const canCancelSession =
    Boolean(session?.id) &&
    session?.status === 'OPEN' &&
    openOrders.length === 0 &&
    !hasBillTotal &&
    !hasProductionPending;

  const canOpenSession =
    !hasOpenSession &&
    ['AVAILABLE', 'WAITING_SERVICE'].includes(selectedTable.status);

  const canCreateOrder =
    hasOpenSession &&
    Boolean(session) &&
    session?.status === 'OPEN' &&
    !draftOrder &&
    !isBillRequested &&
    selectedTable.status !== 'WAITING_PAYMENT';

  const canAddItem =
    Boolean(effectiveOrder && effectiveOrder.status === 'DRAFT') &&
    !isBillRequested;

  const canSendOrder =
    Boolean(effectiveOrder && effectiveOrder.status === 'DRAFT') &&
    effectiveOrderItems.length > 0 &&
    !isBillRequested;

  const canRequestBill =
    Boolean(session?.id && bill?.id) &&
    billStatus === 'OPEN' &&
    openOrders.length > 0 &&
    !hasProductionPending &&
    selectedTable.status !== 'WAITING_PAYMENT';

  const canRegisterPayment =
    Boolean(bill?.id) &&
    remainingCents > 0 &&
    isPaymentStep &&
    ['PAYMENT_REQUESTED', 'PARTIALLY_PAID'].includes(billStatus) &&
    !hasProductionPending;

  const canCloseBill =
    Boolean(bill?.id) &&
    remainingCents <= 0 &&
    billStatus === 'PAID' &&
    !billClosed &&
    !hasProductionPending;

  const canCloseSession =
    Boolean(session?.id) &&
    session?.status === 'OPEN' &&
    billStatus === 'CLOSED' &&
    !hasProductionPending;

  const workflowState = getTableWorkflowState({
    table: selectedTable,
    session,
    orders: openOrders,
    bill,
    productionTickets,
  });

  async function refreshDrawer() {
    await Promise.all([
      tableSessionId
        ? queryClient.invalidateQueries({
            queryKey: ['table-session-detail', tableSessionId],
          })
        : Promise.resolve(),
      queryClient.invalidateQueries({ queryKey: ['tables'] }),
      queryClient.invalidateQueries({ queryKey: ['kitchen'] }),
      queryClient.invalidateQueries({ queryKey: ['bar'] }),
      onRefresh(),
    ]);
  }

  async function runAction(action: () => Promise<void>) {
    if (!token) {
      setMessage('Token ausente. Faça login novamente.');
      return;
    }

    setSubmitting(true);
    setMessage(null);

    try {
      await action();
      await refreshDrawer();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Erro operacional');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenSession() {
    await runAction(async () => {
      const createdSession = await api.openTableSession(token as string, {
        tableId: selectedTable.id,
        partySize,
        note: `Atendimento aberto pelo mapa web para ${partySize} pessoa(s)`,
      });

      setActiveSessionId(createdSession.id);
      setCurrentOrder(null);
      setMessage('Atendimento aberto com sucesso.');
    });
  }

  async function handleCreateOrder() {
    await runAction(async () => {
      const sessionId = session?.id ?? tableSessionId;

      if (!sessionId) {
        throw new Error('Abra o atendimento antes de criar pedido.');
      }

      if (isBillRequested) {
        throw new Error(
          'A conta já foi solicitada. Feche a sessão antes de lançar novo pedido.',
        );
      }

      const order = await api.createOrder(token as string, sessionId);
      setCurrentOrder(order);
      setMessage('Pedido criado em rascunho.');
    });
  }

  async function handleAddItem() {
    await runAction(async () => {
      if (!effectiveOrder) {
        throw new Error('Crie um pedido antes de adicionar item.');
      }

      if (isBillRequested) {
        throw new Error('A conta já foi solicitada. Não é possível adicionar item.');
      }

      if (!selectedProduct) {
        throw new Error('Selecione um produto disponível.');
      }

      const order = await api.addOrderItem(token as string, effectiveOrder.id, {
        productId: selectedProduct.id,
        quantity,
        notes: notes.trim() || undefined,
      });

      setCurrentOrder(order);
      setNotes('');
      setMessage(`${selectedProduct.name} adicionado ao pedido.`);
    });
  }

  async function handleSendOrder() {
    await runAction(async () => {
      if (!effectiveOrder) {
        throw new Error('Crie um pedido antes de enviar.');
      }

      if ((effectiveOrder.items?.length ?? 0) === 0) {
        throw new Error('Adicione pelo menos um item antes de enviar.');
      }

      if (isBillRequested) {
        throw new Error('A conta já foi solicitada. Não é possível enviar pedido.');
      }

      const order = await api.sendOrder(
        token as string,
        effectiveOrder.id,
        'Pedido enviado pelo mapa operacional',
      );

      setCurrentOrder(order);
      setMessage('Pedido enviado para cozinha/bar.');
    });
  }

  async function handleRequestBill() {
    await runAction(async () => {
      if (!bill?.id) {
        throw new Error('Conta não encontrada.');
      }

      if (hasProductionPending) {
        throw new Error(
          'Existem itens em produção. Entregue todos os tickets antes de pedir a conta.',
        );
      }

      await api.requestBill(token as string, bill.id, {
        note: 'Conta solicitada pelo dashboard web',
      });

      setCurrentOrder(null);
      setMessage('Conta solicitada. Registre o pagamento externo para continuar.');
    });
  }

  async function handleRegisterPayment() {
    await runAction(async () => {
      if (!bill?.id) {
        throw new Error('Conta não encontrada.');
      }

      if (hasProductionPending) {
        throw new Error(
          'Finalize a produção antes de registrar pagamento da conta.',
        );
      }

      const amountCents =
        paymentAmount.trim().length > 0
          ? parseMoneyToCents(paymentAmount)
          : remainingCents;

      if (amountCents <= 0) {
        throw new Error('Informe um valor de pagamento válido.');
      }

      await api.registerBillPayment(token as string, bill.id, {
        method: paymentMethod,
        amountCents,
        note: 'Pagamento registrado manualmente. Recebimento feito fora do sistema.',
      });

      setPaymentAmount('');
      setMessage('Pagamento externo registrado.');
    });
  }

  async function handleCloseBill() {
    await runAction(async () => {
      if (!bill?.id) {
        throw new Error('Conta não encontrada.');
      }

      if (hasProductionPending) {
        throw new Error('Finalize a produção antes de fechar a conta.');
      }

      if (remainingCents > 0) {
        throw new Error('Registre o pagamento restante antes de fechar a conta.');
      }

      await api.closeBill(token as string, bill.id);
      setCurrentOrder(null);
      setMessage('Conta fechada. Feche a sessão para enviar a mesa à limpeza.');
    });
  }

  async function handleCancelSession() {
    await runAction(async () => {
      if (!session?.id) {
        throw new Error('Sessão não encontrada.');
      }

      if (openOrders.length > 0) {
        throw new Error('Atendimentos com pedido precisam seguir pelo fechamento da conta.');
      }

      await api.cancelTableSession(token as string, session.id, {
        reason: 'Atendimento cancelado pelo mapa operacional sem consumo',
      });

      setActiveSessionId(null);
      setCurrentOrder(null);
      setMessage('Atendimento cancelado. Mesa liberada.');
    });
  }

  async function handleCloseSession() {
    await runAction(async () => {
      if (!session?.id) {
        throw new Error('Sessão não encontrada.');
      }

      if (hasProductionPending) {
        throw new Error('Finalize a produção antes de fechar a sessão.');
      }

      await api.closeTableSession(token as string, session.id, {
        note: 'Sessão fechada pelo dashboard web',
      });

      setActiveSessionId(null);
      setCurrentOrder(null);
      setMessage('Sessão fechada. Mesa enviada para limpeza.');
    });
  }

  async function handleTableStatus(status: TableStatus, reason: string) {
    await runAction(async () => {
      await api.updateTableStatus(token as string, selectedTable.id, status, reason);

      if (status === 'AVAILABLE') {
        setActiveSessionId(null);
        setCurrentOrder(null);
      }

      setMessage(reason);
    });
  }

  function runWorkflowAction(action: TableWorkflowAction) {
    if (!action.enabled) {
      setMessage(action.disabledReason ?? 'Ação indisponível agora.');
      return;
    }

    switch (action.id) {
      case 'OPEN_SESSION':
        void handleOpenSession();
        break;
      case 'CALL_SERVICE':
        void handleTableStatus('WAITING_SERVICE', 'Atendimento chamado.');
        break;
      case 'BLOCK_TABLE':
        void handleTableStatus('BLOCKED', 'Mesa bloqueada.');
        break;
      case 'RELEASE_TABLE':
        void handleTableStatus('AVAILABLE', 'Mesa liberada.');
        break;
      case 'CLEAN_TABLE':
        void handleTableStatus('AVAILABLE', 'Mesa limpa e disponível.');
        break;
      case 'CREATE_ORDER':
        void handleCreateOrder();
        break;
      case 'ADD_ITEM':
        void handleAddItem();
        break;
      case 'SEND_ORDER':
        void handleSendOrder();
        break;
      case 'REQUEST_BILL':
        void handleRequestBill();
        break;
      case 'REGISTER_PAYMENT':
        void handleRegisterPayment();
        break;
      case 'CLOSE_BILL':
        void handleCloseBill();
        break;
      case 'CLOSE_SESSION':
        void handleCloseSession();
        break;
      case 'CANCEL_EMPTY_SESSION':
        void handleCancelSession();
        break;
      default:
        setMessage('Ação ainda não implementada.');
    }
  }

  return (
    <section className="table-action-drawer table-action-drawer-pro is-guided">
      <header className="table-action-header table-action-header-pro">
        <div>
          <span className="panel-kicker">Mesa selecionada</span>
          <h3>{selectedTable.name ?? `Mesa ${selectedTable.code}`}</h3>

          <div className="table-action-meta-row">
            <span className={`status-chip ${statusClass(selectedTable.status)}`}>
              {statusLabel[selectedTable.status] ?? selectedTable.status}
            </span>

            <span>
              {selectedTable.capacity} lugares
            </span>

            {session && (
              <span>
                {session.partySize ?? selectedTable.capacity} pessoas · aberta há{' '}
                {formatElapsed(session.openedAt)}
              </span>
            )}
          </div>
        </div>

        <div className="workflow-state-card">
          <span>{workflowState.label}</span>
          <strong>{workflowState.title}</strong>
          <small>{workflowState.description}</small>
        </div>
      </header>

      <div className="operation-summary-strip">
        <SummaryTile
          label="Pessoas"
          value={
            hasOpenSession
              ? String(session?.partySize ?? selectedTable.capacity)
              : '-'
          }
          tone={hasOpenSession ? 'good' : 'neutral'}
        />
        <SummaryTile
          label="Pedidos"
          value={String(openOrders.length)}
          tone={draftOrder ? 'attention' : openOrders.length > 0 ? 'info' : 'neutral'}
        />
        <SummaryTile
          label="Total"
          value={formatMoney(bill?.totalCents ?? 0)}
          tone={isBillRequested ? 'attention' : 'neutral'}
        />
        <SummaryTile
          label="Restante"
          value={formatMoney(remainingCents)}
          tone={remainingCents > 0 ? 'attention' : 'good'}
        />
      </div>

      {sessionQuery.isLoading && hasOpenSession && (
        <div className="operation-message">
          Carregando sessão atual da mesa...
        </div>
      )}

      {session && (
        <SessionDetail
          session={session}
          bill={bill}
          orders={orders}
          hasProductionPending={hasProductionPending}
        />
      )}

      {hasProductionPending && (
        <div className="flow-lock-warning">
          <AlertTriangle size={18} />
          <div>
            <strong>Produção em andamento</strong>
            <span>
              Entregue os tickets na cozinha ou no bar antes de pedir conta,
              registrar pagamento ou fechar sessão.
            </span>
          </div>
        </div>
      )}

      {isBillRequested && (
        <div className="flow-lock-warning is-payment">
          <Lock size={18} />
          <div>
            <strong>Conta em fechamento</strong>
            <span>
              Novos pedidos ficam bloqueados para evitar divergência operacional.
            </span>
          </div>
        </div>
      )}

      <div className="guided-service-grid">
        <section className="guided-primary-panel" aria-label="Proxima acao da mesa">
          <div className="guided-panel-head">
            <span className="panel-kicker">Agora</span>
            <h4>{workflowState.title}</h4>
            <p>{workflowState.description}</p>
          </div>

          {workflowState.blockedReasons.map((reason) => (
            <div className="guided-action-reason" key={reason}>
              <Lock size={15} />
              <span>{reason}</span>
            </div>
          ))}

          {selectedTable.status === 'BLOCKED' && (
            <div className="guided-state-note is-warning">
              <Lock size={18} />
              <div>
                <strong>Mesa bloqueada</strong>
                <span>Libere a mesa no cadastro antes de iniciar atendimento.</span>
              </div>
            </div>
          )}

          {workflowState.state === 'BLOCKED' && workflowState.primaryAction && (
            <div className="guided-action-stack">
              <WorkflowActionButton
                action={workflowState.primaryAction}
                submitting={submitting}
                onRun={runWorkflowAction}
              />
            </div>
          )}

          {selectedTable.status === 'DIRTY' && (
            <div className="guided-state-note is-warning">
              <RefreshCcw size={18} />
              <div>
                <strong>Aguardando limpeza</strong>
                <span>Depois da limpeza, a mesa volta a ficar disponivel no mapa.</span>
              </div>
            </div>
          )}

          {workflowState.state === 'DIRTY' && workflowState.primaryAction && (
            <div className="guided-action-stack">
              <WorkflowActionButton
                action={workflowState.primaryAction}
                submitting={submitting}
                onRun={runWorkflowAction}
              />
            </div>
          )}

          {canOpenSession && (
            <div className="guided-action-form guided-open-service">
              <label className="guided-field">
                Pessoas
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={partySize}
                  onChange={(event) => setPartySize(Number(event.target.value))}
                  disabled={submitting}
                />
              </label>

              <button
                className="guided-primary-action"
                disabled={submitting}
                onClick={() => void handleOpenSession()}
              >
                <PlayCircle size={17} />
                Abrir atendimento
              </button>
            </div>
          )}

          {workflowState.state === 'AVAILABLE' &&
            workflowState.secondaryActions.some((action) => action.enabled) && (
              <div className="guided-secondary-row">
                {workflowState.secondaryActions
                  .filter((action) => action.enabled)
                  .map((action) => (
                    <WorkflowActionButton
                      key={action.id}
                      action={action}
                      submitting={submitting}
                      onRun={runWorkflowAction}
                    />
                  ))}
              </div>
            )}

          {hasOpenSession &&
            !draftOrder &&
            !hasProductionPending &&
            !isPaymentStep &&
            openOrders.length === 0 && (
              <div className="guided-action-stack">
                <button
                  className="guided-primary-action"
                  disabled={!canCreateOrder || submitting}
                  onClick={() => void handleCreateOrder()}
                >
                  <BadgePlus size={17} />
                  Criar pedido
                </button>

                {canCancelSession && (
                  <button
                    className="guided-secondary-action"
                    disabled={submitting}
                    onClick={() => void handleCancelSession()}
                  >
                    <RefreshCcw size={16} />
                    Cancelar atendimento sem consumo
                  </button>
                )}
              </div>
            )}

          {draftOrder && !isPaymentStep && (
            <div className="guided-draft-form">
              <div className="guided-product-row">
                <label className="guided-field">
                  Produto
                  <select
                    value={selectedProductId}
                    onChange={(event) => setSelectedProductId(event.target.value)}
                    disabled={!canAddItem || submitting || availableProducts.length === 0}
                  >
                    {availableProducts.length === 0 && (
                      <option value="">Nenhum produto disponivel</option>
                    )}

                    {availableProducts.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name}
                        {product.kitchenStation?.name
                          ? ` · ${product.kitchenStation.name}`
                          : ''}{' '}
                        - {formatMoney(product.priceCents)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="guided-field">
                  Qtd.
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={quantity}
                    onChange={(event) => setQuantity(Number(event.target.value))}
                    disabled={!canAddItem || submitting}
                  />
                </label>
              </div>

              {selectedProduct && (
                <div className="guided-item-subtotal">
                  <span>
                    {selectedProduct.name} x {quantity}
                  </span>
                  <strong>
                    {formatMoney(selectedProduct.priceCents * quantity)}
                  </strong>
                </div>
              )}

              <label className="guided-field">
                Observacao
                <textarea
                  value={notes}
                  placeholder="Ex: sem cebola, ponto da carne..."
                  onChange={(event) => setNotes(event.target.value)}
                  disabled={!canAddItem || submitting}
                />
              </label>

              <div className="guided-action-split">
                <button
                  className="guided-secondary-action"
                  disabled={!canAddItem || !selectedProduct || submitting}
                  onClick={() => void handleAddItem()}
                >
                  <BadgePlus size={16} />
                  Adicionar item
                </button>

                <button
                  className="guided-primary-action"
                  disabled={!canSendOrder || submitting}
                  onClick={() => void handleSendOrder()}
                >
                  <Send size={16} />
                  Enviar pedido
                </button>
              </div>

              {workflowState.primaryAction?.disabledReason && (
                <div className="guided-action-reason">
                  <AlertTriangle size={15} />
                  <span>{workflowState.primaryAction.disabledReason}</span>
                </div>
              )}

              <div className="guided-item-list">
                {effectiveOrderItems.length === 0 && (
                  <span className="guided-empty-line">
                    Nenhum item no pedido ainda.
                  </span>
                )}

                {effectiveOrderItems.map((item) => (
                  <div className="guided-item-row" key={item.id}>
                    <span>
                      {item.quantity}x {item.product?.name ?? item.productId}
                    </span>
                    <strong>
                      {formatMoney(
                        item.totalCents ?? item.unitPriceCents * item.quantity,
                      )}
                    </strong>
                  </div>
                ))}
              </div>

              <div className="guided-order-total">
                <span>Subtotal do pedido</span>
                <strong>{formatMoney(getOrderTotalCents(draftOrder))}</strong>
              </div>
            </div>
          )}

          {hasProductionPending && (
            <div className="guided-action-stack">
              <div className="guided-state-note is-warning">
                <AlertTriangle size={18} />
                <div>
                  <strong>Pedido em preparo</strong>
                  <span>
                    Cozinha: {productionSummary.kitchen} pendente(s). Bar:{' '}
                    {productionSummary.bar} pendente(s). Prontos:{' '}
                    {productionSummary.ready}.
                  </span>
                </div>
              </div>

              {workflowState.primaryAction && (
                <WorkflowActionButton
                  action={workflowState.primaryAction}
                  submitting={submitting}
                  onRun={runWorkflowAction}
                />
              )}
            </div>
          )}

          {hasOpenSession &&
            !draftOrder &&
            !hasProductionPending &&
            !isPaymentStep &&
            openOrders.length > 0 && (
              <div className="guided-action-split">
                <button
                  className="guided-secondary-action"
                  disabled={!canCreateOrder || submitting}
                  onClick={() => void handleCreateOrder()}
                >
                  <BadgePlus size={16} />
                  Novo pedido
                </button>

                <button
                  className="guided-primary-action"
                  disabled={!canRequestBill || submitting}
                  onClick={() => void handleRequestBill()}
                >
                  <FileText size={16} />
                  Pedir conta
                </button>
              </div>
            )}

          {isPaymentStep && remainingCents > 0 && (
            <div className="guided-payment-form">
              <div className="guided-pay-highlight">
                <span>Restante</span>
                <strong>{formatMoney(remainingCents)}</strong>
              </div>

              <div className="guided-product-row">
                <label className="guided-field">
                  Forma
                  <select
                    value={paymentMethod}
                    onChange={(event) =>
                      setPaymentMethod(event.target.value as PaymentMethod)
                    }
                    disabled={!canRegisterPayment || submitting}
                  >
                    {paymentMethods.map((method) => (
                      <option key={method.value} value={method.value}>
                        {method.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="guided-field">
                  Valor
                  <input
                    value={paymentAmount}
                    onChange={(event) => setPaymentAmount(event.target.value)}
                    placeholder={formatMoney(remainingCents)}
                    disabled={!canRegisterPayment || submitting}
                  />
                </label>
              </div>

              <button
                className="guided-primary-action"
                disabled={!canRegisterPayment || submitting}
                onClick={() => void handleRegisterPayment()}
              >
                <CreditCard size={16} />
                Registrar pagamento
              </button>
            </div>
          )}

          {workflowState.state === 'PAID' && (
            <div className="guided-action-stack">
              <div className="guided-state-note is-good">
                <CheckCircle2 size={18} />
                <div>
                  <strong>Pagamento completo</strong>
                  <span>Feche a conta. Depois disso, feche a sessão.</span>
                </div>
              </div>

              <button
                className="guided-primary-action"
                disabled={!canCloseBill || submitting}
                onClick={() => void handleCloseBill()}
              >
                <CheckCircle2 size={16} />
                Fechar conta
              </button>
            </div>
          )}

          {workflowState.state === 'READY_TO_CLOSE_SESSION' && (
            <div className="guided-action-stack">
              <div className="guided-state-note is-good">
                <CheckCircle2 size={18} />
                <div>
                  <strong>Conta fechada</strong>
                  <span>Feche a sessão para enviar a mesa para limpeza.</span>
                </div>
              </div>

              <button
                className="guided-primary-action"
                disabled={!canCloseSession || submitting}
                onClick={() => void handleCloseSession()}
              >
                <RefreshCcw size={16} />
                Fechar sessão
              </button>
            </div>
          )}

          {!canOpenSession &&
            !hasOpenSession &&
            !['BLOCKED', 'DIRTY'].includes(selectedTable.status) && (
              <div className="guided-state-note">
                <ClipboardList size={18} />
                <div>
                  <strong>Status da mesa</strong>
                  <span>Confira o status atual antes de iniciar um atendimento.</span>
                </div>
              </div>
            )}
        </section>

        <aside className="guided-context-panel" aria-label="Resumo da mesa">
          <div className="guided-context-card">
            <div className="guided-context-title">
              <span className="panel-kicker">Resumo</span>
              <strong>
                {billClosed ? 'Conta fechada' : billStatusLabel[billStatus] ?? billStatus}
              </strong>
            </div>

            <div className="guided-context-list">
              <div>
                <span>Pedidos</span>
                <strong>{openOrders.length}</strong>
              </div>
              <div>
                <span>Itens</span>
                <strong>
                  {openOrders.reduce(
                    (total, order) => total + (order.items?.length ?? 0),
                    0,
                  )}
                </strong>
              </div>
              <div>
                <span>Total</span>
                <strong>{formatMoney(bill?.totalCents ?? 0)}</strong>
              </div>
              <div>
                <span>Restante</span>
                <strong>{formatMoney(remainingCents)}</strong>
              </div>
            </div>
          </div>

          <div className="guided-context-card">
            <div className="guided-context-title">
              <strong>Pedidos da mesa</strong>
              <span>{hasProductionPending ? 'Em preparo' : 'Atualizado'}</span>
            </div>

            <div className="guided-order-list">
              {openOrders.length === 0 && (
                <span className="guided-empty-line">Nenhum pedido criado.</span>
              )}

              {openOrders.slice(0, 4).map((order) => (
                <article className="guided-order-row" key={order.id}>
                  <div>
                    <strong>
                      Pedido #{order.id.slice(-4).toUpperCase()} ·{' '}
                      {orderStatusLabel[order.status] ?? order.status}
                    </strong>
                    <span>
                      {(order.items?.length ?? 0)} item(ns) - {formatTime(order.createdAt)}
                    </span>
                  </div>

                  <small>{formatMoney(getOrderTotalCents(order))}</small>
                </article>
              ))}
            </div>
          </div>

          {session?.events && session.events.length > 0 && (
            <details className="guided-context-card guided-timeline-details">
              <summary>
                <strong>Ver histórico</strong>
                <span>{session.events.length} evento(s)</span>
              </summary>
              <div className="guided-timeline-list">
                {session.events.slice(-5).map((event) => (
                  <div className="guided-timeline-row" key={event.id}>
                    <span>{formatTime(event.createdAt)}</span>
                    <strong>{event.message || event.type}</strong>
                  </div>
                ))}
              </div>
            </details>
          )}
        </aside>
      </div>

      <div className="service-flow-board">
        <ActionStep
          number="1"
          title="Atendimento"
          description="Abra a sessão da mesa e vincule a conta inicial."
          icon={<Users size={18} />}
          done={hasOpenSession}
        >
          <div className="inline-controls">
            <label>
              Pessoas
              <input
                type="number"
                min={1}
                max={30}
                value={partySize}
                onChange={(event) => setPartySize(Number(event.target.value))}
                disabled={hasOpenSession || submitting}
              />
            </label>

            <button
              disabled={!canOpenSession || submitting}
              onClick={() => void handleOpenSession()}
            >
              <PlayCircle size={16} />
              {hasOpenSession ? 'Aberto' : 'Abrir sessão'}
            </button>
          </div>
        </ActionStep>

        <ActionStep
          number="2"
          title="Pedido"
          description="Crie um rascunho para lançar os itens da mesa."
          icon={<ClipboardList size={18} />}
          done={Boolean(draftOrder)}
        >
          <button
            disabled={!canCreateOrder || submitting}
            onClick={() => void handleCreateOrder()}
          >
            <BadgePlus size={16} />
            {draftOrder ? 'Rascunho aberto' : 'Criar pedido'}
          </button>
        </ActionStep>

        <ActionStep
          number="3"
          title="Itens"
          description="Selecione produtos do cardápio e adicione ao rascunho."
          icon={<ShoppingBag size={18} />}
          done={effectiveOrderItems.length > 0}
        >
          <div className="product-picker">
            <select
              value={selectedProductId}
              onChange={(event) => setSelectedProductId(event.target.value)}
              disabled={!canAddItem || submitting || availableProducts.length === 0}
            >
              {availableProducts.length === 0 && (
                <option value="">Nenhum produto disponível</option>
              )}

              {availableProducts.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name} · {formatMoney(product.priceCents)}
                </option>
              ))}
            </select>

            <input
              type="number"
              min={1}
              max={99}
              value={quantity}
              onChange={(event) => setQuantity(Number(event.target.value))}
              disabled={!canAddItem || submitting}
            />
          </div>

          <textarea
            value={notes}
            placeholder="Observação. Ex: sem cebola, ponto da carne..."
            onChange={(event) => setNotes(event.target.value)}
            disabled={!canAddItem || submitting}
          />

          <button
            disabled={!canAddItem || !selectedProduct || submitting}
            onClick={() => void handleAddItem()}
          >
            <BadgePlus size={16} />
            Adicionar item
          </button>
        </ActionStep>

        <ActionStep
          number="4"
          title="Preparo"
          description="Envie o pedido para cozinha/bar e atualize a operação."
          icon={<Send size={18} />}
          done={Boolean(effectiveOrder && effectiveOrder.status !== 'DRAFT')}
        >
          <button
            disabled={!canSendOrder || submitting}
            onClick={() => void handleSendOrder()}
          >
            <Send size={16} />
            Enviar pedido
          </button>
        </ActionStep>
      </div>

      <section className="account-flow-panel account-flow-panel-pro">
        <header>
          <div>
            <span className="panel-kicker">Conta externa</span>
            <h4>Fechamento operacional</h4>
            <p>
              O sistema calcula e registra. O recebimento continua fora do
              sistema: maquininha, dinheiro ou Pix.
            </p>
          </div>

          <CircleDollarSign size={26} />
        </header>

        <div className="bill-summary-grid">
          <InfoTile label="Status" value={billStatusLabel[billStatus] ?? billStatus} />
          <InfoTile label="Subtotal" value={formatMoney(bill?.subtotalCents ?? 0)} />
          <InfoTile label="Serviço" value={formatMoney(bill?.serviceFeeCents ?? 0)} />
          <InfoTile label="Total" value={formatMoney(bill?.totalCents ?? 0)} />
          <InfoTile label="Pago" value={formatMoney(bill?.paidCents ?? 0)} />
          <InfoTile label="Restante" value={formatMoney(remainingCents)} />
        </div>

        <div className="payment-controls payment-controls-pro">
          <button
            disabled={!canRequestBill || submitting}
            onClick={() => void handleRequestBill()}
          >
            <FileText size={16} />
            Pedir conta
          </button>

          <select
            value={paymentMethod}
            onChange={(event) =>
              setPaymentMethod(event.target.value as PaymentMethod)
            }
            disabled={!canRegisterPayment || submitting}
          >
            {paymentMethods.map((method) => (
              <option key={method.value} value={method.value}>
                {method.label}
              </option>
            ))}
          </select>

          <input
            value={paymentAmount}
            onChange={(event) => setPaymentAmount(event.target.value)}
            placeholder={
              remainingCents > 0 ? formatMoney(remainingCents) : 'R$ 0,00'
            }
            disabled={!canRegisterPayment || submitting}
          />

          <button
            disabled={!canRegisterPayment || submitting}
            onClick={() => void handleRegisterPayment()}
          >
            <CreditCard size={16} />
            Registrar pagamento
          </button>

          <button
            disabled={!canCloseBill || submitting}
            onClick={() => void handleCloseBill()}
          >
            <CheckCircle2 size={16} />
            Fechar conta
          </button>

          <button
            disabled={!canCloseSession || submitting}
            onClick={() => void handleCloseSession()}
          >
            <RefreshCcw size={16} />
            Fechar sessão
          </button>
        </div>
      </section>

      {effectiveOrder && (
        <div className="order-preview order-preview-pro">
          <strong>Pedido atual</strong>
          <span>{orderStatusLabel[effectiveOrder.status] ?? effectiveOrder.status}</span>
          <span>{effectiveOrder.items?.length ?? 0} item(ns)</span>
        </div>
      )}

      {message && <div className="operation-message">{message}</div>}
    </section>
  );
}

function ActionStep({
  number,
  title,
  description,
  icon,
  done,
  children,
}: {
  number: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  done?: boolean;
  children: React.ReactNode;
}) {
  return (
    <article className={done ? 'action-step action-step-pro is-done' : 'action-step action-step-pro'}>
      <div className="action-step-icon">
        {icon}
      </div>

      <div className="action-step-body">
        <div className="step-title-row">
          <span>{number}</span>
          <strong>{title}</strong>
        </div>

        <p>{description}</p>

        {children}
      </div>
    </article>
  );
}

function SessionDetail({
  session,
  bill,
  orders,
  hasProductionPending,
}: {
  session: TableSession;
  bill: Bill | null;
  orders: Order[];
  hasProductionPending: boolean;
}) {
  const totalItems = orders.reduce(
    (acc, order) => acc + (order.items?.length ?? 0),
    0,
  );

  return (
    <section className="session-detail-panel session-detail-panel-pro">
      <header>
        <div>
          <span className="panel-kicker">Sessão atual</span>
          <h4>Atendimento em andamento</h4>
          <p>
            A mesa está vinculada a uma sessão aberta. Toda operação deve seguir
            pedido, preparo, conta e fechamento.
          </p>
        </div>

        <span className="session-status-pill">{session.status}</span>
      </header>

      <div className="session-detail-grid">
        <InfoTile
          label="Pessoas"
          value={`${session.partySize ?? '-'} pessoa(s)`}
        />
        <InfoTile label="Aberta às" value={formatTime(session.openedAt)} />
        <InfoTile label="Pedidos" value={`${orders.length}`} />
        <InfoTile label="Itens" value={`${totalItems}`} />
        <InfoTile
          label="Conta"
          value={billStatusLabel[bill?.status ?? 'OPEN'] ?? '-'}
        />
        <InfoTile
          label="Produção"
          value={hasProductionPending ? 'Pendente' : 'Resolvida'}
        />
      </div>

      <div className="orders-mini-list orders-mini-list-pro">
        {orders.length === 0 && (
          <div className="empty-state">Nenhum pedido criado nesta sessão.</div>
        )}

        {orders.map((order) => (
          <article key={order.id} className="order-mini-card">
            <div>
              <strong>{orderStatusLabel[order.status] ?? order.status}</strong>
              <span>
                {order.items?.length ?? 0} item(ns) · {formatTime(order.createdAt)}
              </span>
            </div>

            <div className="order-items-mini">
              {(order.items ?? []).map((item) => (
                <span key={item.id}>
                  {item.quantity}x {item.product?.name ?? item.productId}
                </span>
              ))}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function SummaryTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'neutral' | 'good' | 'attention' | 'info';
}) {
  return (
    <div className={`summary-tile summary-tile-${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="info-tile">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function WorkflowActionButton({
  action,
  submitting,
  onRun,
}: {
  action: TableWorkflowAction;
  submitting: boolean;
  onRun: (action: TableWorkflowAction) => void;
}) {
  const className =
    action.variant === 'primary'
      ? 'guided-primary-action'
      : action.variant === 'danger'
        ? 'guided-danger-action'
        : 'guided-secondary-action';

  return (
    <button
      className={className}
      type="button"
      disabled={!action.enabled || submitting}
      title={!action.enabled ? action.disabledReason : undefined}
      onClick={() => onRun(action)}
    >
      <WorkflowActionIcon icon={action.icon} />
      {action.label}
    </button>
  );
}

function WorkflowActionIcon({ icon }: { icon: TableWorkflowAction['icon'] }) {
  switch (icon) {
    case 'play':
      return <PlayCircle size={16} />;
    case 'users':
      return <Users size={16} />;
    case 'lock':
      return <Lock size={16} />;
    case 'unlock':
    case 'clean':
    case 'close':
      return <RefreshCcw size={16} />;
    case 'add':
      return <BadgePlus size={16} />;
    case 'send':
      return <Send size={16} />;
    case 'bill':
      return <FileText size={16} />;
    case 'payment':
      return <CreditCard size={16} />;
    case 'check':
      return <CheckCircle2 size={16} />;
  }
}

function getWorkflowStatus({
  hasOpenSession,
  draftOrder,
  effectiveOrder,
  hasProductionPending,
  billStatus,
  remainingCents,
  tableStatus,
  hasOrders,
}: {
  hasOpenSession: boolean;
  draftOrder: Order | null;
  effectiveOrder: Order | null;
  hasProductionPending: boolean;
  billStatus: string;
  remainingCents: number;
  tableStatus: string;
  hasOrders: boolean;
}) {
  if (tableStatus === 'BLOCKED') {
    return {
      label: 'Indisponível',
      title: 'Mesa bloqueada',
      description: 'Libere a mesa para iniciar atendimento.',
    };
  }

  if (tableStatus === 'DIRTY') {
    return {
      label: 'Limpeza',
      title: 'Mesa suja',
      description: 'Limpe a mesa antes do próximo atendimento.',
    };
  }

  if (!hasOpenSession) {
    return {
      label: 'Próxima ação',
      title: 'Abrir atendimento',
      description: 'Comece criando uma sessão para a mesa.',
    };
  }

  if (draftOrder) {
    return {
      label: 'Pedido',
      title: 'Rascunho aberto',
      description: 'Adicione itens e envie para preparo.',
    };
  }

  if (effectiveOrder && hasProductionPending) {
    return {
      label: 'Produção',
      title: 'Aguardando cozinha/bar',
      description: 'Finalize os tickets antes de pedir a conta.',
    };
  }

  if (tableStatus === 'WAITING_PAYMENT' && remainingCents > 0) {
    return {
      label: 'Conta',
      title: 'Pagamento pendente',
      description: 'Registre o pagamento externo.',
    };
  }

  if (remainingCents > 0 && billStatus === 'PARTIALLY_PAID') {
    return {
      label: 'Conta',
      title: 'Valor em aberto',
      description: 'Registre o pagamento para fechar.',
    };
  }

  if (billStatus === 'PAID') {
    return {
      label: 'Finalização',
      title: 'Pronto para encerrar',
      description: 'Feche a sessão e envie a mesa para limpeza.',
    };
  }

  return {
    label: 'Operação',
    title: hasOrders ? 'Novo pedido ou conta' : 'Criar pedido',
    description: hasOrders
      ? 'Continue o consumo ou solicite a conta da mesa.'
      : 'Abra um rascunho para lancar os itens da mesa.',
  };
}

function getRemainingCents(bill: Bill | null) {
  if (!bill) return 0;

  return Math.max(0, bill.totalCents - bill.paidCents);
}

function getOrderTotalCents(order: Order) {
  return (order.items ?? []).reduce(
    (total, item) =>
      total + (item.totalCents ?? item.unitPriceCents * item.quantity),
    0,
  );
}

function formatMoney(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}

function formatTime(value?: string | null) {
  if (!value) return '-';

  return new Date(value).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatElapsed(value?: string | null) {
  if (!value) return '-';

  const elapsedMinutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60000),
  );

  if (elapsedMinutes < 60) {
    return `${elapsedMinutes} min`;
  }

  const hours = Math.floor(elapsedMinutes / 60);
  const minutes = elapsedMinutes % 60;

  return minutes > 0 ? `${hours}h ${minutes}min` : `${hours}h`;
}

function parseMoneyToCents(value: string) {
  const cleaned = value
    .replace(/\s/g, '')
    .replace('R$', '')
    .replace(/\./g, '')
    .replace(',', '.')
    .replace(/[^\d.]/g, '');

  const parsed = Number(cleaned);

  if (!Number.isFinite(parsed)) {
    return 0;
  }

  return Math.round(parsed * 100);
}

function statusClass(status: string) {
  return `table-status-${status.toLowerCase().replaceAll('_', '-')}`;
}
