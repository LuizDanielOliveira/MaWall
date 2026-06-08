import {
  BadgePlus,
  ClipboardList,
  PlayCircle,
  ReceiptText,
  Send,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Order, type Product, type RestaurantTable,  } from '../../lib/api';

type TableActionDrawerProps = {
  token: string | null;
  table: RestaurantTable | null;
  products: Product[];
  onRefresh: () => Promise<void> | void;
};

const statusLabel: Record<string, string> = {
  AVAILABLE: 'Disponível',
  OCCUPIED: 'Ocupada',
  WAITING_SERVICE: 'Chamando',
  ORDER_IN_PROGRESS: 'Pedido em preparo',
  WAITING_PAYMENT: 'Aguardando pagamento',
  DIRTY: 'Suja',
  BLOCKED: 'Bloqueada',
};

export function TableActionDrawer({
  token,
  table,
  products,
  onRefresh,
}: TableActionDrawerProps) {
  const lastTableIdRef = useRef<string | null>(null);

  const [partySize, setPartySize] = useState(2);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [currentOrder, setCurrentOrder] = useState<Order | null>(null);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const availableProducts = useMemo(() => {
    return products
      .filter((product) => product.isActive && product.isAvailable)
      .sort((a, b) => a.name.localeCompare(b.name));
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
    setActiveSessionId(sessionId);

    const changedTable = lastTableIdRef.current !== table.id;

    if (changedTable) {
      lastTableIdRef.current = table.id;
      setCurrentOrder(null);
      setMessage(null);
      setNotes('');
      setQuantity(1);
    }
  }, [table]);

  useEffect(() => {
    if (!selectedProductId && availableProducts[0]) {
      setSelectedProductId(availableProducts[0].id);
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
      <section className="table-action-drawer is-empty">
        <ClipboardList size={28} />
        <strong>Selecione uma mesa no mapa</strong>
        <span>Depois vamos abrir atendimento, criar pedido e enviar para preparo.</span>
      </section>
    );
  }

  const selectedTable = table;

  const canOpenSession =
    selectedTable.status === 'AVAILABLE' ||
    selectedTable.status === 'WAITING_SERVICE';

  const hasOpenSession = Boolean(activeSessionId);

  async function runAction(action: () => Promise<void>) {
    if (!token) {
      setMessage('Token ausente. Faça login novamente.');
      return;
    }

    setSubmitting(true);
    setMessage(null);

    try {
      await action();
      await onRefresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Erro operacional');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenSession() {
    await runAction(async () => {
      const session = await api.openTableSession(token as string, {
        tableId: selectedTable.id,
        partySize,
        note: `Atendimento aberto pelo mapa web para ${partySize} pessoa(s)`,
      });

      setActiveSessionId(session.id);
      setMessage('Atendimento aberto com sucesso.');
    });
  }

  async function handleCreateOrder() {
    await runAction(async () => {
      if (!activeSessionId) {
        throw new Error('Abra o atendimento antes de criar pedido.');
      }

      const order = await api.createOrder(token as string, activeSessionId);
      setCurrentOrder(order);
      setMessage('Pedido criado.');
    });
  }

  async function handleAddItem() {
    await runAction(async () => {
      if (!currentOrder) {
        throw new Error('Crie o pedido antes de adicionar item.');
      }

      if (!selectedProduct) {
        throw new Error('Selecione um produto disponível.');
      }

      const order = await api.addOrderItem(token as string, currentOrder.id, {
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
      if (!currentOrder) {
        throw new Error('Crie um pedido antes de enviar.');
      }

      const order = await api.sendOrder(
        token as string,
        currentOrder.id,
        'Pedido enviado pelo mapa operacional',
      );

      setCurrentOrder(order);
      setMessage('Pedido enviado para cozinha/bar.');
    });
  }

  return (
    <section className="table-action-drawer">
      <header className="table-action-header">
        <div>
          <span className="panel-kicker">Fluxo operacional</span>
          <h3>{selectedTable.name ?? `Mesa ${selectedTable.code}`}</h3>
          <p>
            Status atual:{' '}
            <strong>
              {statusLabel[selectedTable.status] ?? selectedTable.status}
            </strong>
          </p>
        </div>

        <div className="table-action-icon">
          <ReceiptText size={24} />
        </div>
      </header>

      <div className="table-action-steps">
        <article className={hasOpenSession ? 'action-step is-done' : 'action-step'}>
          <div className="action-step-icon">
            <Users size={18} />
          </div>

          <div className="action-step-body">
            <strong>1. Abrir atendimento</strong>
            <span>
              Cria sessão da mesa, vincula a conta inicial e muda a mesa para ocupada.
            </span>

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
                disabled={!canOpenSession || hasOpenSession || submitting}
                onClick={() => void handleOpenSession()}
              >
                <PlayCircle size={16} />
                {hasOpenSession ? 'Atendimento aberto' : 'Abrir'}
              </button>
            </div>
          </div>
        </article>

        <article className={currentOrder ? 'action-step is-done' : 'action-step'}>
          <div className="action-step-icon">
            <ClipboardList size={18} />
          </div>

          <div className="action-step-body">
            <strong>2. Criar pedido</strong>
            <span>Gera um pedido em rascunho vinculado à sessão aberta.</span>

            <button
              disabled={!hasOpenSession || Boolean(currentOrder) || submitting}
              onClick={() => void handleCreateOrder()}
            >
              <BadgePlus size={16} />
              {currentOrder ? 'Pedido criado' : 'Criar pedido'}
            </button>
          </div>
        </article>

        <article className="action-step">
          <div className="action-step-icon">
            <BadgePlus size={18} />
          </div>

          <div className="action-step-body">
            <strong>3. Adicionar item</strong>
            <span>Escolha um produto real do cardápio e adicione ao pedido.</span>

            <div className="product-picker">
              <select
                value={selectedProductId}
                onChange={(event) => setSelectedProductId(event.target.value)}
                disabled={!currentOrder || submitting}
              >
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
                disabled={!currentOrder || submitting}
              />
            </div>

            <textarea
              value={notes}
              placeholder="Observação do item. Ex: sem cebola, ponto da carne..."
              onChange={(event) => setNotes(event.target.value)}
              disabled={!currentOrder || submitting}
            />

            <button
              disabled={!currentOrder || !selectedProduct || submitting}
              onClick={() => void handleAddItem()}
            >
              <BadgePlus size={16} />
              Adicionar item
            </button>
          </div>
        </article>

        <article className="action-step">
          <div className="action-step-icon">
            <Send size={18} />
          </div>

          <div className="action-step-body">
            <strong>4. Enviar para preparo</strong>
            <span>
              Cria tickets de cozinha/bar, atualiza pedido, conta e status da mesa.
            </span>

            <button
              disabled={!currentOrder || currentOrder.status !== 'DRAFT' || submitting}
              onClick={() => void handleSendOrder()}
            >
              <Send size={16} />
              Enviar pedido
            </button>
          </div>
        </article>
      </div>

      {currentOrder && (
        <div className="order-preview">
          <strong>Pedido atual</strong>
          <span>Status: {currentOrder.status}</span>
          <span>Itens: {currentOrder.items?.length ?? 0}</span>
        </div>
      )}

      {message && <div className="operation-message">{message}</div>}
    </section>
  );
}

function formatMoney(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}