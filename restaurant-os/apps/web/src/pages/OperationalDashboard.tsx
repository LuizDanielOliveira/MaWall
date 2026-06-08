import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ChefHat,
  CircleDollarSign,
  LogOut,
  Radio,
  RefreshCcw,
  Store,
  Wine,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAuth } from '../auth/auth-context';
import { api, type RestaurantTable } from '../lib/api';
import { config } from '../lib/config';

type RealtimeEvent = {
  event: string;
  emittedAt?: string;
  data?: unknown;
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

const statusTone: Record<string, string> = {
  AVAILABLE: 'table-available',
  OCCUPIED: 'table-occupied',
  WAITING_SERVICE: 'table-warning',
  ORDER_IN_PROGRESS: 'table-progress',
  WAITING_PAYMENT: 'table-payment',
  DIRTY: 'table-dirty',
  BLOCKED: 'table-blocked',
};

export function OperationalDashboard() {
  const { token, user, logout } = useAuth();
  const queryClient = useQueryClient();

  const [connected, setConnected] = useState(false);
  const [events, setEvents] = useState<RealtimeEvent[]>([]);

  const tablesQuery = useQuery({
    queryKey: ['tables'],
    queryFn: () => api.tables(token as string),
    enabled: Boolean(token),
  });

  const sessionsQuery = useQuery({
    queryKey: ['table-sessions', 'open'],
    queryFn: () => api.openSessions(token as string),
    enabled: Boolean(token),
  });

  const kitchenQuery = useQuery({
    queryKey: ['kitchen', 'tickets'],
    queryFn: () => api.kitchenTickets(token as string),
    enabled: Boolean(token),
  });

  const barQuery = useQuery({
    queryKey: ['bar', 'tickets'],
    queryFn: () => api.barTickets(token as string),
    enabled: Boolean(token),
  });

  useEffect(() => {
    if (!token) return;

    const socket: Socket = io(config.realtimeUrl, {
      auth: {
        token,
      },
    });

    socket.on('connect', () => {
      setConnected(true);
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.onAny((event, payload: RealtimeEvent) => {
      setEvents((current) => [
        {
          event,
          emittedAt: payload?.emittedAt,
          data: payload?.data,
        },
        ...current.slice(0, 24),
      ]);

      if (
        event.startsWith('table.') ||
        event.startsWith('table_session.') ||
        event.startsWith('order.') ||
        event.startsWith('bill.')
      ) {
        void queryClient.invalidateQueries({ queryKey: ['tables'] });
        void queryClient.invalidateQueries({ queryKey: ['table-sessions'] });
      }

      if (event.startsWith('kitchen.') || event === 'kitchen.queue_updated') {
        void queryClient.invalidateQueries({ queryKey: ['kitchen'] });
      }

      if (event.startsWith('bar.') || event === 'bar.queue_updated') {
        void queryClient.invalidateQueries({ queryKey: ['bar'] });
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [token, queryClient]);

  const tables = tablesQuery.data ?? [];

  const tableStats = useMemo(() => {
    return {
      total: tables.length,
      available: tables.filter((table) => table.status === 'AVAILABLE').length,
      occupied: tables.filter((table) => table.status === 'OCCUPIED').length,
      progress: tables.filter((table) => table.status === 'ORDER_IN_PROGRESS')
        .length,
      payment: tables.filter((table) => table.status === 'WAITING_PAYMENT')
        .length,
      blocked: tables.filter((table) => table.status === 'BLOCKED').length,
    };
  }, [tables]);

  async function changeTableStatus(table: RestaurantTable, status: string) {
    if (!token) return;

    await api.updateTableStatus(
      token,
      table.id,
      status,
      `Alterado pelo dashboard web para ${status}`,
    );

    await queryClient.invalidateQueries({ queryKey: ['tables'] });
  }

  return (
    <main className="dashboard">
      <header className="topbar">
        <div className="topbar-brand">
          <div className="brand-orb">
            <Store size={24} />
          </div>
          <div>
            <strong>Restaurant OS</strong>
            <span>{user?.name} · {user?.email}</span>
          </div>
        </div>

        <div className="topbar-actions">
          <div className={connected ? 'socket-pill on' : 'socket-pill off'}>
            <Radio size={16} />
            {connected ? 'Realtime ativo' : 'Realtime offline'}
          </div>

          <button
            className="ghost-button"
            onClick={() => {
              void queryClient.invalidateQueries();
            }}
          >
            <RefreshCcw size={16} />
            Atualizar
          </button>

          <button className="ghost-button" onClick={logout}>
            <LogOut size={16} />
            Sair
          </button>
        </div>
      </header>

      <section className="metrics-grid">
        <MetricCard label="Mesas" value={tableStats.total} icon={<Activity />} />
        <MetricCard label="Disponíveis" value={tableStats.available} />
        <MetricCard label="Ocupadas" value={tableStats.occupied} />
        <MetricCard label="Em preparo" value={tableStats.progress} />
        <MetricCard label="Pagamento" value={tableStats.payment} />
        <MetricCard label="Bloqueadas" value={tableStats.blocked} />
      </section>

      <section className="workspace-grid">
        <section className="panel panel-large">
          <PanelHeader
            title="Mapa operacional inicial"
            subtitle="Primeira versão: grid de mesas real. Próxima etapa: mapa visual estilo Habbo."
          />

          {tablesQuery.isLoading ? (
            <div className="empty-state">Carregando mesas...</div>
          ) : (
            <div className="tables-grid">
              {tables.map((table) => (
                <article
                  key={table.id}
                  className={`table-card ${statusTone[table.status] ?? ''}`}
                >
                  <div className="table-card-top">
                    <strong>{table.name ?? `Mesa ${table.code}`}</strong>
                    <span>{table.code}</span>
                  </div>

                  <div className="table-card-body">
                    <span>{statusLabel[table.status] ?? table.status}</span>
                    <small>{table.capacity} lugares</small>
                  </div>

                  <div className="table-card-actions">
                    {table.status !== 'BLOCKED' ? (
                      <button
                        onClick={() => void changeTableStatus(table, 'BLOCKED')}
                      >
                        Bloquear
                      </button>
                    ) : (
                      <button
                        onClick={() =>
                          void changeTableStatus(table, 'AVAILABLE')
                        }
                      >
                        Liberar
                      </button>
                    )}

                    {table.status === 'DIRTY' && (
                      <button
                        onClick={() =>
                          void changeTableStatus(table, 'AVAILABLE')
                        }
                      >
                        Limpar
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <aside className="side-stack">
          <section className="panel">
            <PanelHeader
              icon={<ChefHat />}
              title="Cozinha"
              subtitle={`${kitchenQuery.data?.length ?? 0} tickets ativos`}
            />

            <TicketList
              items={kitchenQuery.data ?? []}
              empty="Nenhum ticket ativo na cozinha."
            />
          </section>

          <section className="panel">
            <PanelHeader
              icon={<Wine />}
              title="Bar"
              subtitle={`${barQuery.data?.length ?? 0} tickets ativos`}
            />

            <TicketList
              items={barQuery.data ?? []}
              empty="Nenhum ticket ativo no bar."
            />
          </section>

          <section className="panel">
            <PanelHeader
              icon={<CircleDollarSign />}
              title="Sessões abertas"
              subtitle={`${sessionsQuery.data?.length ?? 0} mesas em atendimento`}
            />

            <div className="compact-list">
              {(sessionsQuery.data ?? []).map((session) => (
                <div key={session.id} className="compact-row">
                  <strong>{session.table?.name ?? session.tableId}</strong>
                  <span>{session.status}</span>
                </div>
              ))}

              {(sessionsQuery.data ?? []).length === 0 && (
                <div className="empty-state">Nenhuma sessão aberta.</div>
              )}
            </div>
          </section>
        </aside>
      </section>

      <section className="panel">
        <PanelHeader
          title="Eventos em tempo real"
          subtitle="Tudo que chega pelo Socket.IO aparece aqui."
        />

        <div className="events-list">
          {events.map((item, index) => (
            <div key={`${item.event}-${index}`} className="event-row">
              <strong>{item.event}</strong>
              <span>{item.emittedAt ?? 'agora'}</span>
            </div>
          ))}

          {events.length === 0 && (
            <div className="empty-state">
              Altere uma mesa ou envie um pedido para ver eventos aqui.
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

function MetricCard({
  label,
  value,
  icon,
}: {
  label: string;
  value: number;
  icon?: React.ReactNode;
}) {
  return (
    <article className="metric-card">
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
      {icon && <div className="metric-icon">{icon}</div>}
    </article>
  );
}

function PanelHeader({
  icon,
  title,
  subtitle,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <header className="panel-header">
      <div>
        <h2>
          {icon}
          {title}
        </h2>
        <p>{subtitle}</p>
      </div>
    </header>
  );
}

function TicketList({
  items,
  empty,
}: {
  items: Array<{
    id: string;
    status: string;
    kitchenStation?: {
      name: string;
      type: string;
    };
  }>;
  empty: string;
}) {
  if (items.length === 0) {
    return <div className="empty-state">{empty}</div>;
  }

  return (
    <div className="compact-list">
      {items.map((ticket) => (
        <div key={ticket.id} className="compact-row">
          <strong>{ticket.kitchenStation?.name ?? 'Estação'}</strong>
          <span>{ticket.status}</span>
        </div>
      ))}
    </div>
  );
}