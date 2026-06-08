import {
  CheckCircle2,
  ChefHat,
  Clock3,
  Flame,
  PackageCheck,
  PlayCircle,
  RefreshCcw,
  Timer,
  Wine,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  api,
  type KitchenTicket,
  type KitchenTicketStatus,
} from '../../lib/api';

type ProductionKind = 'kitchen' | 'bar';

type ProductionBoardProps = {
  token: string | null;
  kind: ProductionKind;
  title: string;
  tickets: KitchenTicket[];
  onRefresh: () => Promise<void> | void;
};

const statusLabel: Record<KitchenTicketStatus, string> = {
  OPEN: 'Aberto',
  IN_PREPARATION: 'Em preparo',
  READY: 'Pronto',
  DELIVERED: 'Entregue',
  CANCELLED: 'Cancelado',
};

const statusTone: Record<KitchenTicketStatus, string> = {
  OPEN: 'is-open',
  IN_PREPARATION: 'is-preparing',
  READY: 'is-ready',
  DELIVERED: 'is-delivered',
  CANCELLED: 'is-cancelled',
};

export function ProductionBoard({
  token,
  kind,
  title,
  tickets,
  onRefresh,
}: ProductionBoardProps) {
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const activeTickets = useMemo(() => {
    return tickets
      .filter(
        (ticket) =>
          ticket.status !== 'DELIVERED' && ticket.status !== 'CANCELLED',
      )
      .sort((a, b) => {
        const priorityDiff = b.priority - a.priority;

        if (priorityDiff !== 0) {
          return priorityDiff;
        }

        return (
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        );
      });
  }, [tickets]);

  const groupedTickets = useMemo(() => {
    return activeTickets.reduce<Record<string, KitchenTicket[]>>(
      (acc, ticket) => {
        const stationName = ticket.kitchenStation?.name ?? 'Sem estação';

        acc[stationName] ??= [];
        acc[stationName].push(ticket);

        return acc;
      },
      {},
    );
  }, [activeTickets]);

  const openCount = activeTickets.filter((ticket) => ticket.status === 'OPEN').length;
  const preparingCount = activeTickets.filter(
    (ticket) => ticket.status === 'IN_PREPARATION',
  ).length;
  const readyCount = activeTickets.filter((ticket) => ticket.status === 'READY').length;

  async function runTicketAction(
    ticket: KitchenTicket,
    action: 'start' | 'ready' | 'deliver',
  ) {
    if (!token) {
      setMessage('Token ausente. Faça login novamente.');
      return;
    }

    setBusyTicketId(ticket.id);
    setMessage(null);

    try {
      if (kind === 'kitchen') {
        if (action === 'start') {
          await api.startKitchenTicket(token, ticket.id);
        }

        if (action === 'ready') {
          await api.markKitchenTicketReady(token, ticket.id);
        }

        if (action === 'deliver') {
          await api.deliverKitchenTicket(token, ticket.id);
        }
      }

      if (kind === 'bar') {
        if (action === 'start') {
          await api.startBarTicket(token, ticket.id);
        }

        if (action === 'ready') {
          await api.markBarTicketReady(token, ticket.id);
        }

        if (action === 'deliver') {
          await api.deliverBarTicket(token, ticket.id);
        }
      }

      await onRefresh();

      setMessage(actionMessage(action));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Erro na produção');
    } finally {
      setBusyTicketId(null);
    }
  }

  return (
    <section className="panel production-board">
      <header className="production-header">
        <div className="production-title">
          <div className="production-icon">
            {kind === 'kitchen' ? <ChefHat size={22} /> : <Wine size={22} />}
          </div>

          <div>
            <h2>{title}</h2>
            <p>{activeTickets.length} ticket(s) ativo(s)</p>
          </div>
        </div>

        <button
          className="production-refresh"
          onClick={() => void onRefresh()}
          aria-label={`Atualizar ${title}`}
        >
          <RefreshCcw size={16} />
        </button>
      </header>

      <div className="production-metrics">
        <ProductionMetric icon={<Clock3 size={15} />} label="Abertos" value={openCount} />
        <ProductionMetric
          icon={<Flame size={15} />}
          label="Preparo"
          value={preparingCount}
        />
        <ProductionMetric
          icon={<CheckCircle2 size={15} />}
          label="Prontos"
          value={readyCount}
        />
      </div>

      {activeTickets.length === 0 ? (
        <div className="empty-state">
          Nenhum ticket ativo no {kind === 'kitchen' ? 'setor de preparo' : 'bar'}.
        </div>
      ) : (
        <div className="production-groups">
          {Object.entries(groupedTickets).map(([stationName, stationTickets]) => (
            <section key={stationName} className="production-group">
              <header>
                <strong>{stationName}</strong>
                <span>{stationTickets.length} ticket(s)</span>
              </header>

              <div className="production-ticket-list">
                {stationTickets.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    busy={busyTicketId === ticket.id}
                    onAction={runTicketAction}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {message && <div className="operation-message">{message}</div>}
    </section>
  );
}

function TicketCard({
  ticket,
  busy,
  onAction,
}: {
  ticket: KitchenTicket;
  busy: boolean;
  onAction: (
    ticket: KitchenTicket,
    action: 'start' | 'ready' | 'deliver',
  ) => Promise<void>;
}) {
  const items = ticket.items ?? [];
  const order = ticket.order ?? null;
  const table = order?.session?.table ?? null;

  return (
    <article className={`production-ticket ${statusTone[ticket.status]}`}>
      <header>
        <div>
          <strong>{table?.name ?? table?.code ?? 'Pedido'}</strong>
          <span>
            {order?.id ? `Pedido ${shortId(order.id)}` : `Ticket ${shortId(ticket.id)}`}
          </span>
        </div>

        <div className="ticket-status-pill">
          {statusLabel[ticket.status]}
        </div>
      </header>

      <div className="ticket-meta">
        <span>
          <Timer size={14} />
          {elapsedMinutes(ticket.createdAt)} min
        </span>

        <span>
          Prioridade {ticket.priority}
        </span>
      </div>

      <div className="ticket-items">
        {items.length === 0 && (
          <span className="ticket-item-empty">Sem itens detalhados.</span>
        )}

        {items.map((item) => (
          <div key={item.id} className="ticket-item">
            <strong>
              {item.orderItem?.quantity ?? 1}x{' '}
              {item.orderItem?.product?.name ?? item.orderItemId}
            </strong>

            {item.orderItem?.notes && (
              <span>{item.orderItem.notes}</span>
            )}
          </div>
        ))}
      </div>

      <div className="ticket-actions">
        {ticket.status === 'OPEN' && (
          <button
            disabled={busy}
            onClick={() => void onAction(ticket, 'start')}
          >
            <PlayCircle size={16} />
            Iniciar
          </button>
        )}

        {ticket.status === 'IN_PREPARATION' && (
          <button
            disabled={busy}
            onClick={() => void onAction(ticket, 'ready')}
          >
            <CheckCircle2 size={16} />
            Marcar pronto
          </button>
        )}

        {ticket.status === 'READY' && (
          <button
            disabled={busy}
            onClick={() => void onAction(ticket, 'deliver')}
          >
            <PackageCheck size={16} />
            Entregar
          </button>
        )}
      </div>
    </article>
  );
}

function ProductionMetric({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="production-metric">
      {icon}
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function actionMessage(action: 'start' | 'ready' | 'deliver') {
  if (action === 'start') {
    return 'Preparo iniciado.';
  }

  if (action === 'ready') {
    return 'Ticket marcado como pronto.';
  }

  return 'Ticket entregue e removido da fila ativa.';
}

function elapsedMinutes(value: string) {
  const diff = Date.now() - new Date(value).getTime();
  return Math.max(0, Math.floor(diff / 60000));
}

function shortId(value: string) {
  return value.slice(0, 8);
}